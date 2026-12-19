const crypto = require('node:crypto');
const { requestIdStore } = require('../utils/asyncContext');

// Only accept well-formed IDs from upstream (LB/gateway)
const isValidId = (id) => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(id);

// Attach unique ID to every req to preserve upstream IDs from proxies/LBs.
// NO trace parsing here — OTel (if loaded) injects real trace_id into logs
// via @opentelemetry/instrumentation-pino at write time from active context
// request_id ≠ trace_id: request_id is user-facing (response/support),
// trace_id is internal. NO x-forwarded-for parsing here — gateway resolves
// client IP, app just reads req.ip
exports.requestId = (req, res, next) => {
  const upstream = req.headers['x-request-id'];
  req.id = isValidId(upstream) ? upstream : crypto.randomUUID();
  res.setHeader('X-Request-Id', req.id);

  // Links MULTIPLE reqs in one logical op via correlation_id (e.g retries)
  // Falls back to request_id for single-request flows
  // Append to response header to assist client-side for debugging
  const upstreamCorrelation = req.headers['x-correlation-id'];
  const correlationId = isValidId(upstreamCorrelation) ? upstreamCorrelation : req.id;

  // Echo back for multi-request debugging
  res.setHeader('X-Correlation-Id', correlationId);

  // ⚠ Injected by Gateway after verifying client auth (e.g JWT)
  // GW must strips untrusted client headers & overwrites w/ verified data
  // STRICTLY FOR LOGGING/OBSERVABILITY — never use for authorization logic
  const upstreamSession = req.headers['x-session-id'];
  const sessionId = isValidId(upstreamSession) ? upstreamSession : undefined;
  const upstreamTenant = req.headers['x-tenant-id'];
  const tenantId = isValidId(upstreamTenant) ? upstreamTenant : undefined;

  // Trustworthy ONLY because app.js sets app.set('trust proxy', hops)
  const clientAddress = req.ip || undefined;

  // Wrap execution context so anything downstream can read req.id/context
  requestIdStore.run(
    {
      requestId: req.id,
      correlation_id: correlationId,
      // Spread-if-present: no undefined fields = no noise in VictoriaLogs
      ...(sessionId && { session_id: sessionId }),
      ...(tenantId && { tenant_id: tenantId }),
      ...(clientAddress && { 'client.address': clientAddress }),
    },
    () => next(),
  );
};
