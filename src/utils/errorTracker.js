// Sentry is lazy-loaded inside init() — heavy module, tracker is OPTIONAL.
let Sentry = null;
let enabled = false;
let initialized = false; // instrument.js inits; server.js call = fallback
let initStatus = null; // deferred boot log (see logInitStatus)
const { SVC_VERSION, ENVIRONMENT, OBS_IGNORED_HTTP_PATHS } = require('./config');
const { deepScrub } = require('./scrub');

// ⚠NO top-level logger require. This module loads from instrument.js BEFORE
// sdk.start(); requiring pino pre-patch kills trace_id injection process-wide
// Read ACTIVE trace/span id iff that trace really exists in a backend.
// Two accept conditions, both LOAD-BEARING:
//  - isRecording(): live recorded span -> will be exported.
//  - W3C SAMPLED flag: covers spans that already ENDED (isRecording:false
//    after end) but WERE exported — crash path: response finished, spans
//    ended, THEN timer/rejection fires. Without it, crash events lost
//    trace tags while FATAL log line carried trace_flags:"01" (verified).
// False-pivot this gate exists for (Sentry's tracker-only propagation span
// with random traceId) is UNSAMPLED (tracesSampleRate:0 -> flags 00) — still
// rejected. Also stays correct under ratio sampling (unsampled = flags 00).
const activeTraceContext = () => {
  try {
    const otel = require('@opentelemetry/api');
    const span = otel.trace.getActiveSpan();
    if (!span) return null;
    const ctx = span.spanContext();
    if (!ctx || !ctx.traceId || /^0+$/.test(ctx.traceId)) return null;
    const sampled = (ctx.traceFlags & otel.TraceFlags.SAMPLED) === otel.TraceFlags.SAMPLED;
    if (!span.isRecording() && !sampled) return null;
    return { traceId: ctx.traceId, spanId: ctx.spanId };
  } catch {
    return null; // tracing off / api absent -> no-op, never throws
  }
};

// Header scrub (old SENSITIVE_HEADERS list in beforeSend) REMOVED:
// @sentry/node 11 ALWAYS replaces sensitive request-header values with
// [Filtered] whenever headers are collected at all — built-in denylist
// matches auth (authorization, proxy-authorization), cookie, set-cookie, key
// (x-api-key), token, session and dataCollection.httpHeaders:false below
// doesn't collect them in first place. Re-check on major @sentry/node bumps.

