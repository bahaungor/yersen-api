const { routeOf } = require('../utils/httpFields');

const ENABLED = (process.env.METRICS_ENABLED || 'true').toLowerCase() !== 'false';
let metricsMiddleware = (req, res, next) => next(); // opted out = no-op

if (ENABLED) {
  const promBundle = require('express-prom-bundle');
  metricsMiddleware = promBundle({
    customLabels: { framework: 'nodejs' },
    includeMethod: true,
    includePath: true,
    includeUp: false,
    // Use the same route template the logs use, instead of guessing.
    // Unmatched URLs all collapse to one label so bots can't grow this.
    normalizePath: (req) => routeOf(req) ?? 'unmatched',
    buckets: [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
    promClient: { collectDefaultMetrics: {} },
  });
}

module.exports = { metricsMiddleware };
