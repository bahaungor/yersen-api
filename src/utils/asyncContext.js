const { AsyncLocalStorage } = require('async_hooks');

// Shared store: requestId.js writes, logger.js reads.
// Pure ALS module (no pino/OTel deps) — safe to require at any load order
const requestIdStore = new AsyncLocalStorage();

module.exports = { requestIdStore };
