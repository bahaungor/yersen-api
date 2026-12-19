// Starting/ending login sessions. Each user also gets list of their session IDs in Valkey so ALL of them can be ended at once (PW reset, user deleted)
// Costs nothing per request: only login, logout and endAllSessions touch the list
const { promisify } = require('node:util');
const { SESSION_MAX_DAYS } = require('./config');
const { KEY_PREFIX, valkey } = require('./valkey');

const SESSION_PREFIX = `${KEY_PREFIX}sess:`; // where express-session keeps each session (session.js uses it too)
const userKey = (userId) => `${KEY_PREFIX}user:${userId}:sessions`;
exports.SESSION_PREFIX = SESSION_PREFIX;

// Logs this browser in (after a correct password or email code)
exports.startSession = async (req, userId) => {
  // a NEW session ID at login: an ID planted in the browser before login becomes useless (session fixation)
  await promisify(req.session.regenerate.bind(req.session))();
  req.session.userId = userId;
  req.session.loginAt = Date.now(); // For the maximum session age (requireLogin)
  await valkey.sAdd(userKey(userId), req.sessionID);
  await valkey.expire(userKey(userId), Math.ceil(SESSION_MAX_DAYS * 86400)); // No session outlives this, so neither does the list (Valkey wants seconds)
};

// Logs this browser out: the session is deleted from Valkey, so the old cookie stops working everywhere
exports.endSession = async (req) => {
  if (req.session.userId) await valkey.sRem(userKey(req.session.userId), req.sessionID);
  await promisify(req.session.destroy.bind(req.session))();
};

// Logs the user out on EVERY device at once (call it when you delete a user, too)
exports.endAllSessions = async (userId) => {
  const sessionIds = await valkey.sMembers(userKey(userId));
  await valkey.del([userKey(userId), ...sessionIds.map((id) => SESSION_PREFIX + id)]);
};