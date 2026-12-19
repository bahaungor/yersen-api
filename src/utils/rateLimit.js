// Counts live in Valkey, so every pod shares them. Usage: limit({ name: 'login', minutes: 15, max: 10, by: 'ip+email', onlyFailures: true })
const { ipKeyGenerator, rateLimit } = require('express-rate-limit');
const { RedisStore } = require('rate-limit-redis');
const AppError = require('./AppError');
const { KEY_PREFIX, valkey, valkeyReady } = require('./valkey');

// Gmail ignores dots and "+anything": na.me+x@gmail.com = name@gmail.com.
// Used ONLY for rate-limit keys, so aliases can't each get a fresh limit.
const canon = (e) => {
  const at = e.lastIndexOf('@');
  if (at < 1) return e;
  const d = e.slice(at + 1);
  let u = e.slice(0, at).split('+')[0];
  if (d === 'gmail.com' || d === 'googlemail.com') u = u.replaceAll('.', '');
  return `${u}@${d}`;
};

// Max 254 characters (the longest valid email): a huge fake email can't create huge keys in Valkey.
// No email sent → counted by IP, not one shared "undefined" bucket
const emailOf = (req) => {
  const raw = req.body?.email;
  const e = typeof raw === 'string' ? raw.trim().toLowerCase().slice(0, 254) : '';
  return e ? canon(e) : ipKeyGenerator(req.ip);
};

// Defines 3 Distinct Rate-limiting Strategies For Tracking Attempt Limits (Like Login Failures or API Requests)
const KEYS = {
  ip: (req) => ipKeyGenerator(req.ip),                              // Per IP: Tracks actions strictly by the user's IP address.
  'ip+email': (req) => `${ipKeyGenerator(req.ip)}:${emailOf(req)}`, // Per IP + Email: One office shares one IP (Typos mustn't lock out everyone)
  email: emailOf,                                                   // Per Email: To prevent distributed brute-force attacks across multiple Ips
  user: (req) => req.session?.userId ?? ipKeyGenerator(req.ip),     // Logged-in user: General API limit; not logged in → per IP
};

exports.limit = ({ name, minutes, max, by = 'ip', onlyFailures = false }) =>
  rateLimit({
    windowMs: minutes * 60_000,
    limit: max,
    keyGenerator: KEYS[by],
    skipSuccessfulRequests: onlyFailures, // True = only failed tries count
    standardHeaders: 'draft-8',           // Tells the client when it may try again
    legacyHeaders: false,
    store: new RedisStore({
      prefix: `${KEY_PREFIX}rl:${name}:`,
      // The store talks to Valkey as soon as it's created (at require time, before startup connects),
      // so every command waits for the connection. Without the wait, every request fails with a 500
      sendCommand: async (...args) => {
        await valkeyReady;
        return valkey.sendCommand(args);
      },
    }),
    handler: (req, res, next) =>
      next(new AppError('Too many attempts. Try again later.', 429, { code: 'TOO_MANY_ATTEMPTS' })),
  });