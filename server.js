// DEX Server — Express + Socket.IO + MongoDB + Binance + Advanced Features
// Supports: stop-limit orders, trading fees, 24h stats, leaderboard, price alerts

require('dotenv').config();

const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const { connectDB, isDBConnected } = require('./src/db/connection');
const MatchingEngine = require('./src/engine/MatchingEngine');
const PriceSimulator = require('./src/simulation/PriceSimulator');
const PriceFeed = require('./src/services/PriceFeed');
const { TRADING_PAIRS, currentPrices, ASSETS } = require('./src/data/assets');
const userStore = require('./src/data/users');

const TradeModel = require('./src/models/Trade');
const OrderModel = require('./src/models/Order');
const AlertModel = require('./src/models/Alert');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ---------- Initialize Engine ----------
const engine = new MatchingEngine();
const simulator = new PriceSimulator(engine, userStore);
const priceFeed = new PriceFeed();
const feeRates = MatchingEngine.getFeeRates();

// Wire engine events to Socket.IO
engine.on('orderbook:update', (pair, depth) => {
  io.to(pair).emit('orderbook:update', { pair, ...depth });
});

engine.on('trade:executed', (trade) => {
  io.to(trade.pair).emit('trade:executed', trade);
  io.to(trade.pair).emit('price:update', {
    pair: trade.pair,
    price: trade.price,
    timestamp: trade.timestamp,
  });

  // Personal confirmations
  const buyerSockets = getUserSockets(trade.buyerId);
  const sellerSockets = getUserSockets(trade.sellerId);

  buyerSockets.forEach(s => s.emit('order:confirmation', {
    type: 'fill', side: 'buy', pair: trade.pair,
    price: trade.price, quantity: trade.quantity,
    fee: trade.takerFee || 0, tradeId: trade.id, timestamp: trade.timestamp,
  }));

  sellerSockets.forEach(s => s.emit('order:confirmation', {
    type: 'fill', side: 'sell', pair: trade.pair,
    price: trade.price, quantity: trade.quantity,
    fee: trade.makerFee || 0, tradeId: trade.id, timestamp: trade.timestamp,
  }));

  // Persist trade to MongoDB (skip bot-only trades)
  if (!trade.buyerId.startsWith('BOT-') || !trade.sellerId.startsWith('BOT-')) {
    if (isDBConnected()) {
      TradeModel.create({
        tradeId: trade.id, pair: trade.pair, price: trade.price,
        quantity: trade.quantity, buyOrderId: trade.buyOrderId,
        sellOrderId: trade.sellOrderId, buyerId: trade.buyerId,
        sellerId: trade.sellerId, makerOrderId: trade.makerOrderId,
        takerOrderId: trade.takerOrderId, total: trade.price * trade.quantity,
        timestamp: new Date(trade.timestamp),
      }).catch(() => {});
    }
  }

  // Check price alerts
  checkPriceAlerts(trade.pair, trade.price);
});

engine.on('order:updated', (order) => {
  const sockets = getUserSockets(order.userId);
  sockets.forEach(s => s.emit('order:updated', order));

  if (!order.userId.startsWith('BOT-') && isDBConnected()) {
    OrderModel.updateOne(
      { orderId: order.id },
      {
        orderId: order.id, pair: order.pair, side: order.side,
        type: order.type, price: order.price, quantity: order.quantity,
        filledQty: order.filledQty, remainingQty: order.remainingQty,
        status: order.status, userId: order.userId,
        fills: order.fills.map(f => ({
          tradeId: f.tradeId, price: f.price, quantity: f.quantity,
          timestamp: new Date(f.timestamp),
        })),
        timestamp: new Date(order.timestamp),
      },
      { upsert: true }
    ).catch(() => {});
  }
});

engine.on('order:triggered', (order) => {
  const sockets = getUserSockets(order.userId);
  sockets.forEach(s => s.emit('order:triggered', {
    orderId: order.id, pair: order.pair, side: order.side,
    price: order.price, stopPrice: order.stopPrice,
  }));
});

// ---------- Socket tracking ----------
const connectedUsers = {};

function getUserSockets(userId) {
  return connectedUsers[userId] ? Array.from(connectedUsers[userId]) : [];
}

