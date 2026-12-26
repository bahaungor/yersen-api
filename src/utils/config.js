// Single source of truth for identity values — logger, errorTracker & instrument.js
// MUST agree or the logs ↔ traces ↔ GlitchTip release pivots silently break
const PKG_VERSION = (() => {
  try {
    return require('../../package.json').version;
  } catch {
    return undefined;
  }
})();

// FAIL SAFE: default to production so deployment that forgets NODE_ENV never leaks error.stack + filesystem paths
// to clients (errorHandler gates `details: error.stack` on ENVIRONMENT === 'development').
// Asymmetric cost: wrong-toward-prod = stacks hidden locally (mild dev annoyance)
process.env.NODE_ENV ||= 'production'; // Actually Set NODE_ENV to 'production' by Default

module.exports = {
  SVC_NAME: process.env.SVC_NAME || 'yersen-api', // e.g aspire-api
  SVC_VERSION: process.env.SERVICE_VERSION || process.env.GIT_SHA || PKG_VERSION || '0.0.0',
  SVC_NAMESPACE: process.env.SERVICE_NAMESPACE || 'yersen', // e.g aspire (OpenTelemetry Group Field - Same For All)
  ENVIRONMENT: process.env.NODE_ENV,

  // ONE probe/scrape ignore list for ALL THREE consumers:
  //   logger.js         autoLogging.ignore
  //   instrument.js     ignoreIncomingRequestHook   (OTel server spans, any combo)
  //   errorTracker.js   httpIntegration.ignoreIncomingRequests (Sentry isolation, tracker+tracing)
  OBS_IGNORED_HTTP_PATHS: ['/health', '/healthz', '/readyz', '/ready', '/metrics'],

  // --- Browser error reports ---
  // Where /api/tunnel sends browser error reports
  // https://<GLITCHTIP_HOST>/api/<PROJECT_ID>/envelope/?sentry_key=<KEY>
  // 3 parts come from WEB project's DSN. Not set = reports are dropped
  GLITCHTIP_ENVELOPE_URL: process.env.GLITCHTIP_ENVELOPE_URL,

  // --- Email ---
  // smtp://user:pass@host:587 or smtps://…:465.
  // Not set in development = written to the log
  SMTP_URL: process.env.SMTP_URL,
  MAIL_FROM: process.env.MAIL_FROM || 'YERSEN <no-reply@yersen.greenide.com>',
  CONTACT_TO: process.env.CONTACT_TO || 'crew@greenide.com',

  // --- SESSION AUTHHENTICATION ---
  SESSION_SECRET: process.env.SESSION_SECRET,
  SESSION_IDLE_HOURS: Number(process.env.SESSION_IDLE_HOURS || 8),
  SESSION_MAX_DAYS: Number(process.env.SESSION_MAX_DAYS || 7),
  APP_ORIGIN: process.env.APP_ORIGIN || 'http://localhost:5173',

  // --- DB CONNECTION ---
  DATABASE_URL: process.env.DATABASE_URL,
  VALKEY_URL: process.env.VALKEY_URL,

  // --- Cloudflare's bot check ---
  TURNSTILE_SECRET: process.env.TURNSTILE_SECRET,

  // --- Scraper job (src/jobs/) ---
  // Browser Playwright drives (spread into launch options). NOT Playwright's own test browser (sites block it).
  // BROWSER_PATH: a browser file (container: Debian's chromium, exists for ARM + Intel)
  // else BROWSER_CHANNEL: an installed browser - 'chrome' (default) or 'msedge' (Windows without Chrome)
  BROWSER: process.env.BROWSER_PATH
    ? { executablePath: process.env.BROWSER_PATH }
    : { channel: process.env.BROWSER_CHANNEL || 'chrome' },
  // Public address of the R2 bucket: the API turns stored keys into image links with it
  FILES_URL: process.env.FILES_URL || 'https://img.yersen.greenide.com',
  // Cloudflare R2 bucket for product images (R2 → Manage API tokens → Object Read & Write)
  R2_ENDPOINT: process.env.R2_ENDPOINT, // https://<ACCOUNT_ID>.r2.cloudflarestorage.com
  R2_BUCKET: process.env.R2_BUCKET,
  R2_ACCESS_KEY_ID: process.env.R2_ACCESS_KEY_ID,
  R2_SECRET_ACCESS_KEY: process.env.R2_SECRET_ACCESS_KEY,
};
