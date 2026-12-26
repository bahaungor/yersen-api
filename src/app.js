// CREATE EXPRESS APP
const express = require('express');
const app = express(); // nosemgrep

// Extract real client IP by ignoring rightmost N HTTP proxy hops
// 0 = Internal, called directly by another service
// 1 = Istio GW. 2 = Cloudflare Proxy + Istio GW. ztunnel is not hop
// NEVER use `true` → Trusts leftmost XFF = client-controlled
app.set('trust proxy', parseInt(process.env.TRUSTED_PROXY_HOPS || '2', 10));

// IMPORT USEFUL UTILS/MIDDLEWARES
const { errorHandler, unknownEndpoint } = require('./middlewares/errorHandler');
const { requestId } = require('./middlewares/requestId');
const { httpLogger } = require('./middlewares/httpLogger');
const { isReady } = require('./utils/readiness');
const { metricsMiddleware } = require('./middlewares/metrics');
const { session } = require('./middlewares/session');
const { sameOrigin } = require('./middlewares/sameOrigin');

// IMPORT ROUTES
const routes = require('./routes/app.routes');
// const authRoutes = require('./routes/auth.routes');
const telemetryRoutes = require('./routes/telemetry.routes');
const contactRoutes = require('./routes/contact.routes');

// CONSUME USEFUL MIDDLEWARES
app.use(requestId); // Must consume before logger
app.use(httpLogger); // Automatically logs all HTTP reqs/resps
app.use(express.json()); // req.body for JSON requests (login, saves)

// K8s PROBES — IGNORED BY LOGGING & TRACING BY DESIGN
app.get('/healthz', (req, res) => res.status(200).json({ status: 'ok' }));
app.get('/readyz', (req, res) =>
  res.status(isReady() ? 200 : 503).json({ status: isReady() ? 'ok' : 'draining' }),
);

// Mount Metrics Middlware After the Probes So They Don't Get Counted
// Routes Registered After This Will Be Measured
app.use(metricsMiddleware);

// CONSUME ROUTES YOU HAVE IMPORTED
const API = '/api/v1'; // the only place the version lives
app.get('/api/up', (req, res) => res.json({ status: 'ok' })); // UptimeRobot target (public, unversioned)
app.use(API, telemetryRoutes);  // First: no session/login needed
app.use(API, sameOrigin, session); // CSRF Check Before Everything Else
// app.use(API, authRoutes);          // public: /api/v1/auth/*
app.use(API, contactRoutes); // Public: /api/v1/contact
app.use(API, routes);

// CONSUME UNKNOWN ENDPOINT & ERROR HANDLER AT LAST
app.use(unknownEndpoint);
app.use(errorHandler);

module.exports = app;