io.on('connection', (socket) => {
  let userId = null;

  socket.on('auth', (id) => {
    userId = id;
    if (!connectedUsers[userId]) connectedUsers[userId] = new Set();
    connectedUsers[userId].add(socket);
    socket.emit('auth:success', { userId: id });
  });

  socket.on('subscribe', (pair) => {
    socket.join(pair);
    const depth = engine.getOrderBook(pair);
    socket.emit('orderbook:update', { pair, ...depth });
    const trades = engine.tradeHistory.getRecentTrades(pair, 50);
    socket.emit('trades:history', { pair, trades });
    const candles = engine.tradeHistory.getCandles(pair);
    socket.emit('candles:history', { pair, candles });
    const stats = engine.tradeHistory.getStats24h(pair);
    socket.emit('stats:update', stats);
  });

  socket.on('unsubscribe', (pair) => { socket.leave(pair); });

  socket.on('disconnect', () => {
    if (userId && connectedUsers[userId]) {
      connectedUsers[userId].delete(socket);
      if (connectedUsers[userId].size === 0) delete connectedUsers[userId];
    }
  });
});

// ---------- REST API ----------

app.post('/api/login', async (req, res) => {
  const { userId } = req.body;
  if (!userId || typeof userId !== 'string' || userId.trim().length === 0) {
    return res.status(400).json({ error: 'Valid user ID required' });
  }
  try {
    const user = await userStore.loginUser(userId.trim());
    res.json({
      success: true,
      user: { id: user.id, balances: user.balances, createdAt: user.createdAt },
      feeRates,
    });
  } catch (err) {
    res.status(500).json({ error: 'Login failed' });
  }
});

app.get('/api/pairs', (req, res) => {
  const pairs = TRADING_PAIRS.map(p => {
    const stats = engine.tradeHistory.getStats24h(p.symbol);
    return {
      symbol: p.symbol, base: p.base, quote: p.quote,
      baseName: p.baseName, baseIcon: p.baseIcon,
      price: currentPrices[p.symbol], tickSize: p.tickSize, minQty: p.minQty,
      stats24h: stats,
    };
  });
  res.json({ pairs, feeRates });
});

// Place order (limit, market, stop-limit)
app.post('/api/order', (req, res) => {
  const { pair, side, type, price, stopPrice, quantity, userId } = req.body;

  if (!pair || !side || !type || !quantity || !userId) {
    return res.status(400).json({ error: 'Missing required fields' });
  }
  if (!['buy', 'sell'].includes(side)) {
    return res.status(400).json({ error: 'Side must be buy or sell' });
  }
  if (!['limit', 'market', 'stop-limit'].includes(type)) {
    return res.status(400).json({ error: 'Type must be limit, market, or stop-limit' });
  }
  if (type === 'limit' && (!price || price <= 0)) {
    return res.status(400).json({ error: 'Limit orders require a positive price' });
  }
  if (type === 'stop-limit' && (!stopPrice || stopPrice <= 0 || !price || price <= 0)) {
    return res.status(400).json({ error: 'Stop-limit orders require stop price and limit price' });
  }
  if (quantity <= 0) {
    return res.status(400).json({ error: 'Quantity must be positive' });
  }

  const user = userStore.getUser(userId);
  if (!user) return res.status(404).json({ error: 'User not found' });

  const pairInfo = TRADING_PAIRS.find(p => p.symbol === pair);
  if (!pairInfo) return res.status(400).json({ error: 'Invalid trading pair' });

  // Check balance
  if (side === 'buy') {
    const orderPrice = type === 'market' ? currentPrices[pair] * 1.01 : price;
    const cost = orderPrice * quantity;
    if (user.balances.USDT < cost) {
      return res.status(400).json({ error: 'Insufficient USDT balance' });
    }
    userStore.lockFunds(userId, 'USDT', cost);
  } else {
    if (user.balances[pairInfo.base] < quantity) {
      return res.status(400).json({ error: `Insufficient ${pairInfo.base} balance` });
    }
    userStore.lockFunds(userId, pairInfo.base, quantity);
  }

  const result = engine.placeOrder({ pair, side, type, price, stopPrice, quantity, userId });

  // Process fills
  result.trades.forEach(trade => {
    const buyerCost = trade.price * trade.quantity;
    const buyerFee = trade.buyerId === userId ? (trade.takerFee || 0) : (trade.makerFee || 0);
    const sellerFee = trade.sellerId === userId ? (trade.takerFee || 0) : (trade.makerFee || 0);

    userStore.creditFunds(trade.buyerId, pairInfo.base, trade.quantity);
    userStore.creditFunds(trade.sellerId, 'USDT', buyerCost - sellerFee);

    const buyerUser = userStore.getUser(trade.buyerId);
    const sellerUser = userStore.getUser(trade.sellerId);
    if (buyerUser) buyerUser.tradeHistory.push(trade);
    if (sellerUser) sellerUser.tradeHistory.push(trade);

    if (!trade.buyerId.startsWith('BOT-')) userStore.persistUserBalances(trade.buyerId);
    if (!trade.sellerId.startsWith('BOT-')) userStore.persistUserBalances(trade.sellerId);
  });

  if (side === 'buy' && result.order.status === 'cancelled') {
    const refund = (type === 'limit' ? price : currentPrices[pair] * 1.01) * result.order.remainingQty;
    userStore.unlockFunds(userId, 'USDT', refund);
  }
  if (side === 'sell' && result.order.status === 'cancelled') {
    userStore.unlockFunds(userId, pairInfo.base, result.order.remainingQty);
  }

  if (result.trades.length > 0) {
    currentPrices[pair] = result.trades[result.trades.length - 1].price;
  }

  if (!userId.startsWith('BOT-')) userStore.persistUserBalances(userId);

  res.json({
    success: true, order: result.order, trades: result.trades,
    balances: user.balances, feeRates,
  });
});

