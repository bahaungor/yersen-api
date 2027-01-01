// Cloudflare's bot check. Form sends one-time token; this asks Cloudflare
// whether a person, not a bot, produced it. Cloudflare unreachable = rejected.
// Usage → router.post('/contact', requireHuman, contact.send)
const AppError = require('./AppError');
const { TURNSTILE_SECRET } = require('./config');

const isHuman = async (token) => {
  if (!TURNSTILE_SECRET || typeof token !== 'string' || !token) return false;
  const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST',
    body: new URLSearchParams({ secret: TURNSTILE_SECRET, response: token }),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => null);
  const result = await response?.json().catch(() => null);
  return result?.success === true;
};

exports.requireHuman = async (req, res, next) => {
  if (await isHuman(req.body?.['cf-turnstile-response'])) return next();
  throw new AppError('Güvenlik kontrolü tamamlanamadı. Birkaç saniye sonra tekrar dene.', 403, {
    code: 'BOT_CHECK_FAILED',
  });
};
