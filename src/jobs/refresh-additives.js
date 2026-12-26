// JOB: re-check every stored product against utils/additives.json. Run after editing the dictionary
// (and once after migration 005 to fill the new column): npm run additives:refresh
// In the cluster: kubectl exec -n yersen-api deploy/yersen-api -- node src/jobs/refresh-additives.js
const { logger, flushLogger } = require('../utils/logger');
const { pool } = require('../utils/db');
const products = require('../models/products');
const { detectedIn } = require('../utils/additives');

products
  .refreshDetected(detectedIn)
  .then((changed) => logger.info({ 'event.name': 'additives.refresh', 'event.category': 'job', changed }, `Additives re-checked: ${changed} products changed`))
  .catch((err) => {
    process.exitCode = 1;
    logger.error({ 'event.name': 'additives.refresh_failed', 'event.category': 'job', 'error.message': err.message }, `Additive refresh failed: ${err.message}`);
  })
  .finally(async () => {
    await pool.end();
    await flushLogger();
  });
