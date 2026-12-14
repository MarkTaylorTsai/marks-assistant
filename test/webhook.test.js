// End-to-end checks of the webhook's signature handling with a fake request.
// No network: an empty event list never calls LINE or Supabase.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { PassThrough } from 'node:stream';

import webhook from '../api/webhook.js';

process.env.LINE_CHANNEL_SECRET = 'unit-test-secret';

function fakeReq(body, signature) {
  const req = new PassThrough();
  req.method = 'POST';
  req.headers = { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(body)) };
  if (signature) req.headers['x-line-signature'] = signature;
  req.end(body);
  return req;
}

function fakeRes() {
  return {
    statusCode: 200,
    body: null,
    headers: {},
    setHeader(name, value) {
      this.headers[name] = value;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    }
  };
}

const sign = (body) => crypto.createHmac('sha256', 'unit-test-secret').update(body).digest('base64');

test('accepts a correctly signed body, byte for byte (non-ASCII and escapes)', async () => {
  // JSON.stringify(JSON.parse(body)) would not reproduce these bytes.
  const body = '{"destination":"x","events":[],"note":"\\u3042 \\/ 你好"}';
  const res = fakeRes();
  await webhook(fakeReq(body, sign(body)), res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.success, true);
});

test('rejects a bad or missing signature', async () => {
  const body = '{"events":[]}';
  let res = fakeRes();
  await webhook(fakeReq(body, sign('{"events":[1]}')), res);
  assert.equal(res.statusCode, 401);

  res = fakeRes();
  await webhook(fakeReq(body), res);
  assert.equal(res.statusCode, 400);
});

test('rejects other methods', async () => {
  const res = fakeRes();
  const req = fakeReq('');
  req.method = 'GET';
  await webhook(req, res);
  assert.equal(res.statusCode, 405);
});
