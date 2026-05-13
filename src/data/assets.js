// Available crypto assets and trading pairs

const ASSETS = [
  { symbol: 'BTC',   name: 'Bitcoin',        icon: '₿',  seedPrice: 67500.00 },
  { symbol: 'ETH',   name: 'Ethereum',       icon: 'Ξ',  seedPrice: 3450.00  },
  { symbol: 'SOL',   name: 'Solana',         icon: '◎',  seedPrice: 178.50   },
  { symbol: 'ADA',   name: 'Cardano',        icon: '₳',  seedPrice: 0.62     },
  { symbol: 'DOT',   name: 'Polkadot',       icon: '●',  seedPrice: 8.45     },
  { symbol: 'LINK',  name: 'Chainlink',      icon: '⬡',  seedPrice: 18.30    },
  { symbol: 'AVAX',  name: 'Avalanche',      icon: '▲',  seedPrice: 42.80    },
  { symbol: 'MATIC', name: 'Polygon',        icon: '⬠',  seedPrice: 0.98     },
  { symbol: 'UNI',   name: 'Uniswap',        icon: '🦄', seedPrice: 12.50    },
  { symbol: 'ATOM',  name: 'Cosmos',         icon: '⚛',  seedPrice: 11.20    },
];

const QUOTE_ASSET = { symbol: 'USDT', name: 'Tether', icon: '$' };

const TRADING_PAIRS = ASSETS.map(asset => ({
  symbol: `${asset.symbol}/USDT`,
  base: asset.symbol,
  quote: 'USDT',
  baseName: asset.name,
  baseIcon: asset.icon,
  seedPrice: asset.seedPrice,
  tickSize: asset.seedPrice >= 100 ? 0.01 : 0.0001,
  minQty: asset.seedPrice >= 1000 ? 0.0001 : 0.01,
}));

// Current market prices (will be mutated by simulator)
const currentPrices = {};
TRADING_PAIRS.forEach(pair => {
  currentPrices[pair.symbol] = pair.seedPrice;
});

module.exports = { ASSETS, QUOTE_ASSET, TRADING_PAIRS, currentPrices };
