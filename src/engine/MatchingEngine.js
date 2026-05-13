// Matching Engine — Advanced
// Supports: limit, market, stop-limit orders with partial fills and fees

const { v4: uuidv4 } = require('uuid');
const EventEmitter = require('events');
const OrderBook = require('./OrderBook');
const TradeHistory = require('./TradeHistory');

// Fee rates
const MAKER_FEE = 0.001;  // 0.1%
const TAKER_FEE = 0.0015; // 0.15%

class MatchingEngine extends EventEmitter {
  constructor() {
    super();
    this.orderBooks = {};  // pair -> OrderBook
    this.tradeHistory = new TradeHistory();
    this.allOrders = {};   // orderId -> order
    this.stopOrders = {};  // pair -> [stop orders]
  }

  getOrCreateBook(pair) {
    if (!this.orderBooks[pair]) {
      this.orderBooks[pair] = new OrderBook(pair);
    }
    return this.orderBooks[pair];
  }

  /**
   * Place an order
   * @param {Object} params
   * @param {string} params.pair
   * @param {string} params.side - 'buy' or 'sell'
   * @param {string} params.type - 'limit', 'market', or 'stop-limit'
   * @param {number} params.price - limit price
   * @param {number} params.stopPrice - stop trigger price (for stop-limit)
   * @param {number} params.quantity
   * @param {string} params.userId
   * @returns {Object} { order, trades }
   */
  placeOrder({ pair, side, type, price, stopPrice, quantity, userId }) {
    const order = {
      id: uuidv4(),
      pair,
      side,
      type,
      price: type === 'market' ? null : parseFloat(price),
      stopPrice: type === 'stop-limit' ? parseFloat(stopPrice) : null,
      quantity: parseFloat(quantity),
      remainingQty: parseFloat(quantity),
      filledQty: 0,
      status: type === 'stop-limit' ? 'pending' : 'open',
      userId,
      timestamp: Date.now(),
      fills: [],
      fees: 0,
    };

    this.allOrders[order.id] = order;
    this.emit('order:created', order);

    // Stop-limit orders are held until the stop price is triggered
    if (type === 'stop-limit') {
      if (!this.stopOrders[pair]) this.stopOrders[pair] = [];
      this.stopOrders[pair].push(order);
      this.emit('order:updated', order);
      return { order, trades: [] };
    }

    // Try to match
    const trades = this._matchOrder(order);

    // If order still has remaining qty and it's a limit order, add to book
    if (order.remainingQty > 0 && order.type === 'limit') {
      const book = this.getOrCreateBook(pair);
      if (order.side === 'buy') {
        book.addBid(order);
      } else {
        book.addAsk(order);
      }
      this.emit('orderbook:update', pair, book.getDepth());
    } else if (order.remainingQty > 0 && order.type === 'market') {
      order.status = order.filledQty > 0 ? 'partially_filled' : 'cancelled';
      this.emit('order:updated', order);
    }

    // Check if any stop orders should trigger
    if (trades.length > 0) {
      const lastPrice = trades[trades.length - 1].price;
      this._checkStopOrders(pair, lastPrice);
    }

    return { order, trades };
  }