app.delete('/api/order/:id', (req, res) => {
  const { userId } = req.query;
  const order = engine.getOrder(req.params.id);
  if (!order) return res.status(404).json({ error: 'Order not found' });
  if (order.userId !== userId) return res.status(403).json({ error: 'Not your order' });

  const pairInfo = TRADING_PAIRS.find(p => p.symbol === order.pair);
  const cancelled = engine.cancelOrder(req.params.id);
  if (!cancelled) return res.status(400).json({ error: 'Cannot cancel this order' });

  if (order.side === 'buy' && order.price) {
    userStore.unlockFunds(userId, 'USDT', order.price * order.remainingQty);
  } else if (order.side === 'sell') {
    userStore.unlockFunds(userId, pairInfo.base, order.remainingQty);
  }

  if (!userId.startsWith('BOT-')) userStore.persistUserBalances(userId);
  const user = userStore.getUser(userId);
  res.json({ success: true, order: cancelled, balances: user.balances });
});

app.get('/api/orderbook/:pair', (req, res) => {
  const depth = engine.getOrderBook(req.params.pair);
  res.json({ pair: req.params.pair, ...depth });
});

app.get('/api/trades/:pair', (req, res) => {
  const trades = engine.tradeHistory.getRecentTrades(req.params.pair, 50);
  res.json({ pair: req.params.pair, trades });
});

app.get('/api/candles/:pair', (req, res) => {
  const candles = engine.tradeHistory.getCandles(req.params.pair);
  res.json({ pair: req.params.pair, candles });
});

// 24h Stats
app.get('/api/stats/:pair', (req, res) => {
  const stats = engine.tradeHistory.getStats24h(req.params.pair);
  res.json(stats);
});

app.get('/api/stats', (req, res) => {
  const allStats = {};
  TRADING_PAIRS.forEach(p => {
    allStats[p.symbol] = engine.tradeHistory.getStats24h(p.symbol);
  });
  res.json({ stats: allStats, prices: currentPrices });
});

// Leaderboard
app.get('/api/leaderboard', (req, res) => {
  const leaderboard = engine.tradeHistory.getLeaderboard(20);
  res.json({ leaderboard });
});

// Portfolio
app.get('/api/portfolio/:userId', async (req, res) => {
  const user = userStore.getUser(req.params.userId);
  if (!user) return res.status(404).json({ error: 'User not found' });

  const openOrders = engine.getUserOpenOrders(req.params.userId);

  let recentTrades = [];
  try {
    if (isDBConnected()) {
      const dbTrades = await TradeModel.find({
        $or: [{ buyerId: req.params.userId }, { sellerId: req.params.userId }],
      }).sort({ timestamp: -1 }).limit(50).lean();

      if (dbTrades.length > 0) {
        recentTrades = dbTrades.map(t => ({
          id: t.tradeId, pair: t.pair, price: t.price,
          quantity: t.quantity, buyerId: t.buyerId, sellerId: t.sellerId,
          total: t.total, timestamp: t.timestamp?.getTime() || Date.now(),
        }));
      }
    }
    if (recentTrades.length === 0) {
      recentTrades = (user.tradeHistory || []).slice(-50).reverse();
    }
  } catch {
    recentTrades = (user.tradeHistory || []).slice(-50).reverse();
  }

  // Calculate P&L
  let totalValue = user.balances.USDT || 0;
  const holdings = [];
  TRADING_PAIRS.forEach(p => {
    const amt = user.balances[p.base] || 0;
    if (amt > 0.0001) {
      const value = amt * (currentPrices[p.symbol] || 0);
      totalValue += value;
      holdings.push({ symbol: p.base, amount: amt, value, price: currentPrices[p.symbol] });
    }
  });

  res.json({
    balances: user.balances, openOrders, recentTrades,
    prices: currentPrices, totalValue, holdings, feeRates,
  });
});

