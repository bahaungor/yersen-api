// Close-funcs for OTHER resources (DB pools, Redis, queues...)
// that live in their own module.
// Othewise requiring app.js/server.js (entrypoint) from
// controller to register cleanup would be circular-import trap
// Usage:
//  const { onShutdown } = require('../utils/shutdown');
//  onShutdown(() => pool.end())
const shutdownTasks = [];

const onShutdown = (fn) => shutdownTasks.push(fn);

module.exports = { onShutdown, shutdownTasks };
