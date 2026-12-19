// ONE Valkey connection for whole app. Shared by every pod.
// Valkey speaks Redis protocol
// Official `redis` client is used as connect-redis needs it
const { createClient } = require('redis');
const { SVC_NAME, VALKEY_URL } = require('./config');
const { logger } = require('./logger');
const { onStartup } = require('./startup');
const { onShutdown } = require('./shutdown');
const valkey = createClient({ url: VALKEY_URL });

// Without listener, lost connection crashes process.
// Client reconnects by itself
valkey.on('error', (err) => 
  logger.error({ 'event.name': 'valkey.error', 'error.message': err.message }, 'Valkey error'));

// Code that uses Valkey at require time (before startup) awaits this until its ready
const valkeyReady = new Promise((resolve) => valkey.once('ready', resolve));

// Pod stays "not ready" until Valkey answers
onStartup(() => valkey.connect());
onShutdown(() => valkey.close());

// Every key this app writes starts with its name
const KEY_PREFIX = `${SVC_NAME}:`;

module.exports = { valkey, valkeyReady, KEY_PREFIX };