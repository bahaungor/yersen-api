// Cloudflare's bot check. Form sends one-time token; this asks Cloudflare
// whether a person, not a bot, produced it. Cloudflare unreachable = rejected.
const { TURNSTILE_SECRET } = require('./config');

exports.isHuman = async (token) => {
  if (!TURNSTILE_SECRET || typeof token !== 'string' || !token) return false;
  const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST',
    body: new URLSearchParams({ secret: TURNSTILE_SECRET, response: token }),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => null);
  const result = await response?.json().catch(() => null);
  return result?.success === true;
};