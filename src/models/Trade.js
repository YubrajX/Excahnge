// Mongoose Trade Model

const mongoose = require('mongoose');

const tradeSchema = new mongoose.Schema({
  tradeId: {
    type: String,
    required: true,
    unique: true,
    index: true,
  },
  pair: {
    type: String,
    required: true,
    index: true,
  },
  price: {
    type: Number,
    required: true,
  },
  quantity: {
    type: Number,
    required: true,
  },
  buyOrderId: String,
  sellOrderId: String,
  buyerId: {
    type: String,
    required: true,
    index: true,
  },
  sellerId: {
    type: String,
    required: true,
    index: true,
  },
  makerOrderId: String,
  takerOrderId: String,
  total: {
    type: Number, // price * quantity
  },
  timestamp: {
    type: Date,
    default: Date.now,
    index: true,
  },
}, {
  timestamps: false,
  collection: 'trades',
});

// Compound index for querying user trades
tradeSchema.index({ buyerId: 1, timestamp: -1 });
tradeSchema.index({ sellerId: 1, timestamp: -1 });
tradeSchema.index({ pair: 1, timestamp: -1 });

const Trade = mongoose.model('Trade', tradeSchema);

module.exports = Trade;