  _matchOrder(incomingOrder) {
    const book = this.getOrCreateBook(incomingOrder.pair);
    const trades = [];
    const isBuy = incomingOrder.side === 'buy';
    const opposingSide = isBuy ? book.asks : book.bids;

    while (incomingOrder.remainingQty > 0 && opposingSide.length > 0) {
      const bestOrder = opposingSide[0];

      // Check if prices cross
      if (incomingOrder.type === 'limit') {
        if (isBuy && incomingOrder.price < bestOrder.price) break;
        if (!isBuy && incomingOrder.price > bestOrder.price) break;
      }

      // Determine fill quantity
      const fillQty = Math.min(incomingOrder.remainingQty, bestOrder.remainingQty);
      const fillPrice = bestOrder.price; // maker price

      // Calculate fees
      const tradeValue = fillPrice * fillQty;
      const makerFee = tradeValue * MAKER_FEE;
      const takerFee = tradeValue * TAKER_FEE;

      // Execute the fill
      incomingOrder.remainingQty -= fillQty;
      incomingOrder.filledQty += fillQty;
      incomingOrder.fees += takerFee;
      bestOrder.remainingQty -= fillQty;
      bestOrder.filledQty += fillQty;
      bestOrder.fees = (bestOrder.fees || 0) + makerFee;

      // Create trade record
      const trade = {
        id: uuidv4(),
        pair: incomingOrder.pair,
        price: fillPrice,
        quantity: fillQty,
        total: tradeValue,
        buyOrderId: isBuy ? incomingOrder.id : bestOrder.id,
        sellOrderId: isBuy ? bestOrder.id : incomingOrder.id,
        buyerId: isBuy ? incomingOrder.userId : bestOrder.userId,
        sellerId: isBuy ? bestOrder.userId : incomingOrder.userId,
        makerOrderId: bestOrder.id,
        takerOrderId: incomingOrder.id,
        makerFee,
        takerFee,
        timestamp: Date.now(),
      };

      trades.push(trade);
      this.tradeHistory.addTrade(trade);

      // Record fill on both orders
      const fillRecord = {
        tradeId: trade.id,
        price: fillPrice,
        quantity: fillQty,
        fee: 0,
        timestamp: trade.timestamp,
      };
      incomingOrder.fills.push({ ...fillRecord, fee: takerFee });
      bestOrder.fills.push({ ...fillRecord, fee: makerFee });

      // Update statuses
      if (bestOrder.remainingQty <= 0) {
        bestOrder.status = 'filled';
        opposingSide.shift();
        this.emit('order:updated', bestOrder);
      } else {
        bestOrder.status = 'partially_filled';
        this.emit('order:updated', bestOrder);
      }

      // Emit trade
      this.emit('trade:executed', trade);
    }

    // Update incoming order status
    if (incomingOrder.remainingQty <= 0) {
      incomingOrder.status = 'filled';
    } else if (incomingOrder.filledQty > 0) {
      incomingOrder.status = 'partially_filled';
    }
    this.emit('order:updated', incomingOrder);

    if (trades.length > 0) {
      this.emit('orderbook:update', incomingOrder.pair, book.getDepth());
    }

    return trades;
  }

  /**
   * Check and trigger stop-limit orders when price moves
   */
  _checkStopOrders(pair, currentPrice) {
    if (!this.stopOrders[pair] || this.stopOrders[pair].length === 0) return;

    const triggered = [];
    this.stopOrders[pair] = this.stopOrders[pair].filter(order => {
      if (order.status !== 'pending') return false;

      // Buy stop: triggers when price >= stopPrice (breaking out above)
      // Sell stop: triggers when price <= stopPrice (breaking down below)
      const shouldTrigger = order.side === 'buy'
        ? currentPrice >= order.stopPrice
        : currentPrice <= order.stopPrice;

      if (shouldTrigger) {
        triggered.push(order);
        return false;
      }
      return true;
    });

    // Convert triggered stop orders into limit orders and match
    triggered.forEach(order => {
      order.type = 'limit';
      order.status = 'open';
      this.emit('order:triggered', order);

      const book = this.getOrCreateBook(pair);
      const trades = this._matchOrder(order);

      if (order.remainingQty > 0) {
        if (order.side === 'buy') {
          book.addBid(order);
        } else {
          book.addAsk(order);
        }
        this.emit('orderbook:update', pair, book.getDepth());
      }
    });
  }

  cancelOrder(orderId) {
    const order = this.allOrders[orderId];
    if (!order) return null;
    if (order.status === 'filled' || order.status === 'cancelled') return null;

    // Remove from stop orders if pending
    if (order.status === 'pending' && this.stopOrders[order.pair]) {
      this.stopOrders[order.pair] = this.stopOrders[order.pair].filter(o => o.id !== orderId);
    }

    const book = this.getOrCreateBook(order.pair);
    book.removeOrder(orderId);

    order.status = 'cancelled';
    this.emit('order:updated', order);
    this.emit('orderbook:update', order.pair, book.getDepth());
    return order;
  }

  getOrderBook(pair) {
    return this.getOrCreateBook(pair).getDepth();
  }

  getOrder(orderId) {
    return this.allOrders[orderId] || null;
  }

  getUserOrders(userId, pair = null) {
    return Object.values(this.allOrders).filter(o => {
      if (o.userId !== userId) return false;
      if (pair && o.pair !== pair) return false;
      return true;
    });
  }

  getUserOpenOrders(userId) {
    return Object.values(this.allOrders).filter(
      o => o.userId === userId && (o.status === 'open' || o.status === 'partially_filled' || o.status === 'pending')
    );
  }

  getStopOrders(pair) {
    return (this.stopOrders[pair] || []).filter(o => o.status === 'pending');
  }

  // Get fee rates
  static getFeeRates() {
    return { maker: MAKER_FEE, taker: TAKER_FEE };
  }
}

module.exports = MatchingEngine;
