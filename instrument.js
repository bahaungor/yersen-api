// instrument.js — SINGLE preload for ALL instrumentation (error tracker + tracing)
// Loaded via: node --import ./instrument.js server.js

// Ordering is load-bearing: Sentry init before other modules (Sentry docs), pino
// required only AFTER sdk.start() (instrumentation-pino patch).
//
// Combo matrix (both features independently optional):
// tracker off + tracing off → near no-op
// tracker on  + tracing off → Sentry DEFAULT internal OTel (provides isolation;
//                             Http integration KEPT in default form in this mode)
// tracker off + tracing on  → plain NodeSDK; OUR instrumentation-http emits spans
// tracker on  + tracing on  → enableOpenTelemetrySetup:false (Sentry 11 default)
//                             + Sentry.openTelemetryIntegration(); OUR
//                             instrumentation-http emits SERVER spans (Sentry 11
//                             no longer creates them in this mode — verified)

// Manual gate, KEPT although sdk-node 0.301 now honors OTEL_SDK_DISABLED itself:
// (1) our default is OFF when unset (spec default is ON), (2) the same flag drives
// errorTracker's combo (ownOtelSetup), (3) gating BEFORE any OTel require keeps
// the disabled path free of OTel module loading.
const TRACING_ENABLED = (process.env.OTEL_SDK_DISABLED || 'true').trim().toLowerCase() === 'false';

// OTEL_SEMCONV_STABILITY_OPT_IN=http REMOVED: instrumentation-http (0.301 line)
// emits ONLY stable HTTP semconv (url.path, http.request.method,
// network.protocol.version, url.query... = SAME keys as the logs). The legacy
// attrs it once switched off no longer exist (verified: identical span attrs
// with and without it). Deployment env can still set it; it is simply ignored.

// 1) Error tracker FIRST. init() logs nothing (logger must not load yet);
// logInitStatus() at the bottom emits it once the logger is safe.
const errorTracker = require('./src/utils/errorTracker');
errorTracker.init({ ownOtelSetup: TRACING_ENABLED });

