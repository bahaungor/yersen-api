// Cloudflare R2 uploads (S3-compatible API). Usage: await putObject('products/images/carrefoursa/30506057/<hash>.jpg', buffer, 'image/jpeg')
// aws4fetch = tiny request signer on top of built-in fetch (the full AWS SDK is ~100x bigger for one PUT)
const { AwsClient } = require('aws4fetch');
const { R2_ACCESS_KEY_ID, R2_BUCKET, R2_ENDPOINT, R2_SECRET_ACCESS_KEY } = require('./config');

// Crash at start, not after scraping everything (same idea as session.js)
if (!R2_ENDPOINT || !R2_BUCKET || !R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY)
  throw new Error(
    'R2 is not configured: set R2_ENDPOINT, R2_BUCKET, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY',
  );

const r2 = new AwsClient({
  accessKeyId: R2_ACCESS_KEY_ID,
  secretAccessKey: R2_SECRET_ACCESS_KEY,
  service: 's3',
  region: 'auto', // R2 has no regions
});

exports.putObject = async (key, body, contentType) => {
  const res = await r2.fetch(`${R2_ENDPOINT}/${R2_BUCKET}/${key}`, {
    method: 'PUT',
    body,
    headers: { 'Content-Type': contentType },
  });
  if (!res.ok) throw new Error(`R2 upload failed (${res.status}): ${await res.text()}`);
};
