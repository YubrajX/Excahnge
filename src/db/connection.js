// MongoDB Connection Manager

const mongoose = require('mongoose');

let isConnected = false;

async function connectDB() {
  if (isConnected) return true;

  const uri = process.env.MONGODB_URI;
  if (!uri) {
    console.warn('⚠️ MONGODB_URI not set — running without database persistence');
    return false;
  }

  try {
    await mongoose.connect(uri, {
      serverSelectionTimeoutMS: 15000,
      socketTimeoutMS: 20000,
    });
    isConnected = true;
    console.log('✅ Connected to MongoDB Atlas');

    mongoose.connection.on('error', (err) => {
      console.error('❌ MongoDB connection error:', err.message);
    });

    mongoose.connection.on('disconnected', () => {
      console.warn('⚠️ MongoDB disconnected');
      isConnected = false;
    });

    return true;
  } catch (err) {
    console.warn('⚠️ Could not connect to MongoDB:', err.message);
    console.warn('⚠️ The exchange will run without database persistence.');
    console.warn('💡 If using MongoDB Atlas, make sure your current IP is whitelisted:');
    console.warn('   https://cloud.mongodb.com → Network Access → Add Current IP');
    return false;
  }
}

function isDBConnected() {
  return isConnected && mongoose.connection.readyState === 1;
}

function getConnection() {
  return mongoose.connection;
}

module.exports = { connectDB, isDBConnected, getConnection };
