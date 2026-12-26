// Browser error reports (Sentry "envelopes") arrive here & go to GlitchTip UNCHANGED 
// Same address as the app = ad blockers don't stop them. 
// ONE fixed target (env) = nobody can use this route to send requests anywhere else
const { GLITCHTIP_ENVELOPE_URL } = require('../utils/config');

exports.tunnel = async (req, res) => {
  // Not set up here? Drop quietly
  if (!GLITCHTIP_ENVELOPE_URL) return res.status(204).end();

  const answer = await fetch(GLITCHTIP_ENVELOPE_URL, {
    method: 'POST',
    body: req.body, // raw bytes, untouched
    headers: { 'Content-Type': 'application/x-sentry-envelope' },
    signal: AbortSignal.timeout(5000), // GlitchTip slow or down
  });

  res.status(answer.status).end();
};