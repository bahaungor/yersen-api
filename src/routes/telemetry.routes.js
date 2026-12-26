const express = require('express');
const { createRouter } = require('../utils/router');
const router = createRouter();

const { tunnel } = require('../controllers/telemetry');

// Raw bytes only (report isn't JSON, so express.json() leaves it alone)
router.post('/tunnel', express.raw({ type: () => true, limit: '1mb' }), tunnel);

module.exports = router;