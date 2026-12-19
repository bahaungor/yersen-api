// Fallback init for bare `node server.js` (no preload): idempotent — when
// instrument.js already ran, both calls are no-ops.
const errorTracker = require('./src/utils/errorTracker');
errorTracker.init();
errorTracker.logInitStatus();
const { trace, SpanStatusCode } = require('@opentelemetry/api');

// IMPORT EXPRESS APP
const app = require('./src/app');

// IMPORT USEFUL UTILS/MIDDLEWARES
const { logger, flushLogger } = require('./src/utils/logger');
const { errorFingerprint } = require('./src/utils/fingerprint');
const { toError } = require('./src/utils/toError');
const { ENVIRONMENT, SVC_VERSION } = require('./src/utils/config');
const { setReady } = require('./src/utils/readiness');
const { requestIdStore } = require('./src/utils/asyncContext');
const { shutdownTasks } = require('./src/utils/shutdown');
const { startupTasks } = require('./src/utils/startup');

// Bound a promise: OTLP flush against an unreachable collector hangs past the
// hard-exit ceiling (exporter's own timeout > ours) -> process.exit fires and
// shutdown_complete is never written (observed). Race resolves; never rejects.
const withTimeout = (promise, ms) =>
  Promise.race([promise, new Promise((resolve) => setTimeout(resolve, ms).unref())]);

// instrument.js parks the SDK on global — read WITHOUT require = no hard dep
const otelShutdown = () =>
  global.__OTEL_SDK__ && typeof global.__OTEL_SDK__.shutdown === 'function'
    ? global.__OTEL_SDK__.shutdown()
    : Promise.resolve();

if (SVC_VERSION === '0.0.0') {
  logger.warn(
    { 'event.name': 'config.warning', 'event.category': 'lifecycle' },
    'SVC_VERSION resolved to fallback 0.0.0 - set SERVICE_VERSION, GIT_SHA or package.json version',
  );
}

const port = process.env.PORT || 3000;

const server = app.listen(port, (err) => {
  if (err) throw err;
  logger.info(
    {
      'event.name': 'process.startup',
      'event.category': 'lifecycle',
      'process.uptime_ms': Math.round(process.uptime() * 1000),
    },
    `Server running http://localhost:${port}/`,
  );
  Promise.all(startupTasks.map((fn) => Promise.resolve().then(fn))).then(() => {
    if (!shuttingDown) setReady(true);
  });
});

// --- PRODUCTION HTTP SERVER TIMEOUTS ---
// keepAliveTimeout MUST exceed upstream idle timeout; headersTimeout MUST exceed
// keepAliveTimeout. Node defaults (5s/~6s) sit below every cloud LB = sporadic 502s.
server.headersTimeout = parseInt(process.env.HEADERS_TIMEOUT_MS || '66000', 10);
server.keepAliveTimeout = parseInt(process.env.KEEPALIVE_TIMEOUT_MS || '65000', 10);
server.requestTimeout = parseInt(process.env.REQUEST_TIMEOUT_MS || '30000', 10);

// PROCESS LIFECYCLE
const SHUTDOWN_TIMEOUT_MS = parseInt(process.env.SHUTDOWN_TIMEOUT_MS || '5000', 10);
const DRAIN_DELAY_MS = parseInt(
  process.env.DRAIN_DELAY_MS || (ENVIRONMENT === 'production' ? '3000' : '0'),
  10,
);
const FLUSH_RESERVE_MS = Math.min(2000, Math.max(0, SHUTDOWN_TIMEOUT_MS - 1000));

// Single-owner guard for the EXIT SEQUENCE; visibility is unconditional.
let shuttingDown = false;

// Crash raises exit code even mid-graceful-drain (crash-loops report correctly)
let exitCode = 0;

