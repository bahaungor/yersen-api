const pinoHttp = require('pino-http');
const { logger } = require('../utils/logger');
const { outcomeOf, pathOf, queryOf, routeOf, sizeOf } = require('../utils/httpFields');
const { OBS_IGNORED_HTTP_PATHS } = require('../utils/config');

// Resp-dependent fields — computed at completion (in customProps they'd
// evaluate at req start too = duplicate keys w/ wrong-then-right values)
const completionFields = (req, res) => {
  const bodySize = sizeOf(res.getHeader('content-length'));
  const route = routeOf(req);
  return {
    ...(route && { 'http.route': route }), // FULL template (absent on 404)
    // 499 = client left before headers sent; same rule as express-prom-bundle
    'http.response.status_code': res.headersSent ? res.statusCode : 499,
    ...(bodySize !== undefined && { 'http.response.body.size': bodySize }),
    'event.outcome': outcomeOf(res.statusCode),
  };
};

// HTTP req/resp logging middleware. Reuses req.id for consistency
const httpLogger = pinoHttp({
  logger,
  genReqId: (req) => req.id,
  customAttributeKeys: { responseTime: 'duration_ms' }, // pino-http emit ms

  // Suppress pino-http's nested req/res/err objects:
  // - req/res replaced by FLAT http.* fields (avoids req.* double-prefix)
  // - err suppressed = errorHandler is SOLE owner of error.*/stack (no dup)
  serializers: {
    req: () => undefined,
    res: () => undefined,
    err: () => undefined,
  },

  // REQUEST-INVARIANT fields only (evaluated at req start — anything
  // response-related would be duplicated & outdateed values).
  // url.query logged with sensitive values hidden (via queryOf), never raw
  customProps: (req) => {
    const reqSize = sizeOf(req.headers?.['content-length']);
    const query = queryOf(req);

    // semconv: server.address is host w/o port; server.port has own field
    // Host header omits the port whenever it's scheme's default (typical
    // behind reverse proxy/ingress in prod) - fall back to actual listening
    // socket port so this field doesn't silently disappear outside of
    // curl-with-explicit-port dev testing. Matches OTel semconv guidance:
    // prefer the Host header, fall back to the local socket when absent.
    const [host, hostPort] = (req.headers?.host || '').split(':');
    const port = hostPort ? Number(hostPort) : req.socket?.localPort;
    return {
      'http.request.method': req.method,
      'url.path': pathOf(req),
      ...(query !== undefined && { 'url.query': query }),
      // req.protocol respect trust proxy (X-Forwarded-Proto) — cheap,useful
      // the day TLS termination varies
      ...(req.protocol && { 'url.scheme': req.protocol }),
      ...(reqSize !== undefined && { 'http.request.body.size': reqSize }),
      ...(host && { 'server.address': host }),
      ...(port && { 'server.port': port }),
      'network.protocol.version': req.httpVersion,
      'user_agent.original': req.headers?.['user-agent'],
      'event.name': 'http.request.completed',
      'event.category': 'http',
    };
  },

  // Resp-dependent fields attach at completion via success/error objects
  customSuccessObject: (req, res, val) => ({ ...val, ...completionFields(req, res) }),
  customErrorObject: (req, res, err, val) => ({ ...val, ...completionFields(req, res) }),

  // Filter out k8s liveness/readiness probes and metrics scrapes.
  // They hit every few secs, produce no signal & inflate log storage.
  // NOTE: pino-http's `ignore` is called with (req) ONLY — NOT (req, res).
  // See pino-http 11.0.0: loggingMiddleware calls `autoLoggingIgnore(req)`
  // with single arg — see node_modules/pino-http/logger.js. DON'T reference
  // res here: res is undefined and res.statusCode throws TypeError, which
  // K8s treats as failed liveness check (dead) & keep restarting the app.
  // Readiness flip itself is visible via process.shutdown_start /
  // process.shutdown_complete lifecycle lines — probes stay unlogged even
  // while /readyz returns 503 during drain (deliberate; no per-probe noise)
  autoLogging: {
    ignore: (req) => OBS_IGNORED_HTTP_PATHS.includes((req.url || '').split('?')[0]),
  },

  // NOT originalUrl: query strings must never reach _msg (see pathOf)
  customSuccessMessage: (req, res) =>
    `${req.method} ${pathOf(req)} ${res.headersSent ? res.statusCode : 499}`,
  customErrorMessage: (req, res, err) =>
    `${req.method} ${pathOf(req)} ${res.statusCode} - ${err.message}`,

  // Completion line ALWAYS fires one gapless log stream w/ outcome+duration
  // Dedup target is STACK (err suppressed above), not access log itself.
  // 404s are logged as info, otherwise bots scan random URLs WARN
  // errorHandler already suppresses their error.captured line for same this
  // event.outcome/status_code remain the alerting signal, not the level.
  customLogLevel: (req, res, err) => {
    if (err || res.statusCode >= 500) return 'error';
    if (res.statusCode === 404) return 'info';
    if (res.statusCode >= 400) return 'warn';
    return 'info';
  },
});

module.exports = { httpLogger };