// ownOtelSetup=true → instrument.js runs our NodeSDK; Sentry skips its own
//   OTel setup & links to ours via openTelemetryIntegration (below). Server
//   spans come from instrument.js's instrumentation-http.
// ownOtelSetup=false -> tracing OFF; Sentry's DEFAULT internal setup provides
//   per-request isolation (unconditional skip previously removed it → ambient
//   request bleed in tracker-only mode).
exports.init = ({ ownOtelSetup = false } = {}) => {
  if (initialized) return;
  initialized = true;
  if (!process.env.GLITCHTIP_DSN) {
    initStatus = {
      level: 'warn',
      fields: { 'tracker.enabled': false },
      msg: 'GLITCHTIP_DSN is missing - error tracking disabled',
    };
    enabled = false;
    return;
  }

  // Integrations we don't want:
  // OnUncaught/OnUnhandled: we own process lifecycle (server.js crashShutdown
  // captures + flushes) — Sentry's handlers would double-report + race exit
  // Express/RequestData: OFF — all request context passes explicitly as tags.
  // Console: duplicate Pino lines as events. Modules: noise blob per event
  // Modules/LocalVariables: noise in every event
  const REMOVE = new Set([
    'OnUncaughtException',
    'OnUnhandledRejection',
    'Express',
    'RequestData',
    'LocalVariablesAsync',
    'LocalVariables',
    'Console',
    'Modules',
    // @sentry/node 11's Dedupe drops an error identical to the previous one
    // verified: 2nd identical 500 never sent, logged event id pointed nowhere
    'Dedupe',
    // @sentry/node 11.28 defaults; inactive without those libs, removed to keep the list stable
    'McpServer',
    'ORPC',
  ]);

  // 'Http' when we run our own OTel (ownOtelSetup): the DEFAULT instance is
  // filtered and a configured one re-added below (breadcrumbs, request
  // isolation, probe filtering). It creates NO spans here — instrument.js's
  // instrumentation-http owns all http spans (verified on 11.28: identical
  // spans with and without Sentry). Do NOT add SentrySampler.
  if (ownOtelSetup) REMOVE.add('Http'); // filters the DEFAULT instance only

  try {
    // Assign OUTER binding — a `const` here would shadow it (null at capture)
    Sentry = require('@sentry/node'); // GlitchTip Sentry-protocol compatible

    Sentry.init({
      dsn: process.env.GLITCHTIP_DSN,
      environment: ENVIRONMENT,
      // SAME version as logger/traces (config.js) or release pivots lie
      release: SVC_VERSION,
      // Tracing OFF: Sentry's own OTel setup provides isolation.
      enableOpenTelemetrySetup: !ownOtelSetup, // per-combo, not constant

      // @sentry/node11 rewrites supported modules (router/express) at load
      // time for its channel-based integrations. We use none of them (Express
      // is removed) and rewrite added __apm$ frames + shifted line numbers so
      // GlitchTip showed WRONG source lines for router frames (verified). Off
      enableRuntimeChannelInjection: false,

      // Tracing OFF only: Sentry's internal setup, no Sentry transactions.
      // Tracing ON: must stay UNSET on @sentry/node11, with it events carried
      // random Sentry trace id in contexts.trace - not real ones (verified)
      ...(!ownOtelSetup && { tracesSampleRate: 0 }),

      // Sentry's uploads to GlitchTip must not appear as spans inside request
      // traces. Sentry 10 hid them itself; Sentry 11 doesn't (verified: extra
      // POST + tcp.connect spans) → run every send w/ OTel tracing suppressed
      transport: (options) => {
        const transport = Sentry.makeNodeTransport(options);
        const { context } = require('@opentelemetry/api');
        const { suppressTracing } = require('@opentelemetry/core');
        return {
          ...transport,
          send: (envelope) =>
            context.with(suppressTracing(context.active()), () => transport.send(envelope)),
        };
      },

      // PII denial: every category listed so none silently defaults to on.
      // Re-check on @sentry/node bumps (new keys default to true).
      dataCollection: {
        userInfo: false,
        cookies: false,
        httpHeaders: false,
        httpBodies: [],
        urlQueryParams: false, // was `queryParams` (wrong name, silently ignored)
        graphQL: { document: false, variables: false },
        genAI: { inputs: false, outputs: false },
        mcp: { inputs: false, outputs: false },
        databaseQueryData: false,
        queues: false,
        stackFrameVariables: false,
        frameContextLines: 5, // source lines around errors (your code, not user data)
      },

      // Function Form, Not Array: filters FINAL resolved defaults, including
      // late-added ones (array form silently failed on 10.63 — verified).
      integrations: (defaults) => {
        const kept = defaults.filter((i) => !REMOVE.has(i.name));
        if (ownOtelSetup) {
          kept.push(
            Sentry.httpIntegration({
              // No spans from Sentry here (instrument.js owns http spans).
              // W3C propagators (instrument.js) own inject/extract; Sentry
              // stands down from sentry-trace headers (docs option) — kills
              // random-traceId continueTrace behavior at the root.
              tracePropagation: false,

              // Probe suppression — twin of instrument.js's
              // ignoreIncomingRequestHook and logger's autoLogging.ignore.
              ignoreIncomingRequests: (urlPath) =>
                OBS_IGNORED_HTTP_PATHS.includes((urlPath || '').split('?')[0]),
            }),
          );
          // @sentry/node 11: replaces the old SentryContextManager bridge —
          // per-request scope isolation + errors linked to active OTel trace.
          // LAST, after httpIntegration (verified: placed before it, events
          // got a random Sentry trace id instead of the real one)
          kept.push(Sentry.openTelemetryIntegration());
        }
        return kept;
      },

      // Drop breadcrumbs for our OWN OTLP exporter traffic ('/v1/' covers
      // traces/logs/metrics). LIVE: httpIntegration registered (breadcrumbs
      // default on), so outbound http-module breadcrumbs exist & need this filter.
      beforeBreadcrumb(breadcrumb) {
        const url = breadcrumb?.data?.url;
        if (breadcrumb.category === 'http' && typeof url === 'string' && url.includes('/v1/')) {
          return null;
        }
        return breadcrumb;
      },

      // Second defense line after Pino redaction: deepScrub covers OUR data
      // (nested extras, tags, contexts). Headers: Sentry's own denylist (top)
      // ⚠ If includeLocalVariables is ever enabled, extend scrub to
      // exception frames' vars — deepScrub does not reach them.
      beforeSend(event) {
        deepScrub(event.extra);
        deepScrub(event.tags);
        deepScrub(event.contexts);
        return event;
      },
    });

    enabled = true;
    initStatus = {
      level: 'info',
      fields: { 'tracker.enabled': true },
      msg: 'error tracker initialized',
    };
  } catch (err) {
    // OPTIONAL Tracker — broken install/init degrades to disabled + loud log,
    // never takes the service down. Converges to same state as missing DSN.
    Sentry = null;
    enabled = false;
    initStatus = {
      level: 'error',
      fields: {
        'tracker.enabled': false,
        'error.type': err?.name || 'Error',
        'error.message': err?.message,
      },
      msg: 'error tracker failed to initialize - continuing without it',
    };
  }
};

