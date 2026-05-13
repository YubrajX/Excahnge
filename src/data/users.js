// User Store — In-memory cache backed by MongoDB persistence
// Hot data stays in memory for fast matching; DB persists across restarts

const { ASSETS } = require('./assets');
const UserModel = require('../models/User');
const { isDBConnected } = require('../db/connection');

const users = {};
const INITIAL_USDT_BALANCE = 100000;

// ===== In-memory operations (fast, used by matching engine) =====

function getOrCreateUserSync(userId) {
  if (!users[userId]) {
    const balances = { USDT: INITIAL_USDT_BALANCE };
    ASSETS.forEach(a => { balances[a.symbol] = 0; });
    users[userId] = {
      id: userId,
      balances,
      openOrders: [],
      tradeHistory: [],
      createdAt: Date.now(),
      _dirty: true, // needs DB sync
    };
  }
  return users[userId];
}

function getUser(userId) {
  return users[userId] || null;
}

function userExists(userId) {
  return !!users[userId];
}

function lockFunds(userId, asset, amount) {
  const user = users[userId];
  if (!user) return false;
  if (user.balances[asset] < amount) return false;
  user.balances[asset] -= amount;
  user._dirty = true;
  return true;
}

function creditFunds(userId, asset, amount) {
  const user = users[userId];
  if (!user) return false;
  user.balances[asset] = (user.balances[asset] || 0) + amount;
  user._dirty = true;
  return true;
}

function unlockFunds(userId, asset, amount) {
  return creditFunds(userId, asset, amount);
}

// ===== MongoDB persistence operations =====

/**
 * Login/create user — loads from DB or creates new user in both memory + DB
 */
async function loginUser(userId) {
  // Check memory first
  if (users[userId]) {
    // Update last login in DB (non-blocking)
    if (isDBConnected()) {
      UserModel.updateOne({ userId }, { lastLogin: new Date() }).catch(() => {});
    }
    return users[userId];
  }

  // If DB not connected, just create in memory
  if (!isDBConnected()) {
    return getOrCreateUserSync(userId);
  }

  // Try to load from DB
  try {
    let dbUser = await UserModel.findOne({ userId });

    if (dbUser) {
      // Load from DB into memory
      const balances = dbUser.toBalancesObject();
      users[userId] = {
        id: userId,
        balances,
        openOrders: [],
        tradeHistory: [],
        createdAt: dbUser.createdAt.getTime(),
        _dirty: false,
      };

      // Update last login
      dbUser.lastLogin = new Date();
      dbUser.save().catch(() => {});

      console.log(`👤 User ${userId} loaded from database`);
      return users[userId];
    }

    // Create new user in DB
    const balances = { USDT: INITIAL_USDT_BALANCE };
    ASSETS.forEach(a => { balances[a.symbol] = 0; });

    const balancesMap = new Map(Object.entries(balances));

    dbUser = new UserModel({
      userId,
      balances: balancesMap,
      createdAt: new Date(),
      lastLogin: new Date(),
    });
    await dbUser.save();

    users[userId] = {
      id: userId,
      balances,
      openOrders: [],
      tradeHistory: [],
      createdAt: Date.now(),
      _dirty: false,
    };

    console.log(`👤 New user ${userId} created in database`);
    return users[userId];

  } catch (err) {
    console.error(`❌ DB error for user ${userId}:`, err.message);
    // Fallback to in-memory only
    return getOrCreateUserSync(userId);
  }
}

/**
 * Save user balances to DB (called after trades)
 */
async function persistUserBalances(userId) {
  if (!isDBConnected()) return;
  const user = users[userId];
  if (!user || !user._dirty) return;
  
  // Skip bot users
  if (userId.startsWith('BOT-')) return;

  try {
    const balancesMap = new Map(Object.entries(user.balances));
    await UserModel.updateOne(
      { userId },
      { 
        balances: balancesMap,
        $inc: { totalTrades: 1 },
      },
      { upsert: true }
    );
    user._dirty = false;
  } catch (err) {
    console.error(`❌ Failed to persist balances for ${userId}:`, err.message);
  }
}

/**
 * Batch persist all dirty users (called periodically)
 */
async function persistAllDirtyUsers() {
  if (!isDBConnected()) return;
  const dirtyUsers = Object.entries(users).filter(
    ([id, u]) => u._dirty && !id.startsWith('BOT-')
  );

  if (dirtyUsers.length === 0) return;

  const bulkOps = dirtyUsers.map(([id, user]) => ({
    updateOne: {
      filter: { userId: id },
      update: { balances: new Map(Object.entries(user.balances)) },
      upsert: true,
    },
  }));

  try {
    await UserModel.bulkWrite(bulkOps);
    dirtyUsers.forEach(([, user]) => { user._dirty = false; });
  } catch (err) {
    console.error('❌ Bulk persist error:', err.message);
  }
}

module.exports = {
  users,
  getOrCreateUser: getOrCreateUserSync,
  getUser,
  userExists,
  lockFunds,
  creditFunds,
  unlockFunds,
  loginUser,
  persistUserBalances,
  persistAllDirtyUsers,
  INITIAL_USDT_BALANCE,
};
