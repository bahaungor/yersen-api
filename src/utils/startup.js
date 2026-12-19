// Twin of shutdown.js: modules register connection checks (DB,
// Redis, …) without requiring server.js.
// server.js runs them in parallel after listen;
// /readyz stays 503 until ALL pass, so deploy w/ bad DB URL never
// replace healthy pod. Failed check goes down crash path (exit 1).
// Task must PROVE connection (ping/query) — creating a lazy client
// "succeeds" w/o ever connecting. Register at module top level.
// Need order (connect, then migrate)? Chain it inside ONE task.
// Usage: const { onStartup } = require('../utils/startup');
// onStartup(() => pool.query('SELECT 1'))
const startupTasks = [];
const onStartup = (fn) => startupTasks.push(fn);
module.exports = { onStartup, startupTasks };
