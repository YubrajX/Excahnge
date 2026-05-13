// Mongoose Order Model

const mongoose = require('mongoose');

const fillSchema = new mongoose.Schema({
  tradeId: String,
  price: Number,
  quantity: Number,
  timestamp: Date,
}, { _id: false });

const orderSchema = new mongoose.Schema({
  orderId: {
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
  side: {
    type: String,
    enum: ['buy', 'sell'],
    required: true,
  },
  type: {
    type: String,
    enum: ['limit', 'market'],
    required: true,
  },
  price: Number,
  quantity: {
    type: Number,
    required: true,
  },
  filledQty: {
    type: Number,
    default: 0,
  },
  remainingQty: {
    type: Number,
  },
  status: {
    type: String,
    enum: ['open', 'partially_filled', 'filled', 'cancelled'],
    default: 'open',
    index: true,
  },
  userId: {
    type: String,
    required: true,
    index: true,
  },
  fills: [fillSchema],
  timestamp: {
    type: Date,
    default: Date.now,
    index: true,
  },
}, {
  timestamps: true,
  collection: 'orders',
});

orderSchema.index({ userId: 1, status: 1 });
orderSchema.index({ userId: 1, timestamp: -1 });

const Order = mongoose.model('Order', orderSchema);

module.exports = Order;
