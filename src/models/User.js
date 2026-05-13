// Mongoose User Model

const mongoose = require('mongoose');

const userSchema = new mongoose.Schema({
  userId: {
    type: String,
    required: true,
    unique: true,
    trim: true,
    index: true,
  },
  balances: {
    type: Map,
    of: Number,
    default: {},
  },
  createdAt: {
    type: Date,
    default: Date.now,
  },
  lastLogin: {
    type: Date,
    default: Date.now,
  },
  totalTrades: {
    type: Number,
    default: 0,
  },
  totalVolume: {
    type: Number,
    default: 0,
  },
}, {
  timestamps: true,
  collection: 'users',
});

// Convert Mongoose Map to plain object for the app
userSchema.methods.toBalancesObject = function () {
  const obj = {};
  if (this.balances) {
    this.balances.forEach((val, key) => {
      obj[key] = val;
    });
  }
  return obj;
};

const User = mongoose.model('User', userSchema);

module.exports = User;
