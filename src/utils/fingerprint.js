const { createHash } = require('node:crypto');

// Stable grouping key: same bug → same fingerprint across deploys.
// Strips line:col + hex + digits (they drift between builds)
function errorFingerprint(err) {
  // Finds real error when err.message is multiline (DB drivers etc)
  const topFrame = (err.stack || '').split('\n').find((l) => l.trim().startsWith('at ')) || '';

  const normalized = topFrame
    .split(process.cwd())
    .join('') // drop machine-specific folder
    .replace(/\\/g, '/') // Windows → Linux slashes
    .replace(/:\d+:\d+/g, '') // drop :line:col
    .replace(/0x[0-9a-f]+/gi, '') // drop hex addresses
    .replace(/\d+/g, ''); // drop remaining ordinals

  return createHash('sha1')
    .update(`${err.name || 'Error'}:${normalized}`)
    .digest('hex')
    .slice(0, 12);
}

module.exports = { errorFingerprint };
