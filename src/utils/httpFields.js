// ONE outcome policy for completion AND error (same request musn't disagree)
// ECS server-side semantics: failure = 5xx ONLY; 4xx = success (the server
// CORRECTLY rejected a bad request). 'unknown' is reserved for genuinely
// indeterminable outcomes — do NOT bring it back for 4xx. Alerts key on
// event.outcome:failure (5xx), SLO/success-rate keys on success.
const outcomeOf = (statusCode) => (statusCode >= 500 ? 'failure' : 'success');

// SINGLE path extractor — used for url.path field AND every human message.
// originalUrl includes query string; query params can carry PII/tokens and
// Pino redact paths DON'T apply to message key. Never log raw originalUrl
const pathOf = (req) => (req.originalUrl || req.url || '').split('?')[0];

// url.query for COMPLETION FIELD only — never for _msg (that stays pathOf).
// Values of sensitive keys are replaced w/ bare REDACTED (OTel URL-redaction
// convention — bracketless so it survives percent-encoding readably). Keys
// matched case-insensitively. Set covers OAuth (code/token family), API keys,
// signatures (incl. OTel's spec defaults AWSAccessKeyId/Signature/sig/
// X-Goog-Signature), sessions. Extend per app; do NOT log raw query instead.
const SENSITIVE_QUERY_KEYS = new Set([
  'token',
  'access_token',
  'refresh_token',
  'id_token',
  'code',
  'password',
  'secret',
  'api_key',
  'apikey',
  'key',
  'sig',
  'signature',
  'authorization',
  'auth',
  'session',
  'session_id',
  'jwt',
  'credential',
  'credentials',
  'awsaccesskeyid',
  'x-goog-signature',
  'x-amz-signature',
]);

const queryOf = (req) => {
  const raw = req.originalUrl || req.url || '';
  const q = raw.indexOf('?');
  if (q === -1 || q === raw.length - 1) return undefined;
  // URLSearchParams never throws on malformed input; repeated keys preserved
  const params = new URLSearchParams(raw.slice(q + 1));
  const parts = [];
  for (const [k, v] of params) {
    parts.push(
      SENSITIVE_QUERY_KEYS.has(k.toLowerCase())
        ? `${encodeURIComponent(k)}=REDACTED`
        : `${encodeURIComponent(k)}=${encodeURIComponent(v)}`,
    );
  }
  return parts.length ? parts.join('&') : undefined;
};

// FULL route template across mounted routers: req.route.path is router-LOCAL
// ('/example/:id') and would collapse /api/x/:id with /admin/x/:id in queries
// Reads req._routePrefix (snapshotted at router entry by utils/router.js) —
// NOT req.baseUrl, because router restores baseUrl to '' before app-level
// errorHandler runs on next(err); raw baseUrl would make success and error
// lines DISAGREE on http.route for the same route (verified). baseUrl
// fallback covers routes defined directly on `app` (prefix '' = correct).
// Undefined when no route matched (404) — same contract as before.
// SOLE owner of http.route: completion line, error.captured & GlitchTip route
// tag all flow through here. Change here = changes all three together.
const routeOf = (req) =>
  req.route?.path ? `${req._routePrefix ?? req.baseUrl ?? ''}${req.route.path}` : undefined;

// content-length can be string | number | string[] and "0" is legitimate —
// truthiness checks silently drop zero. Presence check + safe numeric parse.
const sizeOf = (raw) => {
  if (raw === undefined || raw === null) return undefined;
  const n = Number(Array.isArray(raw) ? raw[0] : raw);
  return Number.isFinite(n) ? n : undefined;
};

// routeOf exported so errorHandler uses the SAME snapshot logic (no drift)
module.exports = { outcomeOf, pathOf, queryOf, routeOf, sizeOf };
