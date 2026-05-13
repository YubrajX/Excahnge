// Order Book — maintains sorted bid and ask arrays for a single trading pair

class OrderBook {
  constructor(pairSymbol) {
    this.pair = pairSymbol;
    this.bids = []; // sorted descending by price (highest first)
    this.asks = []; // sorted ascending by price (lowest first)
  }

  addBid(order) {
    const idx = this._sortedInsertIndex(this.bids, order.price, 'desc');
    this.bids.splice(idx, 0, order);
  }

  addAsk(order) {
    const idx = this._sortedInsertIndex(this.asks, order.price, 'asc');
    this.asks.splice(idx, 0, order);
  }

  removeBid(orderId) {
    const idx = this.bids.findIndex(o => o.id === orderId);
    if (idx !== -1) return this.bids.splice(idx, 1)[0];
    return null;
  }

  removeAsk(orderId) {
    const idx = this.asks.findIndex(o => o.id === orderId);
    if (idx !== -1) return this.asks.splice(idx, 1)[0];
    return null;
  }

  removeOrder(orderId) {
    return this.removeBid(orderId) || this.removeAsk(orderId);
  }

  getBestBid() {
    return this.bids.length > 0 ? this.bids[0] : null;
  }

  getBestAsk() {
    return this.asks.length > 0 ? this.asks[0] : null;
  }

  getSpread() {
    const bid = this.getBestBid();
    const ask = this.getBestAsk();
    if (!bid || !ask) return null;
    return ask.price - bid.price;
  }

  getDepth(levels = 20) {
    const aggregateSide = (orders, maxLevels) => {
      const map = new Map();
      for (const order of orders) {
        const key = order.price;
        if (!map.has(key)) map.set(key, { price: key, quantity: 0, orders: 0 });
        const level = map.get(key);
        level.quantity += order.remainingQty;
        level.orders += 1;
        if (map.size >= maxLevels * 2) break; // rough limit
      }
      return Array.from(map.values()).slice(0, maxLevels);
    };

    return {
      bids: aggregateSide(this.bids, levels),
      asks: aggregateSide(this.asks, levels),
    };
  }

  _sortedInsertIndex(arr, price, direction) {
    let lo = 0, hi = arr.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      const shouldGoLeft = direction === 'desc'
        ? arr[mid].price >= price
        : arr[mid].price <= price;
      if (shouldGoLeft) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }
}

module.exports = OrderBook;
