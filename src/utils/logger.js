const os = require('node:os');
const pino = require('pino');
const { requestIdStore } = require('./asyncContext');
const { SVC_NAME, SVC_VERSION, SVC_NAMESPACE, ENVIRONMENT } = require('./config');
const LOG_LEVEL = (process.env.LOG_LEVEL || 'info').toLowerCase();

// ASYNC destination: logs append to 4KB buffer, background write = event
// loop never blocks on stdout. Trade-off (buffered logs lost on crash) is
// covered by flushLogger() in shutdown paths + flushSync on 'exit' below
const isDev = ENVIRONMENT !== 'production';
const destination = pino.destination({
  dest: 1, // 1 = stdout
  sync: isDev, // sync in DEV, async in PROD
  ...(isDev ? {} : { minLength: 4096 }), // Buffer threshold (if async)
});

// Pino level label → OTel severity number (Pino's own numbers are 30/50/etc)
const OTEL_SEVERITY = { trace: 1, debug: 5, info: 9, warn: 13, error: 17, fatal: 21 };

// Constant per-instance fields = your VictoriaLogs _stream_fields candidates
// (service, environment, instance, service.version, region).
// NEVER put high-cardinality fields (requestId/trace_id/user_id) in streams.
// Keys are deliberate ECS/OTel mix ('instance' not 'service.instance.id',
// 'environment' not 'deployment.environment.name') — short as stream fields.
// Trace resource uses semconv keys with IDENTICAL VALUES; joins need a key
// mapping but never value mapping. FYI here so nobody "fixes" half of it.
const INSTANCE_BINDINGS = {
  service: SVC_NAME,
  environment: ENVIRONMENT,
  instance: process.env.HOSTNAME || os.hostname(),
  'service.version': SVC_VERSION,
  'service.namespace': SVC_NAMESPACE,
  region: process.env.CLOUD_REGION || 'local',
  'cloud.provider': process.env.CLOUD_PROVIDER || 'local',
  'os.type': process.platform,
  'process.pid': process.pid,
  'process.runtime.name': 'nodejs',
  'process.runtime.version': process.versions.node,

  // 1.6.1: http.request.completed now reports 499 (field AND _msg) when the
  // client disconnects before response headers are sent. Was Node's default
  // 200 for a response that was never delivered, while metrics already said
  // 499 (verified). Same rule as express-prom-bundle (headersSent ?
  // statusCode : 499), so logs and metrics agree per request. Level stays
  // INFO; event.outcome unchanged (non-5xx = success). A crash AFTER the
  // client left still emits error.captured with the 500 it tried to send —
  // both lines are correct, not a disagreement. No new fields.
  // 1.6.0: url.query added to http.request.completed w/ value-level redaction
  // (key=REDACTED form). Semconv: conditionally required when present; with
  // tracing OFF query previously existed NOWHERE (verified: ?type=... was
  // unrecoverable). _msg stays query-free by design (pathOf).
  // 1.5.0: event.outcome follows ECS server-side semantics — 'success' for
  // ALL non-5xx (4xx was 'unknown'; ECS reserves unknown for INDETERMINABLE
  // outcomes & Elastic APM server agents mark 4xx success — success-rate/SLO
  // queries were undercounting). failure===5xx alert target UNCHANGED.
  // error.captured gains error.tracker_event_id (GlitchTip event id) whenever
  // error.reported:true — log line -> exact GlitchTip event pivot.
  // New lifecycle event otel.diag: OTel diagnostics (export failures) flow
  // structured through pino now, never raw console dumps (see instrument.js).
  // 1.4.0: server.port falls back to local socket port when Host header omits
  // it (was silently ABSENT behind any prod proxy on a default port - dev
  // curl testing always includes the port so this never showed up locally).
  // process.startup / process.shutdown_start / process.shutdown_complete
  // / errortracker.init / tracing.init now carry event.name+event.category
  // (were message-only before) — filter/alert on event.category:lifecycle.
  // 1.3.1: crash.type values are now stable snake_case enums
  // (uncaught_exception | unhandled_rejection) — was human prose with spaces.
  // 1.3.0: http.route is FULL mounted template (/api/example/:id) via routeOf
  // snapshot — dashboards/alerts filtering http.route must use full paths
  schema_version: '1.6.1',
  'log.source': 'pino',
};

