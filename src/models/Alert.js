// Mongoose Price Alert Model

const mongoose = require('mongoose');

const alertSchema = new mongoose.Schema({
  userId: { type: String, required: true, index: true },
  pair: { type: String, required: true },
  targetPrice: { type: Number, required: true },
  direction: { type: String, enum: ['above', 'below'], required: true },
  triggered: { type: Boolean, default: false },
  createdAt: { type: Date, default: Date.now },
  triggeredAt: { type: Date },
}, {
  collection: 'alerts',
});

alertSchema.index({ userId: 1, triggered: 1 });

const Alert = mongoose.model('Alert', alertSchema);
module.exports = Alert;