// Order History (all orders, with optional filters)
app.get('/api/orders/:userId', async (req, res) => {
  const { status, pair } = req.query;
  let orders = engine.getUserOrders(req.params.userId);

  if (status) orders = orders.filter(o => o.status === status);
  if (pair) orders = orders.filter(o => o.pair === pair);

  orders.sort((a, b) => b.timestamp - a.timestamp);
  res.json({ orders: orders.slice(0, 100) });
});

// Price Alerts
app.post('/api/alerts', async (req, res) => {
  const { userId, pair, targetPrice, direction } = req.body;
  if (!userId || !pair || !targetPrice || !direction) {
    return res.status(400).json({ error: 'Missing fields' });
  }

  if (isDBConnected()) {
    try {
      const alert = await AlertModel.create({ userId, pair, targetPrice, direction });
      res.json({ success: true, alert });
    } catch (err) {
      res.status(500).json({ error: 'Failed to create alert' });
    }
  } else {
    // In-memory fallback
    const alert = { id: Date.now().toString(), userId, pair, targetPrice, direction, triggered: false, createdAt: new Date() };
    if (!global._alerts) global._alerts = [];
    global._alerts.push(alert);
    res.json({ success: true, alert });
  }
});

app.get('/api/alerts/:userId', async (req, res) => {
  if (isDBConnected()) {
    try {
      const alerts = await AlertModel.find({ userId: req.params.userId, triggered: false }).lean();
      res.json({ alerts });
    } catch {
      res.json({ alerts: [] });
    }
  } else {
    const alerts = (global._alerts || []).filter(a => a.userId === req.params.userId && !a.triggered);
    res.json({ alerts });
  }
});

app.delete('/api/alerts/:id', async (req, res) => {
  if (isDBConnected()) {
    await AlertModel.deleteOne({ _id: req.params.id }).catch(() => {});
  } else {
    global._alerts = (global._alerts || []).filter(a => a.id !== req.params.id);
  }
  res.json({ success: true });
});

// Check price alerts
async function checkPriceAlerts(pair, price) {
  try {
    if (isDBConnected()) {
      const triggered = await AlertModel.find({
        pair, triggered: false,
        $or: [
          { direction: 'above', targetPrice: { $lte: price } },
          { direction: 'below', targetPrice: { $gte: price } },
        ],
      });

      for (const alert of triggered) {
        alert.triggered = true;
        alert.triggeredAt = new Date();
        await alert.save();

        const sockets = getUserSockets(alert.userId);
        sockets.forEach(s => s.emit('alert:triggered', {
          pair: alert.pair, targetPrice: alert.targetPrice,
          currentPrice: price, direction: alert.direction,
        }));
      }
    } else {
      // In-memory alerts
      (global._alerts || []).forEach(alert => {
        if (alert.pair !== pair || alert.triggered) return;
        const hit = alert.direction === 'above' ? price >= alert.targetPrice : price <= alert.targetPrice;
        if (hit) {
          alert.triggered = true;
          const sockets = getUserSockets(alert.userId);
          sockets.forEach(s => s.emit('alert:triggered', {
            pair: alert.pair, targetPrice: alert.targetPrice,
            currentPrice: price, direction: alert.direction,
          }));
        }
      });
    }
  } catch {}
}

app.get('/api/prices', (req, res) => {
  res.json({ prices: currentPrices });
});

app.get('/api/fees', (req, res) => {
  res.json({ feeRates });
});

// ---------- Start ----------
const PORT = process.env.PORT || 3000;

async function startServer() {
  const dbConnected = await connectDB();

  server.listen(PORT, () => {
    console.log(`\n🏦 DEX Exchange running on http://localhost:${PORT}`);
    console.log(`📦 Database: ${dbConnected ? 'MongoDB Atlas ✅' : 'In-memory only ⚠️'}`);
    console.log(`💰 Fees: Maker ${feeRates.maker * 100}% | Taker ${feeRates.taker * 100}%\n`);

    priceFeed.start();
    simulator.start();
    console.log('🤖 Price simulator started — generating market activity...\n');

    setInterval(() => {
      io.emit('prices:update', currentPrices);
      // Broadcast stats periodically
      const allStats = {};
      TRADING_PAIRS.forEach(p => {
        allStats[p.symbol] = engine.tradeHistory.getStats24h(p.symbol);
      });
      io.emit('stats:all', allStats);
    }, 1000);

    if (dbConnected) {
      setInterval(() => {
        if (isDBConnected()) userStore.persistAllDirtyUsers();
      }, 10000);
    }
  });
}

startServer().catch(err => {
  console.error('❌ Failed to start server:', err);
  process.exit(1);
});
