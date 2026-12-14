import test from 'node:test';
import assert from 'node:assert/strict';

import security from '../lib/security.js';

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

test('uses the first X-Forwarded-For address as the client IP', () => {
  assert.equal(
    security.getClientIP({ headers: { 'x-forwarded-for': '203.0.113.7, 10.0.0.1' } }),
    '203.0.113.7'
  );
  assert.equal(security.getClientIP({ headers: { 'x-real-ip': '198.51.100.2' } }), '198.51.100.2');
  assert.equal(security.getClientIP({ headers: {} }), 'unknown');
});

test('rate limit answers 429 once the window is used up', () => {
  const req = { headers: { 'x-forwarded-for': '192.0.2.99' } };
  for (let i = 0; i < 3; i++) assert.equal(security.rateLimit(req, fakeRes(), { max: 3 }), true);
  const res = fakeRes();
  assert.equal(security.rateLimit(req, res, { max: 3 }), false);
  assert.equal(res.statusCode, 429);
  assert.ok(Number(res.headers['Retry-After']) > 0);
});

test('rejects bodies over the size limit', () => {
  assert.equal(security.validateRequestSize({ headers: { 'content-length': '10' } }, 100), true);
  assert.throws(
    () => security.validateRequestSize({ headers: { 'content-length': '101' } }, 100),
    (error) => error.statusCode === 413
  );
});

test('sets the security headers', () => {
  const res = fakeRes();
  security.setSecurityHeaders(res);
  assert.equal(res.headers['X-Content-Type-Options'], 'nosniff');
  assert.equal(res.headers['Content-Security-Policy'], "default-src 'none'");
});
