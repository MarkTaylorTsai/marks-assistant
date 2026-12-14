// Authentication for the cron and task API endpoints.
//
// Accepted secrets (set at least one):
//   CRON_API_KEY - for an external scheduler such as cron-job.org
//   CRON_SECRET  - Vercel Cron sends it automatically as "Authorization: Bearer <CRON_SECRET>"
//
// The key may be sent as an "X-API-Key" header, an "Authorization: Bearer" header,
// or (least preferred, because URLs end up in logs) an ?api_key= query parameter.

import crypto from 'node:crypto';

function configuredKeys() {
  return [process.env.CRON_API_KEY, process.env.CRON_SECRET].filter(
    (key) => typeof key === 'string' && key.length > 0
  );
}

function providedKey(req) {
  const headers = req.headers || {};
  const authorization = headers.authorization || '';
  const bearer = /^Bearer\s+(.+)$/i.exec(authorization);
  const query = req.query || {};
  return headers['x-api-key'] || (bearer && bearer[1].trim()) || query.api_key || query.key || null;
}

function safeEqual(a, b) {
  const left = crypto.createHash('sha256').update(String(a)).digest();
  const right = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(left, right);
}

function validateCronApiKey(req) {
  const keys = configuredKeys();
  if (!keys.length) {
    console.error('❌ Neither CRON_API_KEY nor CRON_SECRET is set; refusing the request');
    return false;
  }
  const key = providedKey(req);
  if (!key) return false;
  return keys.some((expected) => safeEqual(key, expected));
}

export { validateCronApiKey };
export default { validateCronApiKey };
