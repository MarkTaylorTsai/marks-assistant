// LINE Messaging API webhook.
//
// The signature has to be checked against the exact bytes LINE sent, so the
// raw body is read from the request stream (Vercel keeps it readable even
// though it also offers a parsed req.body). Re-serialising the parsed JSON
// would not reproduce the bytes for every message (escaped characters,
// spacing), and valid requests would then be rejected.

import { validateSignature } from '@line/bot-sdk';
import lineBot from '../lib/line-bot.js';
import security from '../lib/security.js';

const MAX_BODY_BYTES = 1024 * 1024;

function readRawBody(req) {
  if (Buffer.isBuffer(req.rawBody)) return Promise.resolve(req.rawBody);
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('Request too large'), { statusCode: 413 }));
        return;
      }
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

export default async function handler(req, res) {
  security.setSecurityHeaders(res);

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  // LINE's servers share a few IP addresses, so keep this generous.
  if (security.rateLimit(req, res, { max: 120 }) === false) return undefined;

  const channelSecret = process.env.LINE_CHANNEL_SECRET;
  if (!channelSecret) {
    console.error('❌ LINE_CHANNEL_SECRET is not set');
    return res.status(500).json({ error: 'Server not configured' });
  }

  const signature = req.headers['x-line-signature'];
  if (!signature) return res.status(400).json({ error: 'Missing signature' });

  let rawBody;
  try {
    security.validateRequestSize(req, MAX_BODY_BYTES);
    rawBody = await readRawBody(req);
  } catch (error) {
    return res.status(error.statusCode || 400).json({ error: error.message });
  }

  if (!validateSignature(rawBody, channelSecret, signature)) {
    security.logSecurityEvent('invalid_line_signature', { clientIP: security.getClientIP(req) });
    return res.status(401).json({ error: 'Invalid signature' });
  }

  let events;
  try {
    events = JSON.parse(rawBody.toString('utf8')).events || [];
  } catch (error) {
    return res.status(400).json({ error: 'Invalid JSON' });
  }

  try {
    await lineBot.handleWebhook(events);
    return res.status(200).json({ success: true, eventCount: events.length });
  } catch (error) {
    console.error('❌ Webhook processing failed:', { error: error.message, stack: error.stack });
    return res.status(500).json({ error: 'Internal server error' });
  }
}
