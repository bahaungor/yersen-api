const AppError = require('../utils/AppError');
const { logger } = require('../utils/logger');

// Express5 Already Have Built-In asyncHandler
exports.getUser = async (req, res) => {
  // Auto-tagged with requestId (always) + trace_id (only when OTel enabled)
  logger.info({ user_id: req.params.id }, 'Fetching user data');

  // Demo paths — pick behavior by id so every branch is reachable:
  // /api/example/404  → operational 404, logs `warn` (suppressed), NOT reported
  // /api/example/extra → 400 with extra fields, logs `warn`, NOT reported
  // /api/example/boom  → real bug (ReferenceError), 500, reported
  // /api/example/42    → happy path
  // /api/example/crash?type=exception → Uncaught Exception
  // /api/example/crash?type=rejection → Unhandled Rejection

  // Crash-path sample branch
  if (req.params.id === 'crash') {
    if (req.query.type === 'exception') {
      setTimeout(() => {
        throw new Error('kaboom');
      }, 10);
      return res.json({ message: 'Triggering uncaughtException' });
    }

    if (req.query.type === 'rejection') {
      Promise.reject(new Error('nope'));
      return res.json({ message: 'Triggering unhandledRejection' });
    }

    throw new AppError('Specify ?type=exception or ?type=rejection', 400);
  }

  if (req.params.id === '404') {
    throw new AppError('User not found', 404); // Clean 404
  }

  if (req.params.id === 'extra') {
    // Example Error w/ Extra Fields (code is consumed out of extra by AppError)
    throw new AppError('User age is under 18', 400, {
      reason: 'Law enforcement',
      attempts: 3,
      code: 'USER_UNDERAGE',
    });
  }

  if (req.params.id === 'boom') {
    // ReferenceError: User is not defined
    const user = await User.findById(req.params.id);
    return res.json(user);
  }

  res.json({ id: req.params.id, name: 'Demo User' });
};
