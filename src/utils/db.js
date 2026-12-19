// ONE Postgres pool for the whole app.
// Only src/models/ uses it: controllers call models, never SQL.
// Always pass values as [$1, $2…] parameters to stop SQL injection
const { Pool } = require('pg');
const { DATABASE_URL } = require('./config');
const { logger } = require('./logger');
const { onStartup } = require('./startup');
const { onShutdown } = require('./shutdown');

// Max connections PER pod
const pool = new Pool({ connectionString: DATABASE_URL, max: 10 });

// When DB restarts or fails over, idle connections emit 'error'.
// Without a listener the process crashes.
// The pool replaces broken connections by itself
pool.on('error', (err) => 
  logger.error({ 'event.name': 'db.error', 'error.message': err.message }, 'Postgres error'));

// pg builds its errors inside its own code, so their stack holds no
// line of YOURS. errorHandler groups errors by the stack's FIRST line
// so every database error landed in ONE GlitchTip issue.
// Fix: remember where YOUR code called the query & use that as stack
// Each query site (models/settings.js, models/vehicles.js…) gets its own 
// issue. Promise style only
const query = pool.query.bind(pool);
pool.query = (...args) => {
  const callSite = {};
  Error.captureStackTrace(callSite, pool.query);
  return query(...args).catch((error) => {
    // keeps the message and pg's code (e.g. '23505'), replaces the useless stack
    error.stack = `${error.name}: ${error.message}${callSite.stack.slice(callSite.stack.indexOf('\n'))}`;
    throw error;
  });
};

// Pod stays "not ready" until the database answers
onStartup(() => pool.query('SELECT 1'));
onShutdown(() => pool.end());

module.exports = { pool };