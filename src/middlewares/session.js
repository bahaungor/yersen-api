// The browser keeps only a random ID in a cookie; the session itself lives in Valkey, so every pod sees it, and logout deletes it for real
const expressSession = require('express-session');
const { ENVIRONMENT, SESSION_IDLE_HOURS, SESSION_SECRET } = require('../utils/config');
const { SESSION_PREFIX } = require('../utils/sessions');
const { valkey } = require('../utils/valkey');

// express-session would start without it and fail every request; crash at boot instead, so it's noticed
if (!SESSION_SECRET) throw new Error('SESSION_SECRET is not set');

// connect-redis v11 is import-only; import() works from CommonJS but is async, so build the middleware once it loads
const ready = import('connect-redis').then(({ RedisStore }) => expressSession({
  store: new RedisStore({ client: valkey, prefix: SESSION_PREFIX }),
  secret: SESSION_SECRET,
  name: 'sid',              // Cookie name (the default 'connect.sid' reveals you use ExpressJS)
  resave: false,            // Don't write unchanged sessions back to Valkey
  saveUninitialized: false, // No cookie and no Valkey entry until someone logs in
  rolling: true,            // Every request pushes the expiry forward: logged out after SESSION_IDLE_HOURS of not using it
  cookie: {
    httpOnly: true,         // JavaScript can't read it: a malicious script can't steal it
    sameSite: 'lax',        // Other sites can't send it along with their requests
    secure: ENVIRONMENT !== 'development', // HTTPS only (needs 'trust proxy' in app.js); plain http in dev
    maxAge: SESSION_IDLE_HOURS * 3600_000,
  },
}));

// Requests wait for the import (only the first few, at startup); if it fails, the error goes to Express
// nosemgrep
exports.session = (req, res, next) => ready.then(mw => mw(req, res, next), next);