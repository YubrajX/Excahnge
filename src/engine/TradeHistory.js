// Trade History — stores trades, generates OHLCV candles and 24h market stats

class TradeHistory {
  constructor() {
    this.trades = {};  // pair -> trades[]
    this.stats24h = {}; // pair -> { volume, high, low, open, close, count, change }
  }

  addTrade(trade) {
    if (!this.trades[trade.pair]) this.trades[trade.pair] = [];
    this.trades[trade.pair].push(trade);

    // Keep only last 2000 trades per pair
    if (this.trades[trade.pair].length > 2000) {
      this.trades[trade.pair] = this.trades[trade.pair].slice(-2000);
    }

    // Update 24h stats
    this._updateStats(trade.pair);
  }

  getRecentTrades(pair, limit = 50) {
    const t = this.trades[pair] || [];
    return t.slice(-limit).reverse();
  }

  getLastPrice(pair) {
    const t = this.trades[pair];
    if (!t || t.length === 0) return null;
    return t[t.length - 1].price;
  }

  // 24h Market Stats
  _updateStats(pair) {
    const t = this.trades[pair] || [];
    const now = Date.now();
    const cutoff = now - 86400000; // 24h ago

    const recent = t.filter(tr => tr.timestamp >= cutoff);
    if (recent.length === 0) {
      this.stats24h[pair] = null;
      return;
    }

    const prices = recent.map(tr => tr.price);
    const open = recent[0].price;
    const close = recent[recent.length - 1].price;
    const high = Math.max(...prices);
    const low = Math.min(...prices);
    const volume = recent.reduce((s, tr) => s + (tr.quantity * tr.price), 0);
    const count = recent.length;
    const change = open > 0 ? ((close - open) / open) * 100 : 0;

    this.stats24h[pair] = {
      pair,
      open, high, low, close,
      volume,
      count,
      change: Math.round(change * 100) / 100,
      updatedAt: now,
    };
  }

  getStats24h(pair) {
    return this.stats24h[pair] || {
      pair,
      open: 0, high: 0, low: 0, close: 0,
      volume: 0, count: 0, change: 0,
    };
  }

  getAllStats24h() {
    return { ...this.stats24h };
  }

  // OHLCV candles
  getCandles(pair, intervalMs = 60000, limit = 100) {
    const t = this.trades[pair] || [];
    if (t.length === 0) return [];

    const candles = [];
    const now = Date.now();
    const start = now - (limit * intervalMs);

    let candleStart = start;
    let candleEnd = candleStart + intervalMs;

    let open = null, high = -Infinity, low = Infinity, close = null, volume = 0;
    let tradeIdx = 0;

    while (tradeIdx < t.length && t[tradeIdx].timestamp < start) tradeIdx++;

    for (let i = 0; i < limit; i++) {
      open = null; high = -Infinity; low = Infinity; close = null; volume = 0;

      while (tradeIdx < t.length && t[tradeIdx].timestamp < candleEnd) {
        const trade = t[tradeIdx];
        if (trade.timestamp >= candleStart) {
          if (open === null) open = trade.price;
          high = Math.max(high, trade.price);
          low = Math.min(low, trade.price);
          close = trade.price;
          volume += trade.quantity;
        }
        tradeIdx++;
      }

      if (open === null) {
        const lastClose = candles.length > 0 ? candles[candles.length - 1].close : null;
        if (lastClose !== null) {
          open = lastClose; high = lastClose; low = lastClose; close = lastClose;
        }
      }

      if (open !== null) {
        candles.push({
          time: Math.floor(candleStart / 1000),
          open, high, low, close,
          volume: Math.round(volume * 10000) / 10000,
        });
      }

      candleStart = candleEnd;
      candleEnd = candleStart + intervalMs;
    }

    return candles;
  }

  // Leaderboard — top traders by volume
  getLeaderboard(limit = 20) {
    const userStats = {};

    Object.values(this.trades).forEach(pairTrades => {
      pairTrades.forEach(trade => {
        // Skip bots
        if (trade.buyerId.startsWith('BOT-') && trade.sellerId.startsWith('BOT-')) return;

        const tradeValue = trade.price * trade.quantity;

        [trade.buyerId, trade.sellerId].forEach(uid => {
          if (uid.startsWith('BOT-')) return;
          if (!userStats[uid]) {
            userStats[uid] = { userId: uid, volume: 0, trades: 0, fees: 0 };
          }
          userStats[uid].volume += tradeValue;
          userStats[uid].trades += 1;
          userStats[uid].fees += (trade.makerFee || 0) + (trade.takerFee || 0);
        });
      });
    });

    return Object.values(userStats)
      .sort((a, b) => b.volume - a.volume)
      .slice(0, limit);
  }
}

module.exports = TradeHistory;
