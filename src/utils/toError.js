// SINGLE non-Error normalizer shared by request path (errorHandler) & crash
// path (server.js's unhandledRejection/uncaughtException). Both used to
// synthesize Error from unknown throw/reject reason DIFFERENTLY — crash
// path did String(obj)="[object Object]" (no message, no stack → every object
// reject collapsed to one fingerprint) and errorHandler did same String(obj)
// on thrown plain object. One function = fix lives in one place and both
// paths stay consistent.
//
// reason can be ANYTHING: string, number, undefined, plain object, or a real
// Error. Never throws (runs on crash paths where an exception is fatal).
const toError = (reason) => {
  if (reason instanceof Error) return reason;
  let msg;

  if (reason && typeof reason === 'object') {
    // JSON.stringify throws on circular refs / BigInt — wrap it; throw
    // here on crash path would take process down uglier than crash did
    try {
      msg = reason.message || JSON.stringify(reason);
    } catch {
      msg = '[unserializable reason]';
    }
  } else {
    msg = String(reason);
  }

  const error = new Error(msg);

  // Give fingerprint real frame to key on (trims toError itself off the top)
  // Without stack, errorFingerprint hashes name+empty-frame and EVERY object
  // reject/throw collapses into one GlitchTip issue.
  Error.captureStackTrace(error, toError);

  // Carry through fields the sinks care about, if source object had them
  // NOT: .stack is deliberately NOT copied — plain object .stack is usually
  // meaningless; synthesized frame above is more consistent for grouping.
  if (reason && typeof reason === 'object') {
    if (reason.code !== undefined) error.code = reason.code;
    if (reason.statusCode !== undefined) error.statusCode = reason.statusCode;
    if (reason.status !== undefined) error.status = reason.status;
    if (reason.isOperational !== undefined) error.isOperational = reason.isOperational;
    if (reason.extra !== undefined) error.extra = reason.extra;
  }
  return error;
};

module.exports = { toError };
