// PUT /api/v1/preferences { shop, avoid } → 204 + cookie "prefs". The browser keeps it, we store nothing.
// Why the SERVER sets it: Safari deletes storage and cookies written by page scripts after 7 days without a
// visit, but keeps cookies the server sets (WebKit tracking prevention). Not httpOnly: the page reads it back
// on load, and it holds no secret
const AppError = require('../utils/AppError');
const { ENVIRONMENT } = require('../utils/config');
const { isAvoidable } = require('../utils/additives');
const SHOPS = require('../scrapers');

exports.save = (req, res) => {
  const shop = typeof req.body?.shop === 'string' ? req.body.shop : '';
  if (shop && !Object.hasOwn(SHOPS, shop)) throw new AppError('Geçersiz market', 400, { code: 'SHOP_INVALID' });
  // null = hasn't picked yet (the app shows the picker), [] = picked nothing
  const avoid = Array.isArray(req.body?.avoid) ? [...new Set(req.body.avoid.filter(isAvoidable))] : null;
  // codes as one "E621.E631" text, not a list: every code picked must stay under the browser's 4 KB cookie limit
  res.cookie('prefs', JSON.stringify({ shop, avoid: avoid?.join('.') }), {
    maxAge: 365 * 86400_000,
    sameSite: 'lax',
    secure: ENVIRONMENT !== 'development', // HTTPS only (plain http in dev)
    path: '/',
  });
  res.status(204).end();
};
