// /readyz route in app.js reads, server.js gracefulShutdown writes
// Avoids circular import between app.js and server.js
let ready = false; // NOT ready until server.js finishes startup tasks
module.exports = {
  isReady: () => ready,
  setReady: (value) => {
    ready = value;
  },
};