// Create a Pino logger without pino-pretty (pino-pretty is not async)
const logger = pino(
  {
    level: LOG_LEVEL,
    base: INSTANCE_BINDINGS, // Also removes annoying default pid & hostname
    timestamp: () => `,"_time":"${new Date().toISOString()}"`, // VictoriaLogs
    messageKey: '_msg', // VictoriaLogs Requirement
    formatters: {
      // Uppercase label for humans + OTel-standard numeric severity for filter
      level: (label) => ({
        level: label.toUpperCase(),
        severity_number: OTEL_SEVERITY[label] ?? 9,
      }),
    },

    // @opentelemetry/instrumentation-pino injects trace_id/span_id/trace_flags
    // at write time from ACTIVE OTel context when tracing is enabled, absent
    // when disabled. DON'T hand-roll trace capture here. INVARIANT (do not
    // "explain away"): with correct context propagation, ALL log lines of one
    // request — app logs, error.captured, AND pino-http completion line — share
    // ONE trace_id (instrumentation-http binds response emitter to server span,
    // so finish handler runs inside it). If completion line ever shows
    // different trace_id than handler logs, that is context-propagation BUG
    // (see instrument.js Sentry<->OTel bridge), not expected behavior.
    mixin() {
      const store = requestIdStore.getStore();
      if (!store) return {};
      return {
        requestId: store.requestId, // camelCase → same as resp header/body/tags
        ...(store.correlation_id && { correlation_id: store.correlation_id }),
        ...(store.session_id && { session_id: store.session_id }),
        ...(store.tenant_id && { tenant_id: store.tenant_id }),
        ...(store['client.address'] && { 'client.address': store['client.address'] }),
      };
    },

    // Prevent credentials/tokens from reaching VictoriaLogs plaintext.
    // NOT: req.headers.* paths below are currently DEAD — `req` serializer is
    // suppressed (req: () => undefined) so req.* never enters log object. Kept
    // as guardrail if someone later logs `req`. DON'T assume header redaction
    // is active today; no headers are emitted. password/token/apiKey/secret
    // wildcard paths ARE live (they match any logged object) but only up to
    // depth listed — arbitrarily nested secrets go through utils/scrub.js,
    // applied explicitly wherever free-form data (error.extra) reaches log call
    redact: {
      paths: [
        'req.headers.authorization',
        'req.headers.cookie',
        'req.headers["set-cookie"]',
        'req.headers["x-api-key"]',
        'req.headers["proxy-authorization"]',
        'password',
        '*.password',
        '*.*.password',
        'token',
        '*.token',
        '*.*.token',
        'apiKey',
        '*.apiKey',
        '*.*.apiKey',
        'secret',
        '*.secret',
        '*.*.secret',
      ],
      censor: '[REDACTED]',
    },
  },
  destination,
); // Async destination passed as 2nd arg

// Buffer only auto-flushes at 4KB — periodic flush so low-traffic logs
// don't sit buffered for minutes. unref = won't block exit
setInterval(() => logger.flush(), 10000).unref();

// Last resort: sync-drain buffer on ANY exit path the async flushes missed
process.on('exit', () => {
  try {
    destination.flushSync();
  } catch {
    /* stream may be closed */
  }
});

// Flush Pino write stream to avoid losing final logs before server shutdown
function flushLogger() {
  return new Promise((resolve) => {
    logger.flush(() => resolve());
  });
}

module.exports = { logger, flushLogger };
