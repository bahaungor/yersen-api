const AppError = require('../utils/AppError');
const { logger } = require('../utils/logger');
const { outcomeOf, pathOf, routeOf } = require('../utils/httpFields');
const errorTracker = require('../utils/errorTracker');
const { errorFingerprint } = require('../utils/fingerprint');
const { deepScrub } = require('../utils/scrub');
const { toError } = require('../utils/toError');
const { ENVIRONMENT } = require('../utils/config');

// 404s become normal AppError & flow through single errorHandler funnel
exports.unknownEndpoint = (req, res, next) => {
  next(new AppError('Unknown endpoint', 404));
};

// Coerce then range-check .status/.statusCode (libs set strings/garbage);
// res.status(999) would THROW inside the error handler
const sanitizeStatus = (raw) => {
  const n = typeof raw === 'string' ? Number(raw) : raw;
  return Number.isInteger(n) && n >= 400 && n <= 599 ? n : 500;
};

// Same mechanism Sentry's own express errorHandler sets: these errors were NOT
// handled by app code (middleware caught them) — lets GlitchTip filter
// handled vs unhandled honestly instead of everything claiming handled:true
const MIDDLEWARE_MECHANISM = { type: 'middleware', handled: false };

exports.errorHandler = (err, req, res, next) => {
  // Trustworthy via trust proxy; same value logger mixin puts in client.address
  const clientAddress = req.ip || undefined;

  // Resp already started (late error) -> Express default handler takes over
  // after next(err), but reporting/logging happens HERE first so this isn't a
  // blind spot. Same funnel as normal errors (was a ~50-line copy that had
  // drifted once: fingerprinted the RAW value -> two fingerprints for one
  // failure). Differences, all keyed on `late`: always reported at error
  // level, outcome failure, error.headers_sent:true, no status_code (the
  // real one was already sent), prefixed _msg, next(err) instead of a body.
  const late = res.headersSent;

  // Shared normalizer — never "[object Object]"; real Errors passes untouched.
  // Runs BEFORE fingerprinting on every path (non-Error throws get toError's
  // synthesized frame -> one fingerprint per failure).
  const error = toError(err);
  const statusCode = sanitizeStatus(error.statusCode || error.status);

  // Framework/library 4xx = client fault, not bug (No scanner noise @GlitchTip)
  if (statusCode < 500 && error.isOperational === undefined) {
    error.isOperational = true;
  }

  const isOperational = error.isOperational === true;
  const shouldReport = late || statusCode >= 500 || !isOperational;
  const logLevel = shouldReport ? 'error' : 'warn';
  const fingerprint = errorFingerprint(error);

  // Operational 404s (scanner probes) = completion line only, no error.captured
  const skipErrorLog = !late && statusCode === 404 && isOperational;

  // FULL mounted route template via routeOf snapshot (baseUrl already restored here)
  const route = routeOf(req);

  // Same recursive scrub GlitchTip's beforeSend applies, run ONCE for both sink
  if (error.extra) deepScrub(error.extra);

  // Capture BEFORE error.captured line so log carries GlitchTip event id
  // (direct log -> event pivot). Safe to run first: buffered send + internal
  // try/catch — capture failure degrades to error.reported:false, never
  // to a missing log line or a hung request.
  const trackerEventId = shouldReport
    ? errorTracker.captureException(error, {
        requestId: req.id,
        method: req.method,
        route: route ?? 'unmatched', // route template (bounded cardinality)
        clientAddress,
        fingerprint, // align GlitchTip grouping with log-side fingerprint
        mechanism: MIDDLEWARE_MECHANISM,
        ...(error.extra && { extra: error.extra }),
      })
    : undefined;

  // eligible != sent: false while tracker is disabled AND when SDK call failed
  const reported = Boolean(trackerEventId);

  if (!skipErrorLog) {
    // SOLE owner of error details/stack (completion line carries no err);
    // outcomeOf = SAME policy as completion line
    logger[logLevel](
      {
        'event.name': 'error.captured',
        'event.category': 'error',
        'event.outcome': late ? 'failure' : outcomeOf(statusCode),
        'error.type': error.name || 'Error',
        'error.message': error.message,
        // presence check, NOT truthiness — see AppError (code:0/'' are valid)
        ...(error.code !== undefined && { 'error.code': error.code }),
        'error.fingerprint': fingerprint,
        'error.reported': reported,
        ...(trackerEventId && { 'error.tracker_event_id': trackerEventId }),
        ...(late && { 'error.headers_sent': true }),
        'http.request.method': req.method,
        ...(route && { 'http.route': route }),
        'url.path': pathOf(req),
        ...(!late && { 'http.response.status_code': statusCode }),
        // Stack only on real errors — noisy & low value on 4xx client mistakes
        ...(logLevel === 'error' && error.stack && { 'error.stack_trace': error.stack }),
        ...(error.extra && { extra: error.extra }),
      },
      `${error.message} | ${req.method} ${pathOf(req)}`,
    );
  }

  // ORIGINAL err on purpose — Express default handler must see what's thrown
  if (late) return next(err);

  // Lets pino-http's completion _msg carry real message instead of its
  // placeholder; does NOT duplicate stack (err serializer stays suppressed)
  if (logLevel === 'error') res.err = error;

  res.status(statusCode).json({
    status: statusCode >= 500 ? 'error' : 'fail',

    // Gate on isOperational, NOT statusCode: deliberate safe-to-expose messages
    // are allowed at ANY status; real bugs always get the generic text
    message: isOperational ? error.message : 'An unexpected error occurred on the server.',

    requestId: req.id,

    // presence + isOperational gate: deliberate public codes only (0/'' valid);
    // bug's driver .code (ECONNREFUSED...) never leaks. Logs/GlitchTip get it.
    ...(error.code !== undefined && isOperational && { code: error.code }),

    ...(ENVIRONMENT === 'development' && { details: error.stack }),
  });
  // next(err); // DO NOT CALL NEXT, THIS MUST BE FINAL ENDPOINT
};
