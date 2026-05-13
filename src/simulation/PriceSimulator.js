// Price Simulator — generates bot orders to create market activity
// Uses real Binance prices as anchors; does NOT override them

const { TRADING_PAIRS, currentPrices } = require('../data/assets');

class PriceSimulator {
  constructor(matchingEngine, userStore) {
    this.engine = matchingEngine;
    this.userStore = userStore;
    this.interval = null;
    this.seedDelay = null;
    this.botIds = ['BOT-MM-001', 'BOT-MM-002', 'BOT-MM-003', 'BOT-ARB-001', 'BOT-RETAIL-001'];
    this.tickInterval = 3000; // ms between bot orders
    this.seeded = false;

    // Create bot accounts
    this.botIds.forEach(id => {
      const user = this.userStore.getOrCreateUser(id);
      user.balances.USDT = 10000000;
      TRADING_PAIRS.forEach(pair => {
        user.balances[pair.base] = 10000;
      });
    });
  }

  start() {
    if (this.interval) return;

    // Wait 6 seconds for Binance prices to arrive before seeding
    this.seedDelay = setTimeout(() => {
      this._seedOrderBooks();
      this.seeded = true;
      console.log('📈 Order books seeded with real market prices');

      // Start continuous simulation
      this.interval = setInterval(() => {
        this._tick();
      }, this.tickInterval);
    }, 6000);
  }

  stop() {
    if (this.seedDelay) { clearTimeout(this.seedDelay); this.seedDelay = null; }
    if (this.interval) { clearInterval(this.interval); this.interval = null; }
  }

  _seedOrderBooks() {
    TRADING_PAIRS.forEach(pair => {
      const price = currentPrices[pair.symbol];
      const spread = price * 0.0008; // 0.08% spread

      for (let i = 0; i < 15; i++) {
        const bidPrice = price - spread - (price * 0.0004 * (i + 1));
        const askPrice = price + spread + (price * 0.0004 * (i + 1));

        const baseQty = price >= 1000 ? 0.1 : (price >= 10 ? 5 : 100);
        const qty = baseQty * (1 + Math.random() * 2) * (1 + i * 0.3);

        const botId = this.botIds[Math.floor(Math.random() * this.botIds.length)];

        this.engine.placeOrder({
          pair: pair.symbol,
          side: 'buy',
          type: 'limit',
          price: Math.round(bidPrice / pair.tickSize) * pair.tickSize,
          quantity: Math.round(qty * 10000) / 10000,
          userId: botId,
        });

        this.engine.placeOrder({
          pair: pair.symbol,
          side: 'sell',
          type: 'limit',
          price: Math.round(askPrice / pair.tickSize) * pair.tickSize,
          quantity: Math.round(qty * 10000) / 10000,
          userId: botId,
        });
      }
    });
  }

  _tick() {
    // Pick a random pair
    const pair = TRADING_PAIRS[Math.floor(Math.random() * TRADING_PAIRS.length)];
    const price = currentPrices[pair.symbol]; // use real Binance price as anchor

    // Do NOT mutate currentPrices — let the Binance feed control prices
    // Just place orders near the current real price

    const botId = this.botIds[Math.floor(Math.random() * this.botIds.length)];
    const side = Math.random() > 0.5 ? 'buy' : 'sell';
    const isMarket = Math.random() < 0.12; // 12% chance of market order

    const baseQty = price >= 1000 ? 0.05 : (price >= 10 ? 2 : 50);
    const qty = baseQty * (0.5 + Math.random() * 1.5);

    if (isMarket) {
      this.engine.placeOrder({
        pair: pair.symbol,
        side,
        type: 'market',
        price: null,
        quantity: Math.round(qty * 10000) / 10000,
        userId: botId,
      });
    } else {
      // Limit order near current REAL price (small offset)
      const offset = price * 0.002 * (Math.random() * 2 - 1);
      const limitPrice = side === 'buy'
        ? price - Math.abs(offset)
        : price + Math.abs(offset);

      this.engine.placeOrder({
        pair: pair.symbol,
        side,
        type: 'limit',
        price: Math.round(Math.max(limitPrice, pair.tickSize) / pair.tickSize) * pair.tickSize,
        quantity: Math.round(qty * 10000) / 10000,
        userId: botId,
      });
    }
  }
}

module.exports = PriceSimulator;
