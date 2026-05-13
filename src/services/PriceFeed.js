// Real-Time Price Feed — Binance Public API
// Fetches live crypto prices for all trading pairs

const { TRADING_PAIRS, currentPrices } = require('../data/assets');

class PriceFeed {
  constructor() {
    this.interval = null;
    this.pollMs = 5000; // 5 second polling
    this.binanceSymbols = this._buildSymbolMap();
    this.lastFetch = 0;
    this.isRunning = false;
  }

  _buildSymbolMap() {
    // Map our symbols to Binance format: BTC/USDT -> BTCUSDT
    const map = {};
    TRADING_PAIRS.forEach(pair => {
      const binanceSym = pair.base + pair.quote; // e.g. BTCUSDT
      map[pair.symbol] = binanceSym;
    });
    return map;
  }

  async start() {
    if (this.isRunning) return;
    this.isRunning = true;

    console.log('📡 Starting real-time price feed from Binance...');

    // Fetch immediately
    await this._fetchPrices();

    // Then poll periodically
    this.interval = setInterval(async () => {
      await this._fetchPrices();
    }, this.pollMs);
  }

  stop() {
    if (this.interval) {
      clearInterval(this.interval);
      this.interval = null;
    }
    this.isRunning = false;
  }

  async _fetchPrices() {
    try {
      // Binance public API — no key required
      // Fetch all ticker prices in one call
      const response = await fetch('https://api.binance.com/api/v3/ticker/price');

      if (!response.ok) {
        console.warn(`⚠️ Binance API error: ${response.status}`);
        return;
      }

      const tickers = await response.json();

      // Build lookup map
      const priceMap = {};
      tickers.forEach(t => {
        priceMap[t.symbol] = parseFloat(t.price);
      });

      // Update our prices
      let updated = 0;
      TRADING_PAIRS.forEach(pair => {
        const binanceSym = this.binanceSymbols[pair.symbol];
        if (priceMap[binanceSym]) {
          currentPrices[pair.symbol] = priceMap[binanceSym];
          updated++;
        }
      });

      this.lastFetch = Date.now();

      if (updated > 0) {
        // Only log occasionally to avoid spam
        if (Math.random() < 0.1) {
          console.log(`📡 Prices updated: ${updated} pairs (BTC: $${currentPrices['BTC/USDT']?.toLocaleString()})`);
        }
      }
    } catch (err) {
      console.warn('⚠️ Price feed error:', err.message);
      // Don't crash — prices will fall back to last known or seed values
    }
  }

  // Get current price for a pair
  getPrice(pairSymbol) {
    return currentPrices[pairSymbol] || null;
  }

  // Get all prices
  getAllPrices() {
    return { ...currentPrices };
  }
}

module.exports = PriceFeed;
