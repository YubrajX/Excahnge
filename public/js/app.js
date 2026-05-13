// NexTrade DEX — Advanced Frontend Client
// Features: stop-limit, market overview, leaderboard, depth chart, trade match alerts, price alerts

(function () {
  'use strict';

  // ===== State =====
  let socket = null;
  let userId = null;
  let currentPair = 'BTC/USDT';
  let pairs = [];
  let balances = {};
  let currentPrices = {};
  let allStats = {};
  let orderSide = 'buy';
  let orderType = 'limit';
  let chart = null;
  let candleSeries = null;
  let depthChart = null;
  let depthAskSeries = null;
  let depthBidSeries = null;
  let showingDepth = false;
  let feeRates = { maker: 0.001, taker: 0.0015 };

  // ===== DOM Refs =====
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => document.querySelectorAll(sel);

  // ===== Login =====
  $('#login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = $('#user-id-input').value.trim();
    if (!id) return;

    try {
      const res = await fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: id }),
      });
      const data = await res.json();
      if (!data.success) return alert(data.error || 'Login failed');

      userId = data.user.id;
      balances = data.user.balances;
      if (data.feeRates) feeRates = data.feeRates;

      $('#login-overlay').classList.add('hidden');
      $('#app').classList.remove('hidden');
      $('#user-badge').textContent = userId;

      initSocket();
      loadPairs();
      updateBalanceDisplay();
    } catch (err) {
      alert('Connection error');
    }
  });

  // ===== Socket.IO =====
  function initSocket() {
    socket = io();
    socket.emit('auth', userId);

    socket.on('auth:success', () => {
      subscribeToPair(currentPair);
    });

    socket.on('orderbook:update', (data) => {
      if (data.pair === currentPair) renderOrderBook(data);
    });

    socket.on('trade:executed', (trade) => {
      if (trade.pair === currentPair) addTradeRow(trade);
    });

    socket.on('price:update', (data) => {
      if (data.pair === currentPair) {
        currentPrices[data.pair] = data.price;
        updatePairPrice(data.price);
        if (candleSeries) {
          candleSeries.update({
            time: Math.floor(data.timestamp / 1000),
            open: data.price, high: data.price, low: data.price, close: data.price,
          });
        }
      }
    });

    socket.on('prices:update', (prices) => {
      currentPrices = prices;
      updateTickerBar();
      updatePairDropdownPrices();
      if (currentPrices[currentPair]) {
        updatePairPrice(currentPrices[currentPair]);
      }
    });

    socket.on('trades:history', (data) => {
      if (data.pair === currentPair) {
        const list = $('#trades-list');
        list.innerHTML = '';
        data.trades.forEach(t => addTradeRow(t, false));
      }
    });

    socket.on('candles:history', (data) => {
      if (data.pair === currentPair && candleSeries && data.candles.length > 0) {
        candleSeries.setData(data.candles);
      }
    });

    socket.on('stats:update', (stats) => {
      if (stats && stats.pair === currentPair) {
        updateStatsBar(stats);
      }
    });

    socket.on('stats:all', (stats) => {
      allStats = stats;
      if (allStats[currentPair]) updateStatsBar(allStats[currentPair]);
      updateMarketsPage();
    });

    // ===== TRADE MATCH ALERTS =====
    socket.on('order:confirmation', (data) => {
      const pairBase = currentPair.split('/')[0];
      const action = data.side === 'buy' ? 'bought' : 'sold';
      const icon = data.side === 'buy' ? '🟢' : '🔴';

      showToast({
        type: data.side,
        icon: icon,
        title: `Trade Matched!`,
        detail: `${userId} ${action} ${data.quantity.toFixed(6)} ${data.pair.split('/')[0]} @ $${formatNum(data.price)}${data.fee ? ` | Fee: $${formatNum(data.fee)}` : ''}`,
      });

      // Update balance
      fetchPortfolio();
    });

    socket.on('order:updated', (order) => {
      if (order.userId === userId) {
        updateOpenOrders();
        if (order.status === 'partially_filled' && order.fills && order.fills.length > 0) {
          const lastFill = order.fills[order.fills.length - 1];
          const base = order.pair.split('/')[0];
          showToast({
            type: 'info',
            icon: '📊',
            title: `Partial Fill — ${order.side.toUpperCase()} ${order.pair}`,
            detail: `Filled ${lastFill.quantity.toFixed(6)} ${base} @ $${formatNum(lastFill.price)} | Remaining: ${order.remainingQty.toFixed(6)} ${base}`,
          });
        }
      }
    });

    // ===== GLOBAL TRADE FEED (all traders) =====
    socket.on('trade:executed', (trade) => {
      // Show who matched with whom for all non-bot trades
      if (!trade.buyerId.startsWith('BOT-') || !trade.sellerId.startsWith('BOT-')) {
        const base = trade.pair.split('/')[0];
        const isBuyerBot = trade.buyerId.startsWith('BOT-');
        const isSellerBot = trade.sellerId.startsWith('BOT-');

        if (!isBuyerBot && !isSellerBot) {
          // Both are real traders — show the match
          showTradeMatchBanner(trade);
        } else if (!isBuyerBot && trade.buyerId !== userId) {
          // Another real trader bought
          showTradeMatchBanner(trade);
        } else if (!isSellerBot && trade.sellerId !== userId) {
          // Another real trader sold
          showTradeMatchBanner(trade);
        }
      }
    });

    socket.on('order:triggered', (data) => {
      showToast({
        type: 'info', icon: '⚡',
        title: `Stop Order Triggered!`,
        detail: `${data.side.toUpperCase()} ${data.pair} — Stop hit at $${formatNum(data.stopPrice)}, limit order placed at $${formatNum(data.price)}`,
      });
    });

    socket.on('alert:triggered', (data) => {
      showToast({
        type: 'alert', icon: '🔔',
        title: `Price Alert!`,
        detail: `${data.pair} ${data.direction === 'above' ? '↑ above' : '↓ below'} $${formatNum(data.targetPrice)} — now $${formatNum(data.currentPrice)}`,
      });
    });
  }

  // ===== Trade Match Banner =====
  function showTradeMatchBanner(trade) {
    const base = trade.pair.split('/')[0];
    const buyer = trade.buyerId.startsWith('BOT-') ? 'Market Maker' : trade.buyerId;
    const seller = trade.sellerId.startsWith('BOT-') ? 'Market Maker' : trade.sellerId;

    // Only show for the current pair to avoid spam
    if (trade.pair !== currentPair) return;

    showToast({
      type: 'info',
      icon: '🔄',
      title: `Order Matched on ${trade.pair}`,
      detail: `${buyer} bought ${trade.quantity.toFixed(6)} ${base} from ${seller} @ $${formatNum(trade.price)}`,
      duration: 4000,
    });
  }

  function subscribeToPair(pair) {
    if (socket) {
      socket.emit('unsubscribe', currentPair);
      socket.emit('subscribe', pair);
    }
    currentPair = pair;
    const info = pairs.find(p => p.symbol === pair);
    if (info) {
      $('#current-pair-icon').textContent = info.baseIcon || '●';
      $('#current-pair-name').textContent = pair;
      $('#order-qty-asset').textContent = info.base;
      document.title = `${pair} — NexTrade DEX`;
    }
    // Reset UI
    $('#trades-list').innerHTML = '';
    $('#order-price').value = '';
    updateOrderButton();
    updateAvailable();
    initChart();
  }

  // ===== Load Pairs =====
  async function loadPairs() {
    try {
      const res = await fetch('/api/pairs');
      const data = await res.json();
      pairs = data.pairs;
      if (data.feeRates) feeRates = data.feeRates;
      currentPrices = {};
      pairs.forEach(p => { currentPrices[p.symbol] = p.price; });
      buildPairDropdown();
      updateTickerBar();
      populateAlertPairs();
      if (currentPrices[currentPair]) {
        updatePairPrice(currentPrices[currentPair]);
        $('#order-price').value = currentPrices[currentPair].toFixed(2);
      }
    } catch { }
  }

  function buildPairDropdown() {
    const dd = $('#pair-dropdown');
    dd.innerHTML = '';
    pairs.forEach(p => {
      const stats = p.stats24h || {};
      const chg = stats.change || 0;
      const el = document.createElement('div');
      el.className = `pair-item${p.symbol === currentPair ? ' active' : ''}`;
      el.innerHTML = `
        <div class="pair-item-icon">${p.baseIcon || '●'}</div>
        <div class="pair-item-info">
          <div class="pair-item-symbol">${p.symbol}</div>
          <div class="pair-item-name">${p.baseName || p.base}</div>
        </div>
        <div class="pair-item-price">$${formatNum(p.price)}</div>
        <div class="pair-item-change ${chg >= 0 ? 'up' : 'down'}">${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%</div>
      `;
      el.addEventListener('click', () => {
        dd.classList.remove('open');
        subscribeToPair(p.symbol);
        document.querySelectorAll('.pair-item').forEach(x => x.classList.remove('active'));
        el.classList.add('active');
        if (currentPrices[p.symbol]) {
          $('#order-price').value = currentPrices[p.symbol].toFixed(2);
        }
      });
      dd.appendChild(el);
    });
  }

  function updatePairDropdownPrices() {
    const items = $$('.pair-item');
    items.forEach((el, i) => {
      if (pairs[i]) {
        const priceEl = el.querySelector('.pair-item-price');
        if (priceEl && currentPrices[pairs[i].symbol]) {
          priceEl.textContent = `$${formatNum(currentPrices[pairs[i].symbol])}`;
        }
      }
    });
  }

  // Pair selector toggle
  $('#pair-selector-btn').addEventListener('click', (e) => {
    e.stopPropagation();
    $('#pair-dropdown').classList.toggle('open');
  });
  document.addEventListener('click', () => {
    $('#pair-dropdown').classList.remove('open');
  });

  function updatePairPrice(price) {
    $('#current-pair-price').textContent = `$${formatNum(price)}`;
    $('#spread-price').textContent = `$${formatNum(price)}`;
  }

  // ===== Stats Bar =====
  function updateStatsBar(stats) {
    if (!stats) return;
    const chg = stats.change || 0;
    const chgEl = $('#stat-change');
    chgEl.textContent = `${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%`;
    chgEl.className = `stat-value ${chg >= 0 ? 'up' : 'down'}`;
    $('#stat-high').textContent = stats.high > 0 ? `$${formatNum(stats.high)}` : '—';
    $('#stat-low').textContent = stats.low > 0 ? `$${formatNum(stats.low)}` : '—';
    $('#stat-volume').textContent = stats.volume > 0 ? `$${formatCompact(stats.volume)}` : '—';
    $('#stat-trades').textContent = stats.count || '0';
  }

  // ===== Ticker Bar =====
  function updateTickerBar() {
    const ticker = $('#price-ticker');
    const topPairs = ['BTC/USDT', 'ETH/USDT', 'SOL/USDT', 'ADA/USDT'];
    ticker.innerHTML = topPairs.map(sym => {
      const p = currentPrices[sym];
      return p ? `<span class="ticker-item">${sym.split('/')[0]} <span class="price">$${formatNum(p)}</span></span>` : '';
    }).join('');
  }

  // ===== Chart =====
  function initChart() {
    const container = $('#chart-container');
    container.innerHTML = '';
    chart = LightweightCharts.createChart(container, {
      layout: { background: { color: '#111827' }, textColor: '#94a3b8' },
      grid: { vertLines: { color: '#1e293b' }, horzLines: { color: '#1e293b' } },
      crosshair: { mode: 0, vertLine: { color: '#475569', width: 1, style: 3 }, horzLine: { color: '#475569', width: 1, style: 3 } },
      rightPriceScale: { borderColor: '#1e293b', scaleMargins: { top: 0.1, bottom: 0.1 } },
      timeScale: { borderColor: '#1e293b', timeVisible: true, secondsVisible: false },
      handleScroll: { vertTouchDrag: false },
    });
    candleSeries = chart.addCandlestickSeries({
      upColor: '#22c55e', downColor: '#ef4444', borderUpColor: '#22c55e', borderDownColor: '#ef4444',
      wickUpColor: '#22c55e', wickDownColor: '#ef4444',
    });
    new ResizeObserver(() => {
      chart.applyOptions({ width: container.clientWidth, height: container.clientHeight });
    }).observe(container);
  }

  // ===== Depth Chart =====
  function initDepthChart() {
    const container = $('#depth-container');
    container.innerHTML = '';
    depthChart = LightweightCharts.createChart(container, {
      layout: { background: { color: '#111827' }, textColor: '#94a3b8' },
      grid: { vertLines: { color: '#1e293b' }, horzLines: { color: '#1e293b' } },
      rightPriceScale: { visible: false },
      leftPriceScale: { visible: true, borderColor: '#1e293b' },
      timeScale: { visible: false },
      crosshair: { mode: 0 },
    });
    depthBidSeries = depthChart.addAreaSeries({ topColor: 'rgba(34,197,94,0.3)', bottomColor: 'rgba(34,197,94,0.02)', lineColor: '#22c55e', lineWidth: 2, priceScaleId: 'left' });
    depthAskSeries = depthChart.addAreaSeries({ topColor: 'rgba(239,68,68,0.3)', bottomColor: 'rgba(239,68,68,0.02)', lineColor: '#ef4444', lineWidth: 2, priceScaleId: 'left' });
    new ResizeObserver(() => {
      depthChart.applyOptions({ width: container.clientWidth, height: container.clientHeight });
    }).observe(container);
  }

  function updateDepthChart(bids, asks) {
    if (!depthChart || !showingDepth) return;
    // Build cumulative depth data
    let cumBids = [];
    let cumAsks = [];
    let cumQty = 0;
    // Bids: highest to lowest
    for (let i = 0; i < bids.length; i++) {
      cumQty += bids[i][1]; // amount
      cumBids.push({ time: bids[i][0], value: cumQty }); // price as time
    }
    cumQty = 0;
    for (let i = 0; i < asks.length; i++) {
      cumQty += asks[i][1];
      cumAsks.push({ time: asks[i][0], value: cumQty });
    }
    // lightweight-charts needs ascending time
    cumBids.sort((a, b) => a.time - b.time);
    cumAsks.sort((a, b) => a.time - b.time);
    depthBidSeries.setData(cumBids);
    depthAskSeries.setData(cumAsks);
  }

  $('#toggle-depth-btn').addEventListener('click', () => {
    showingDepth = !showingDepth;
    $('#toggle-depth-btn').classList.toggle('active', showingDepth);
    $('#chart-container').classList.toggle('hidden', showingDepth);
    $('#depth-container').classList.toggle('hidden', !showingDepth);
    if (showingDepth && !depthChart) initDepthChart();
  });

  // ===== Order Book =====
  function renderOrderBook(data) {
    const asksEl = $('#asks-list');
    const bidsEl = $('#bids-list');

    const askRows = (data.asks || []).slice(0, 15);
    const bidRows = (data.bids || []).slice(0, 15);
    const maxTotal = Math.max(
      ...askRows.map(a => a[0] * a[1]),
      ...bidRows.map(b => b[0] * b[1]),
      1
    );

    asksEl.innerHTML = askRows.map(([price, amount]) => {
      const total = price * amount;
      const pct = (total / maxTotal) * 100;
      return `<div class="ob-row ask" data-price="${price}">
        <div class="ob-bg" style="width:${pct}%"></div>
        <span class="ob-price">${formatNum(price)}</span>
        <span class="ob-amount">${amount.toFixed(4)}</span>
        <span class="ob-total">${formatNum(total)}</span>
      </div>`;
    }).join('');

    bidsEl.innerHTML = bidRows.map(([price, amount]) => {
      const total = price * amount;
      const pct = (total / maxTotal) * 100;
      return `<div class="ob-row bid" data-price="${price}">
        <div class="ob-bg" style="width:${pct}%"></div>
        <span class="ob-price">${formatNum(price)}</span>
        <span class="ob-amount">${amount.toFixed(4)}</span>
        <span class="ob-total">${formatNum(total)}</span>
      </div>`;
    }).join('');

    if (showingDepth) updateDepthChart(bidRows, askRows);

    // Click on price to fill order form
    $$('.ob-row').forEach(row => {
      row.addEventListener('click', () => {
        $('#order-price').value = row.dataset.price;
        updateOrderTotal();
      });
    });
  }

  // ===== Trades List =====
  function addTradeRow(trade, prepend = true) {
    const list = $('#trades-list');
    const side = trade.buyerId === userId || trade.makerOrderId === trade.sellOrderId ? 'buy' : 'sell';
    const el = document.createElement('div');
    el.className = `trade-row ${side}`;
    const time = new Date(trade.timestamp);
    el.innerHTML = `
      <span class="trade-price">${formatNum(trade.price)}</span>
      <span class="trade-amount">${trade.quantity.toFixed(6)}</span>
      <span class="trade-time">${time.toLocaleTimeString()}</span>
    `;
    if (prepend) { list.prepend(el); } else { list.appendChild(el); }
    // Keep list manageable
    while (list.children.length > 50) list.lastChild.remove();
  }

  // ===== Order Form =====
  // Type tabs
  $$('.type-tab').forEach(tab => {
    tab.addEventListener('click', () => {
      $$('.type-tab').forEach(t => t.classList.remove('active'));
      tab.classList.add('active');
      orderType = tab.dataset.type;

      // Show/hide price fields
      if (orderType === 'market') {
        $('#price-group').style.display = 'none';
        $('#stop-price-group').style.display = 'none';
      } else if (orderType === 'stop-limit') {
        $('#price-group').style.display = 'block';
        $('#stop-price-group').style.display = 'block';
      } else {
        $('#price-group').style.display = 'block';
        $('#stop-price-group').style.display = 'none';
      }
      updateOrderTotal();
    });
  });

  // Side tabs
  $$('.side-tab').forEach(tab => {
    tab.addEventListener('click', () => {
      $$('.side-tab').forEach(t => t.classList.remove('active'));
      tab.classList.add('active');
      orderSide = tab.dataset.side;
      updateOrderButton();
      updateAvailable();
      updateOrderTotal();
    });
  });

  function updateOrderButton() {
    const btn = $('#submit-order-btn');
    const base = currentPair.split('/')[0];
    btn.textContent = `${orderSide === 'buy' ? 'Buy' : 'Sell'} ${base}`;
    btn.className = `btn-order ${orderSide}`;
  }

  function updateAvailable() {
    const base = currentPair.split('/')[0];
    if (orderSide === 'buy') {
      $('#order-available').textContent = `${formatNum(balances.USDT || 0)} USDT`;
    } else {
      $('#order-available').textContent = `${(balances[base] || 0).toFixed(6)} ${base}`;
    }
  }

  // Price +/- buttons
  $('#price-minus').addEventListener('click', () => {
    const info = pairs.find(p => p.symbol === currentPair);
    const tick = info ? info.tickSize : 0.01;
    const val = parseFloat($('#order-price').value) || 0;
    $('#order-price').value = Math.max(0, val - tick).toFixed(2);
    updateOrderTotal();
  });
  $('#price-plus').addEventListener('click', () => {
    const info = pairs.find(p => p.symbol === currentPair);
    const tick = info ? info.tickSize : 0.01;
    const val = parseFloat($('#order-price').value) || 0;
    $('#order-price').value = (val + tick).toFixed(2);
    updateOrderTotal();
  });

  // Percentage buttons
  $$('.pct-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const pct = parseInt(btn.dataset.pct) / 100;
      const price = parseFloat($('#order-price').value) || currentPrices[currentPair] || 1;
      const base = currentPair.split('/')[0];

      if (orderSide === 'buy') {
        const usdt = balances.USDT || 0;
        const qty = (usdt * pct) / price;
        $('#order-quantity').value = qty.toFixed(6);
      } else {
        const asset = balances[base] || 0;
        $('#order-quantity').value = (asset * pct).toFixed(6);
      }
      updateOrderTotal();
    });
  });

  // Live total calculation
  $('#order-price').addEventListener('input', updateOrderTotal);
  $('#order-quantity').addEventListener('input', updateOrderTotal);
  $('#order-stop-price').addEventListener('input', updateOrderTotal);

  function updateOrderTotal() {
    const price = parseFloat($('#order-price').value) || currentPrices[currentPair] || 0;
    const qty = parseFloat($('#order-quantity').value) || 0;
    const total = price * qty;
    const fee = total * feeRates.taker;
    $('#order-total-value').textContent = `${formatNum(total)} USDT`;
    $('#order-fee-value').textContent = `${formatNum(fee)} USDT`;
  }

  // Submit order
  $('#order-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const price = parseFloat($('#order-price').value);
    const quantity = parseFloat($('#order-quantity').value);
    const stopPrice = parseFloat($('#order-stop-price').value);

    if (!quantity || quantity <= 0) return;
    if (orderType === 'limit' && (!price || price <= 0)) return;
    if (orderType === 'stop-limit' && (!stopPrice || !price)) return;

    const body = {
      pair: currentPair,
      side: orderSide,
      type: orderType,
      price: orderType !== 'market' ? price : null,
      stopPrice: orderType === 'stop-limit' ? stopPrice : null,
      quantity,
      userId,
    };

    try {
      const res = await fetch('/api/order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!data.success) {
        showToast({ type: 'sell', icon: '❌', title: 'Order Failed', detail: data.error });
        return;
      }

      balances = data.balances;
      updateBalanceDisplay();
      updateAvailable();
      $('#order-quantity').value = '';
      updateOrderTotal();

      // Show detailed match info for each fill
      const base = currentPair.split('/')[0];
      if (data.trades && data.trades.length > 0) {
        data.trades.forEach(trade => {
          const counterparty = orderSide === 'buy' ? trade.sellerId : trade.buyerId;
          const counterName = counterparty.startsWith('BOT-') ? 'Market Maker' : counterparty;
          showToast({
            type: orderSide,
            icon: orderSide === 'buy' ? '🟢' : '🔴',
            title: `${userId} ${orderSide === 'buy' ? 'bought' : 'sold'} ${trade.quantity.toFixed(6)} ${base}`,
            detail: `@ $${formatNum(trade.price)} | Counterparty: ${counterName}${data.order.remainingQty > 0 ? ` | Remaining: ${data.order.remainingQty.toFixed(6)} ${base}` : ' | Fully filled ✓'}`,
          });
        });
      } else if (data.order.status === 'pending') {
        showToast({ type: 'info', icon: '⏳', title: 'Stop Order Placed', detail: `Will trigger at $${formatNum(body.stopPrice)}` });
      } else if (data.order.status === 'open') {
        showToast({ type: 'info', icon: '📋', title: 'Limit Order Placed', detail: `${orderSide.toUpperCase()} ${quantity.toFixed(6)} ${base} @ $${formatNum(price)}` });
      }


      updateOpenOrders();
    } catch (err) {
      showToast({ type: 'sell', icon: '❌', title: 'Error', detail: err.message });
    }
  });

  // ===== Open Orders =====
  async function updateOpenOrders() {
    try {
      const res = await fetch(`/api/portfolio/${userId}`);
      const data = await res.json();
      balances = data.balances;
      updateBalanceDisplay();
      updateAvailable();

      const list = $('#open-orders-list');
      const orders = data.openOrders || [];
      $('#open-orders-count').textContent = orders.length;

      if (orders.length === 0) {
        list.innerHTML = '<div class="empty-state">No open orders</div>';
        return;
      }

      list.innerHTML = orders.map(o => {
        const fillPct = o.quantity > 0 ? Math.round((o.filledQty / o.quantity) * 100) : 0;
        const base = o.pair.split('/')[0];
        const statusLabel = o.status === 'pending' ? 'STOP' : o.side.toUpperCase();
        const statusClass = o.status === 'pending' ? 'pending' : o.side;
        return `<div class="oo-row">
          <span class="oo-side ${statusClass}">${statusLabel}</span>
          <div class="oo-details">
            ${o.pair} · ${o.price ? '$' + formatNum(o.price) : 'MKT'} × ${o.remainingQty.toFixed(6)} ${base}
            ${o.stopPrice ? `<br>Stop: $${formatNum(o.stopPrice)}` : ''}
          </div>
          <div class="oo-filled">
            ${fillPct}% filled
            <span class="fill-bar"><span class="fill-bar-inner" style="width:${fillPct}%"></span></span>
          </div>
          <button class="oo-cancel" onclick="cancelOrder('${o.id}')">Cancel</button>
        </div>`;
      }).join('');
    } catch { }
  }

  window.cancelOrder = async function (orderId) {
    try {
      const res = await fetch(`/api/order/${orderId}?userId=${userId}`, { method: 'DELETE' });
      const data = await res.json();
      if (data.success) {
        balances = data.balances;
        updateBalanceDisplay();
        updateAvailable();
        updateOpenOrders();
        showToast({ type: 'info', icon: '🗑️', title: 'Order Cancelled', detail: '' });
      }
    } catch { }
  };

  // ===== Balance Display =====
  function updateBalanceDisplay() {
    const usdt = balances.USDT || 0;
    $('#header-usdt-balance').textContent = `$${formatNum(usdt)}`;
  }

  // ===== Portfolio Sidebar =====
  $('#portfolio-toggle-btn').addEventListener('click', () => {
    $('#portfolio-overlay').classList.remove('hidden');
    fetchPortfolio();
  });
  $('#portfolio-close-btn').addEventListener('click', () => {
    $('#portfolio-overlay').classList.add('hidden');
  });
  $('#portfolio-overlay').addEventListener('click', (e) => {
    if (e.target === $('#portfolio-overlay')) {
      $('#portfolio-overlay').classList.add('hidden');
    }
  });

  // Portfolio tabs
  $$('.ptab').forEach(tab => {
    tab.addEventListener('click', () => {
      $$('.ptab').forEach(t => t.classList.remove('active'));
      tab.classList.add('active');
      $$('.portfolio-section').forEach(s => s.classList.add('hidden'));
      $(`#ptab-${tab.dataset.tab}`).classList.remove('hidden');
      if (tab.dataset.tab === 'allorders') loadAllOrders();
    });
  });

  async function fetchPortfolio() {
    try {
      const res = await fetch(`/api/portfolio/${userId}`);
      const data = await res.json();
      balances = data.balances;
      updateBalanceDisplay();
      updateAvailable();

      // Total value
      $('#portfolio-total-value').textContent = `$${formatNum(data.totalValue || 0)}`;

      // Balances tab
      const balDiv = $('#portfolio-balances');
      let html = '';

      // USDT first
      html += `<div class="bal-row">
        <div class="bal-left"><div class="bal-icon">💵</div><div><div class="bal-symbol">USDT</div><div class="bal-name">Tether</div></div></div>
        <div><div class="bal-amount">${formatNum(balances.USDT || 0)}</div></div>
      </div>`;

      // Then holdings
      if (data.holdings) {
        data.holdings.sort((a, b) => b.value - a.value);
        data.holdings.forEach(h => {
          const info = pairs.find(p => p.base === h.symbol);
          html += `<div class="bal-row">
            <div class="bal-left"><div class="bal-icon">${info?.baseIcon || '●'}</div><div><div class="bal-symbol">${h.symbol}</div><div class="bal-name">${info?.baseName || ''}</div></div></div>
            <div><div class="bal-amount">${h.amount.toFixed(6)}</div><div class="bal-usd">≈ $${formatNum(h.value)}</div></div>
          </div>`;
        });
      }
      balDiv.innerHTML = html;

      // Trade history tab
      const tradesDiv = $('#portfolio-trades');
      if (data.recentTrades && data.recentTrades.length > 0) {
        tradesDiv.innerHTML = data.recentTrades.map(t => {
          const isBuyer = t.buyerId === userId;
          const time = new Date(t.timestamp);
          return `<div class="pt-row">
            <span class="pt-side ${isBuyer ? 'buy' : 'sell'}">${isBuyer ? 'BUY' : 'SELL'}</span>
            <span class="pt-info">${t.pair} · ${t.quantity?.toFixed(6) || '—'} @ $${formatNum(t.price)} = $${formatNum(t.total || t.price * t.quantity)}</span>
            <span class="pt-time">${time.toLocaleString()}</span>
          </div>`;
        }).join('');
      } else {
        tradesDiv.innerHTML = '<div class="empty-state">No trades yet</div>';
      }
    } catch { }
  }

  // Order history with filters
  async function loadAllOrders() {
    const status = $('#order-status-filter').value;
    try {
      const res = await fetch(`/api/orders/${userId}?status=${status}`);
      const data = await res.json();
      const div = $('#portfolio-all-orders');
      if (data.orders && data.orders.length > 0) {
        div.innerHTML = data.orders.map(o => {
          const time = new Date(o.timestamp);
          const fillPct = o.quantity > 0 ? Math.round((o.filledQty / o.quantity) * 100) : 0;
          return `<div class="pt-row">
            <span class="pt-side ${o.side}">${o.side.toUpperCase()}</span>
            <span class="pt-info">
              ${o.pair} · ${o.type} · $${o.price ? formatNum(o.price) : 'MKT'} × ${o.quantity.toFixed(6)}
              <br>${o.status} · ${fillPct}% filled${o.fees ? ` · Fee: $${formatNum(o.fees)}` : ''}
            </span>
            <span class="pt-time">${time.toLocaleString()}</span>
          </div>`;
        }).join('');
      } else {
        div.innerHTML = '<div class="empty-state">No orders found</div>';
      }
    } catch { }
  }

  $('#order-status-filter').addEventListener('change', loadAllOrders);

  // ===== Navigation =====
  $$('.nav-tab').forEach(tab => {
    tab.addEventListener('click', () => {
      $$('.nav-tab').forEach(t => t.classList.remove('active'));
      tab.classList.add('active');
      const page = tab.dataset.page;
      // Show/hide pages
      $('#page-trade').classList.toggle('hidden', page !== 'trade');
      $('#stats-bar').classList.toggle('hidden', page !== 'trade');
      $('#page-markets').classList.toggle('hidden', page !== 'markets');
      $('#page-leaderboard').classList.toggle('hidden', page !== 'leaderboard');
      if (page === 'markets') updateMarketsPage();
      if (page === 'leaderboard') loadLeaderboard();
    });
  });

  // ===== Markets Page =====
  function updateMarketsPage() {
    const grid = $('#markets-grid');
    if (!grid) return;
    grid.innerHTML = pairs.map(p => {
      const price = currentPrices[p.symbol] || p.price;
      const stats = allStats[p.symbol] || p.stats24h || {};
      const chg = stats.change || 0;
      return `<div class="market-card" onclick="switchToPair('${p.symbol}')">
        <div class="mc-top">
          <div class="mc-pair">
            <div class="mc-icon">${p.baseIcon || '●'}</div>
            <div><div class="mc-symbol">${p.symbol}</div><div class="mc-name">${p.baseName}</div></div>
          </div>
          <div class="mc-change ${chg >= 0 ? 'up' : 'down'}">${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%</div>
        </div>
        <div class="mc-price">$${formatNum(price)}</div>
        <div class="mc-stats">
          <span>Vol <span class="val">$${formatCompact(stats.volume || 0)}</span></span>
          <span>High <span class="val">$${stats.high ? formatNum(stats.high) : '—'}</span></span>
          <span>Low <span class="val">$${stats.low ? formatNum(stats.low) : '—'}</span></span>
          <span>Trades <span class="val">${stats.count || 0}</span></span>
        </div>
      </div>`;
    }).join('');
  }

  window.switchToPair = function (pair) {
    subscribeToPair(pair);
    // Switch to trade page
    $$('.nav-tab').forEach(t => t.classList.remove('active'));
    $('#nav-trade').classList.add('active');
    $('#page-trade').classList.remove('hidden');
    $('#stats-bar').classList.remove('hidden');
    $('#page-markets').classList.add('hidden');
    $('#page-leaderboard').classList.add('hidden');
    if (currentPrices[pair]) {
      $('#order-price').value = currentPrices[pair].toFixed(2);
    }
    // Update dropdown
    $$('.pair-item').forEach((el, i) => {
      el.classList.toggle('active', pairs[i]?.symbol === pair);
    });
  };

  // ===== Leaderboard =====
  async function loadLeaderboard() {
    try {
      const res = await fetch('/api/leaderboard');
      const data = await res.json();
      const div = $('#leaderboard-table');
      let html = `<div class="lb-header"><span>Rank</span><span>Trader</span><span>Volume</span><span>Trades</span></div>`;
      if (data.leaderboard && data.leaderboard.length > 0) {
        html += data.leaderboard.map((u, i) => {
          const rankClass = i === 0 ? 'gold' : i === 1 ? 'silver' : i === 2 ? 'bronze' : '';
          const medal = i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : `#${i + 1}`;
          return `<div class="lb-row">
            <span class="lb-rank ${rankClass}">${medal}</span>
            <span class="lb-user">${u.userId}</span>
            <span class="lb-volume">$${formatCompact(u.volume)}</span>
            <span class="lb-trades">${u.trades}</span>
          </div>`;
        }).join('');
      } else {
        html += '<div class="empty-state" style="padding:20px">No trades yet — start trading to appear here!</div>';
      }
      div.innerHTML = html;
    } catch { }
  }

  // ===== Price Alerts =====
  $('#alert-btn').addEventListener('click', () => {
    $('#alerts-modal').classList.remove('hidden');
    loadAlerts();
  });
  $('#alerts-close-btn').addEventListener('click', () => {
    $('#alerts-modal').classList.add('hidden');
  });
  $('#alerts-modal').addEventListener('click', (e) => {
    if (e.target === $('#alerts-modal')) {
      $('#alerts-modal').classList.add('hidden');
    }
  });

  function populateAlertPairs() {
    const sel = $('#alert-pair');
    sel.innerHTML = pairs.map(p => `<option value="${p.symbol}">${p.symbol}</option>`).join('');
  }

  $('#alert-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const pair = $('#alert-pair').value;
    const targetPrice = parseFloat($('#alert-price').value);
    const direction = $('#alert-direction').value;
    if (!targetPrice) return;

    await fetch('/api/alerts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, pair, targetPrice, direction }),
    });
    $('#alert-price').value = '';
    loadAlerts();
    showToast({ type: 'info', icon: '🔔', title: 'Alert Set', detail: `${pair} ${direction} $${formatNum(targetPrice)}` });
  });

  async function loadAlerts() {
    try {
      const res = await fetch(`/api/alerts/${userId}`);
      const data = await res.json();
      const div = $('#alerts-list');
      if (data.alerts && data.alerts.length > 0) {
        div.innerHTML = data.alerts.map(a => `
          <div class="alert-row">
            <div class="alert-info">
              <strong>${a.pair}</strong> ${a.direction === 'above' ? '↑' : '↓'} $${formatNum(a.targetPrice)}
              <div class="alert-dir">${a.direction === 'above' ? 'Price goes above' : 'Price goes below'}</div>
            </div>
            <button class="alert-del" onclick="deleteAlert('${a._id || a.id}')">✕</button>
          </div>
        `).join('');
      } else {
        div.innerHTML = '<div class="empty-state">No active alerts</div>';
      }
    } catch { }
  }

  window.deleteAlert = async function (id) {
    await fetch(`/api/alerts/${id}`, { method: 'DELETE' });
    loadAlerts();
  };

  // ===== Logout =====
  $('#logout-btn').addEventListener('click', () => {
    if (socket) socket.disconnect();
    userId = null;
    balances = {};
    $('#app').classList.add('hidden');
    $('#login-overlay').classList.remove('hidden');
    $('#user-id-input').value = '';
  });

  // ===== Toast System =====
  function showToast({ type = 'info', icon = 'ℹ️', title, detail, duration = 5000 }) {
    const container = $('#toast-container');
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.innerHTML = `
      <span class="toast-icon">${icon}</span>
      <div class="toast-body">
        <div class="toast-title">${title}</div>
        ${detail ? `<div class="toast-detail">${detail}</div>` : ''}
      </div>
      <button class="toast-close" onclick="this.parentElement.remove()">✕</button>
    `;
    container.appendChild(el);
    setTimeout(() => {
      el.classList.add('removing');
      setTimeout(() => el.remove(), 300);
    }, duration);
  }

  // ===== Helpers =====
  function formatNum(n) {
    if (n === null || n === undefined) return '—';
    if (n >= 1000) return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    if (n >= 1) return n.toFixed(4);
    return n.toFixed(6);
  }

  function formatCompact(n) {
    if (!n || n === 0) return '0';
    if (n >= 1e9) return (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return (n / 1e6).toFixed(2) + 'M';
    if (n >= 1e3) return (n / 1e3).toFixed(1) + 'K';
    return n.toFixed(2);
  }

  // ===== Init =====
  initChart();

})();
