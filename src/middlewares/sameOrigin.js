// CSRF check: Save (POST/PUT/PATCH/DELETE) must come from YOUR app's page.
// Browsers always send Origin on these and a page can't fake it
// Reads (GET) change nothing, so they pass.
// Note: Non-browser callers (curl, other servers) send no Origin → blocked on saves
const AppError = require('../utils/AppError');
const { APP_ORIGIN } = require('../utils/config');

const READS = new Set(['GET', 'HEAD', 'OPTIONS']);

exports.sameOrigin = (req, res, next) =>
  READS.has(req.method) || req.get('origin') === APP_ORIGIN
    ? next()
    : next(new AppError('Request blocked', 403, { code: 'CROSS_ORIGIN' }));