// Shared by every login option: who am I, log out, reading the email field
const AppError = require('../utils/AppError');
const users = require('../models/users');
const { endSession } = require('../utils/sessions');

// What the browser may see. String(): the id is always text for the browser,
// whatever the database library returns ("42" or 42)
exports.publicUser = (user) => ({ id: String(user.id), name: user.name });

// Email from request body, trimmed and lowercased (DB  only stores lowercase)
exports.readEmail = (body) => {
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (!/^[^\s@]+@[^\s@]+$/.test(email))
    throw new AppError('Geçerli bir e-posta adresi yaz', 400, { code: 'EMAIL_INVALID' });
  return email;
};

// GET /api/auth/me → 200 user | 401 (requireLogin in front)
exports.me = async (req, res) => {
  const user = await users.findById(req.session.userId);
  if (!user) throw new AppError('Not logged in', 401, { code: 'NOT_LOGGED_IN' });
  res.json(exports.publicUser(user));
};

// POST /api/auth/logout → 204
exports.logout = async (req, res) => {
  await endSession(req);
  res.clearCookie('sid');
  res.status(204).end();
};