// Emits stored boot status ONCE. Called by instrument.js AFTER sdk.start();
// server.js calls it too as a fallback for bare `node server.js`. Idempotent.
exports.logInitStatus = () => {
  if (!initStatus) return;
  const { logger } = require('./logger'); // lazy — see header
  const { level, fields, msg } = initStatus;
  initStatus = null;
  logger[level](
    { 'event.name': 'errortracker.init', 'event.category': 'lifecycle', ...fields },
    msg,
  );
};

// error.reported must not claim true while the tracker is disabled
exports.isEnabled = () => enabled;

// Returns the Sentry event id (string) on success, undefined otherwise —
// errorHandler logs it as error.tracker_event_id (direct log -> event pivot).
exports.captureException = (err, context = {}) => {
  if (!enabled) return undefined;

  // extra destructured + merged FLAT (avoids extra.extra.*);
  // clientAddress  rides as an indexed TAG, not buried in extra blob.
  const { requestId, method, route, fingerprint, clientAddress, extra, mechanism, ...restContext } =
    context;

  // Same trace/span the error.captured log line carries — accepted iff that
  // trace is recorded OR sampled (see activeTraceContext)
  const traceCtx = activeTraceContext();

  try {
    // EventHint form: hint.data.mechanism is the SDK's channel into
    // eventFromUnknownInput (Sentry's own express handler marks middleware/
    // handled:false the same way).
    return Sentry.captureException(err, {
      ...(mechanism && { data: { mechanism } }),
      // FUNCTION form of captureContext (the plain ScopeContext object has no
      // transaction field) — setTransactionName is scope API that lands on
      // event.transaction/culprit.
      // ⚠ This function runs during ASYNC event preparation, AFTER event id
      // was returned: throw here drops event SILENTLY while error.reported
      // already said true. setTags/setExtras/setFingerprint are bedrock APIs;
      // setTransactionName is the only plausible removal candidate across SDK
      // majors — hence the typeof guard. Degrades to the old (inconsistent
      // culprit) behavior instead of lost events. Re-check on major bumps.
      captureContext: (scope) => {
        // Low-cardinality transaction = route TEMPLATE, never the raw path.
        // Fixes verified split: middleware captures showed raw-path culprit
        // (GET /api/example/boom) while crash captures showed the template
        // (GET /api/example/:id). 'unmatched' fallback keeps 404-scanner
        // cardinality bounded. Crash path passes no method/route -> scope's
        // own (already-parameterized) name stands.
        if (method && route && typeof scope.setTransactionName === 'function') {
          scope.setTransactionName(`${method} ${route}`);
        }
        // PURE custom fingerprint. '{{ default }}' previously rode along as
        // EXTRA grouping component → any stack change (tracing-toggle wrapper
        // frames, line shifts across deploys) split issues DESPITE identical
        // custom hash (verified: issues 7302552 vs 7302645, same fingerprint
        // 54427888e8d2). Grouping now keys ONLY on toggle-invariant log-side
        // hash = true 1:1 GlitchTip issue <-> error.fingerprint query
        if (fingerprint) scope.setFingerprint([fingerprint]);
        scope.setTags({
          ...(requestId && { requestId }),
          ...(method && { method }),
          ...(route && { route }),
          ...(clientAddress && { 'client.address': clientAddress }),
          ...(traceCtx && { trace_id: traceCtx.traceId, span_id: traceCtx.spanId }),
        });
        scope.setExtras({ ...restContext, ...(extra || {}) });
        return scope;
      },
    });
  } catch {
    // Tracker must NEVER take down the error path (capture runs BEFORE the
    // error.captured log line now); failed capture -> error.reported:false
    return undefined;
  }
};

exports.flush = () => {
  if (!enabled) return Promise.resolve();
  return Sentry.flush(2000); // 2s cap, safely UNDER the 5s hard-exit ceiling
};
