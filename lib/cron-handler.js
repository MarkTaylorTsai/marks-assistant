// Shared wrapper for the cron endpoints: method check, authentication,
// timing and error handling. Request headers are never logged because they
// carry the cron secret.

import auth from './auth.js';
import security from './security.js';

function cronHandler(name, job) {
  return async (req, res) => {
    security.setSecurityHeaders(res);

    // GET for cron-job.org / Vercel Cron, POST for schedulers that prefer it.
    if (req.method !== 'GET' && req.method !== 'POST') {
      res.setHeader('Allow', 'GET, POST');
      return res.status(405).json({ error: 'Method not allowed' });
    }

    if (!auth.validateCronApiKey(req)) {
      security.logSecurityEvent('unauthorized_cron_access', {
        endpoint: name,
        clientIP: security.getClientIP(req)
      });
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const started = Date.now();
    console.log(`⏱️ Cron job "${name}" started`);
    try {
      const result = await job(new Date());
      const duration = `${Date.now() - started}ms`;
      console.log(`✅ Cron job "${name}" finished`, { duration, ...result });
      return res
        .status(200)
        .json({ success: true, job: name, ...result, duration, timestamp: new Date().toISOString() });
    } catch (error) {
      const duration = `${Date.now() - started}ms`;
      console.error(`❌ Cron job "${name}" failed`, { duration, error: error.message, stack: error.stack });
      return res.status(500).json({ success: false, job: name, error: error.message, duration });
    }
  };
}

function requireUserIds() {
  const userIds = (process.env.USER_LINE_ID || '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);
  if (!userIds.length) throw new Error('USER_LINE_ID environment variable not set');
  return userIds;
}

export { cronHandler, requireUserIds };
export default { cronHandler, requireUserIds };