const crashShutdown = async (type, reason) => {
  const alreadyShuttingDown = shuttingDown;
  shuttingDown = true;
  exitCode = 1;
  const error = toError(reason); // safe normalizer, synthesizes stack for fingerprint
  const fingerprint = errorFingerprint(error);

  // Crash may originate INSIDE a request's async context (timer/rejection
  // scheduled by a handler — ALS survives into process-level handlers; the
  // FATAL line's requestId via the pino mixin proves it). Read the SAME store
  // so GlitchTip tags agree with the log line; absent for non-request crashes
  // (boot, cron) via spread-if-present.
  const store = requestIdStore.getStore();

  // Capture BEFORE the fatal line — same order & invariant as errorHandler:
  // error.reported means "actually handed to the SDK", never "tracker enabled".
  // Safe to run first: captureException is never-throw (internal try/catch)
  // and only BUFFERS (network happens in flush below) — it cannot cost the
  // log line. Payoff: FATAL carries error.tracker_event_id, and the crash
  // event gets trace/requestId parity with logs.
  const trackerEventId = errorTracker.captureException(error, {
    type,
    fingerprint,
    // handled:false + crash.type enum -> GlitchTip separates process-fatal
    // crashes from middleware-caught 500s
    mechanism: { type, handled: false },
    ...(store?.requestId && { requestId: store.requestId }),
    ...(store?.['client.address'] && { clientAddress: store['client.address'] }),
  });

  // Log + report UNCONDITIONAL — a crash mid-drain must not be invisible.
  logger.fatal(
    {
      'event.name': 'process.crash',
      'event.category': 'error',
      'event.outcome': 'failure',
      'error.type': error.name || 'Error',
      'error.message': error.message,
      'error.fingerprint': fingerprint,
      // truthful: handed to SDK, not merely enabled
      'error.reported': Boolean(trackerEventId),
      ...(trackerEventId && { 'error.tracker_event_id': trackerEventId }),
      'crash.type': type, // stable enum: uncaught_exception | unhandled_rejection
      ...(error.stack && { 'error.stack_trace': error.stack }),
    },
    `CRITICAL: ${type}: ${error.message}`,
  );

  // Crash span. The request's spans have usually ENDED by now (crash fires
  // later, in a timer / rejection), so nothing in the trace says "error" and
  // the collector's tail_sampling keep-errors policy drops it at the 10%
  // baseline (verified in cluster: 2 of 3 crash traces lost). One ERROR span
  // in the SAME trace (active context = the request's — same one the FATAL
  // line and GlitchTip read) makes keep-errors retain the whole trace, so the
  // trace_id on the log/GlitchTip event always resolves. Tracing off -> API
  // no-op tracer, costs nothing. Before the early return: every crash counts.
  // Shape = OTel semconv "Recording errors": status ERROR + error.type +
  // description = exception message. NO recordException: span events are
  // deprecated (OTEP 4430) and the stack already lives in the FATAL log +
  // GlitchTip, both linked by this trace_id.
  // ponytail: crash > decision_wait (10s) after its request keeps only this
  // span; raise decision_wait in the collector if that ever matters.
  const crashSpan = trace.getTracer('crash-handler').startSpan('process.crash', {
    attributes: { 'crash.type': type, 'error.type': error.name || 'Error' },
  });
  crashSpan.setStatus({ code: SpanStatusCode.ERROR, message: error.message });
  crashSpan.end();

  // Second caller: visible above, must not race the first owner's exit sequence
  if (alreadyShuttingDown) return;
  const hardExit = setTimeout(() => process.exit(exitCode), SHUTDOWN_TIMEOUT_MS);
  hardExit.unref();
  setReady(false);

  // Forcibly kill persistent keep-alive connections on crash
  server.closeAllConnections();

  await Promise.allSettled([
    errorTracker.flush(), // self-capped at 2s
    flushLogger(),
    withTimeout(otelShutdown(), FLUSH_RESERVE_MS), // bounded — see withTimeout
    ...shutdownTasks.map((fn) => Promise.resolve().then(fn)),
    new Promise((resolve) => server.close(resolve)),
  ]);

  clearTimeout(hardExit);
  process.exit(exitCode);
};

const gracefulShutdown = async (signal) => {
  if (shuttingDown) return;
  shuttingDown = true;
  const startedAt = Date.now();
  logger.info(
    { 'event.name': 'process.shutdown_start', 'event.category': 'lifecycle', signal },
    `${signal} received: draining connections`,
  );
  const hardExit = setTimeout(() => process.exit(exitCode), SHUTDOWN_TIMEOUT_MS + DRAIN_DELAY_MS);
  hardExit.unref();
  setReady(false);

  if (DRAIN_DELAY_MS > 0) {
    await new Promise((r) => setTimeout(r, DRAIN_DELAY_MS));
  }

  const closed = new Promise((resolve) => server.close(resolve));

  server.closeIdleConnections();

  const forceClose = setTimeout(() => {
    server.closeAllConnections();
  }, SHUTDOWN_TIMEOUT_MS - FLUSH_RESERVE_MS);

  forceClose.unref();
  await closed;
  clearTimeout(forceClose);

  await Promise.allSettled([
    errorTracker.flush(),
    withTimeout(otelShutdown(), FLUSH_RESERVE_MS), // bounded: unreachable collector
    // previously hung here past hardExit -> shutdown_complete was never emitted
    ...shutdownTasks.map((fn) => Promise.resolve().then(fn)),
  ]);

  logger.info(
    {
      'event.name': 'process.shutdown_complete',
      'event.category': 'lifecycle',
      signal,
      duration_ms: Date.now() - startedAt,
    },
    'shutdown complete',
  );
  await flushLogger();
  clearTimeout(hardExit);
  process.exit(exitCode);
};

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('uncaughtException', (err) => crashShutdown('uncaught_exception', err));
process.on('unhandledRejection', (reason) => crashShutdown('unhandled_rejection', reason));