if (TRACING_ENABLED) {
  // PIPELINE CONTRACT LIVES HERE, not only in the Dockerfile: traces are the ONLY
  // OTLP signal. Logs go stdout->vlagent->VictoriaLogs; metrics are scraped by
  // vmagent. Without these, NodeSDK's env defaults stand up an OTLP metrics
  // exporter AND the pino->OTel logs bridge (= logs double-shipped) — verified:
  // local runs without the Dockerfile ENVs POSTed /v1/logs at boot and hit
  // PeriodicExportingMetricReader failures. ??= so deployment env still overrides.
  process.env.OTEL_LOGS_EXPORTER ??= 'none';
  process.env.OTEL_METRICS_EXPORTER ??= 'none';
  const os = require('node:os');
  const { NodeSDK } = require('@opentelemetry/sdk-node');
  const { getNodeAutoInstrumentations } = require('@opentelemetry/auto-instrumentations-node');
  const {
    resourceFromAttributes,
    processDetector,
    hostDetector,
    resourceAttributesEnvDetector,
    serviceNameEnvDetector,
  } = require('@opentelemetry/resources');
  const {
    diag,
    DiagLogLevel,
    DiagConsoleLogger,
    context: otelContext,
    ROOT_CONTEXT,
  } = require('@opentelemetry/api');

  // BOOTSTRAP DIAG (opt-in, diagnosis runs ONLY — never set in Dockerfile/deploy):
  // instrumentation enable/patch errors fire at SDK construction — BEFORE the
  // pino diag logger below exists. That blind window can hide a silently-dead
  // instrumentation (observed: http emitted no spans with zero visible errors).
  // OTEL_DIAG_BOOTSTRAP=debug -> console diag from the first OTel touch; the
  // pino diag installed later replaces it.
  if (process.env.OTEL_DIAG_BOOTSTRAP) {
    diag.setLogger(
      new DiagConsoleLogger(),
      DiagLogLevel[process.env.OTEL_DIAG_BOOTSTRAP.toUpperCase()] ?? DiagLogLevel.DEBUG,
    );
  }

  // SAME identity source as logger/errorTracker. Mismatch breaks trace <-> log pivot
  const {
    SVC_NAME,
    SVC_VERSION,
    SVC_NAMESPACE,
    ENVIRONMENT,
    OBS_IGNORED_HTTP_PATHS,
  } = require('./src/utils/config');

  // SPAN-SHAPE CONTRACT: since @sentry/node 11, http server spans come from OUR
  // instrumentation-http in BOTH tracker modes = pure OTel shape (4xx Unset,
  // route-template names, stable semconv). The old Sentry-created shape (4xx =
  // ERROR, raw-path names, legacy attrs) is gone. Collector policies keyed on the
  // http.response.status_code ATTRIBUTE (>= 500) keep working unchanged.
  // Sentry<->OTel bridge: @sentry/node 11 needs none here. Per-request isolation +
  // error<->trace linking = Sentry.openTelemetryIntegration() (errorTracker.init).
  // SentryContextManager no longer exists; SentryPropagator was dropped because in
  // Sentry 11 it only prints "Injecting trace data of a different context..." to
  // stdout (verified) and sentry-trace headers were already off
  // (httpIntegration tracePropagation:false). Propagation = NodeSDK's default W3C pair

  const sdk = new NodeSDK({
    // Trace-side twin of logger INSTANCE_BINDINGS: semconv KEYS, identical VALUES
    resource: resourceFromAttributes({
      'service.name': process.env.OTEL_SERVICE_NAME || SVC_NAME,
      'service.version': SVC_VERSION,
      'service.namespace': SVC_NAMESPACE,
      'deployment.environment.name': ENVIRONMENT,
      // SAME value as logs' `instance` field (key mapping only, never value mapping)
      // K8s: HOSTNAME = pod name = unique per replica; semconv-recommended,
      // and what Grafana/Tempo use to disambiguate processes once replicas > 1.
      'service.instance.id': process.env.HOSTNAME || os.hostname(),
    }),

    // sdk-node 0.301 added serviceInstanceIdDetector (random UUID) + osDetector to
    // the defaults, and detected values OVERRIDE ours: service.instance.id became
    // a UUID != logs' `instance` (verified). Pin the 0.220 default set.
    // (envDetector is deprecated = these last two, same order)
    resourceDetectors: [
      processDetector,
      hostDetector,
      resourceAttributesEnvDetector,
      serviceNameEnvDetector,
    ],

    // No sampler: spec-standard OTEL_TRACES_SAMPLER env pair governs (deployment
    // pins parentbased_always_on; collector tail-samples).
    // No traceExporter: NodeSDK builds it from env (OTEL_TRACES_EXPORTER default
    // otlp, OTEL_EXPORTER_OTLP_ENDPOINT base, BatchSpanProcessor) — the explicit
    // `new OTLPTraceExporter()` only forced JSON and required an UNDECLARED
    // package. Wire format is now the spec default http/protobuf (collector's
    // OTLP receiver accepts both; span content identical, verified). Need JSON?
    // set OTEL_EXPORTER_OTLP_PROTOCOL=http/json.
    instrumentations: [
      getNodeAutoInstrumentations({
        // fs already default-excluded upstream; explicit so intent survives
        '@opentelemetry/instrumentation-fs': { enabled: false },
        // HTTP: OURS in every combo. @sentry/node 11 no longer creates server
        // spans when we own the OTel setup (verified: zero http spans with ours
        // disabled), so the old "Sentry owns http" arrangement is gone.
        '@opentelemetry/instrumentation-http': {
          ignoreIncomingRequestHook: (req) =>
            OBS_IGNORED_HTTP_PATHS.includes((req.url || '').split('?')[0]),
        },
        // Express 5 uses the standalone `router` pkg — express+router instr BOTH
        // patching it produced duplicate span trees + repeated exception events
        // (verified in collector). express instr is the route-aware keeper.
        '@opentelemetry/instrumentation-router': { enabled: false },
        '@opentelemetry/instrumentation-express': {
          // Documented option: drop per-middleware spans (jsonParser/<anonymous>
          // noise). request_handler/router layers keep http.route for Tempo.
          ignoreLayersType: ['middleware'],
          // Crash events (timer/rejection after the handler) take their culprit from
          // Sentry's per-request scope. Sentry 10 renamed it to the route template
          // via its own http span; Sentry 11 has no span here -> raw path
          // (GET /api/v1/example/crash, verified). Name it at route match instead.
          requestHook: (span, { request, route, layerType }) => {
            if (layerType === 'request_handler' && errorTracker.isEnabled()) {
              require('@sentry/node')
                .getIsolationScope()
                .setTransactionName(`${request.method} ${route}`);
            }
          },
        },
      }),
    ],
  });

  sdk.start();

  // Park on global — server.js reads it WITHOUT require = zero hard dependency
  global.__OTEL_SDK__ = sdk;

  // Logger ONLY after sdk.start(): instrumentation-pino must patch pino before
  // the singleton is built, or NO line gets trace_id for the process lifetime.
  const { logger } = require('./src/utils/logger');

  // Pure ALS module (no pino/otel deps) — safe at any load order
  const { requestIdStore } = require('./src/utils/asyncContext');

  // Export failures are SILENT without a diag logger (no default). Routed
  // through pino: ONE structured stream is the invariant (DiagConsoleLogger
  // dumped raw schema-less objects — unfilterable in VictoriaLogs, verified).
  // Installed only HERE (post sdk.start() + logger load) — see logger note.
  // Pre-start diag = small blind window by design, now bridged by the opt-in
  // OTEL_DIAG_BOOTSTRAP console diag above for diagnosis runs. A crash's
  // hard-exit can race the failure callback and drop a late diag line —
  // accepted trade-off (bounded exit > telemetry about telemetry).
  const diagArg = (a) => {
    if (a instanceof Error) return a.stack || a.message;
    if (a !== null && typeof a === 'object') {
      try {
        return JSON.stringify(a);
      } catch {
        return String(a);
      }
    }
    return String(a);
  };

  const diagLine =
    (level) =>
    (msg, ...args) => {
      const isObj = msg !== null && typeof msg === 'object';
      // Full payload preserved in details (stack + sub-errors carry the target
      // host:port); error.type/error.code lifted out so vmalert/dashboards group
      // on fields instead of regexing _msg.
      const detailItems = [...(isObj ? [diagArg(msg)] : []), ...args.map(diagArg)];
      // ⚠ EMIT OUTSIDE BOTH CONTEXTS, do not "simplify" away: the batch-export
      // timer is scheduled inside whichever request ended a span, and ALS + OTel
      // context propagate through setTimeout — without the strip, diag lines
      // carried a random request's requestId/trace_id (verified), violating the
      // "lifecycle events carry no request identity" invariant and reading like
      // the context-propagation bug logger.js warns about. requestIdStore.exit
      // strips the pino mixin's fields; ROOT_CONTEXT strips instrumentation-pino's
      // trace_id injection.
      requestIdStore.exit(() =>
        otelContext.with(ROOT_CONTEXT, () =>
          logger[level](
            {
              'event.name': 'otel.diag',
              'event.category': 'lifecycle',
              ...(isObj && msg.name && { 'error.type': String(msg.name) }),
              ...(isObj && msg.code && { 'error.code': String(msg.code) }),
              ...(detailItems.length && { details: detailItems }),
            },
            `otel: ${isObj ? msg.message || msg.name || 'diagnostic' : String(msg)}`,
          ),
        ),
      );
    };

  // Full DiagLogger interface required by the api; DiagLogLevel.ERROR filters
  // emission to error-only (alert target: event.name:otel.diag + level:ERROR).
  // This setLogger REPLACES the bootstrap console diag (if it was enabled) —
  // the api's "Current logger will be overwritten" notice at boot is expected
  // in diagnosis runs, not an error.
  diag.setLogger(
    {
      error: diagLine('error'),
      warn: diagLine('warn'),
      info: diagLine('info'),
      debug: diagLine('debug'),
      verbose: diagLine('trace'),
    },
    DiagLogLevel.ERROR,
  );
  logger.info(
    {
      'event.name': 'tracing.init',
      'event.category': 'lifecycle',
      'tracing.enabled': true,
    },
    'OTel SDK started',
  );
} else {
  // Symmetric to errortracker.init: resolved state of BOTH optional pillars is
  // logged at boot. No OTel loaded in this branch -> requiring the logger here
  // is safe (instrumentation-pino patching only matters when the SDK starts).
  // Bare `node server.js` (no preload) emits neither line — the shipped CMD
  // always preloads, so missing tracing.init itself signals a non-standard launch.
  const { logger } = require('./src/utils/logger');
  logger.info(
    {
      'event.name': 'tracing.init',
      'event.category': 'lifecycle',
      'tracing.enabled': false,
    },
    'tracing disabled (OTEL_SDK_DISABLED != false)',
  );
}

// Deferred tracker boot line — logger is safe in every combo by this point
errorTracker.logInitStatus();
