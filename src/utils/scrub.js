// Shared recursive secret-scrubber for BOTH sinks (logs via errorHandler,
// GlitchTip via errorTracker's beforeSend). Pino's `redact` config only
// matches wildcard paths up to fixed depth (*.*.password = 2 levels) - this
// walks arbitrary depth so a secret nested deeper inside error.extra/context
// can't slip past whichever sink doesn't have a matching wildcard path.
// Mutates in place; depth-capped against cycles/pathological input.
const SENSITIVE_KEY_RE = /password|token|secret|apikey|api_key|authorization|cookie/i;

function deepScrub(obj, depth = 0) {
  if (!obj || typeof obj !== 'object' || depth > 6) return obj;
  for (const k of Object.keys(obj)) {
    if (SENSITIVE_KEY_RE.test(k)) obj[k] = '[REDACTED]';
    else deepScrub(obj[k], depth + 1);
  }
  return obj;
}

module.exports = { deepScrub };
