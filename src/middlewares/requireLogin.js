// In front of every route that needs a login.
// The React app turns this 401 into "go to /login"
const AppError = require('../utils/AppError');
const { SESSION_MAX_DAYS } = require('../utils/config');
const { endSession } = require('../utils/sessions');
const MAX_AGE_MS = SESSION_MAX_DAYS * 86400_000;

exports.requireLogin = async (req, res, next) => {
  const { userId, loginAt } = req.session;
  if (userId && Date.now() - loginAt < MAX_AGE_MS) return next();
  if (userId) await endSession(req); // logged in too long ago: end it 
  throw new AppError('Not logged in', 401, { code: 'NOT_LOGGED_IN' });
};