import test from 'node:test';
import assert from 'node:assert/strict';
import auth from '../lib/auth.js';
import { cronHandler } from '../lib/cron-handler.js';

function withEnv(env, fn) {
  const saved = {};
  for (const key of Object.keys(env)) {
    saved[key] = process.env[key];
    if (env[key] === undefined) delete process.env[key];
    else process.env[key] = env[key];
  }
  const restore = () => {
    for (const key of Object.keys(saved)) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  };
  let result;
  try {
    result = fn();
  } catch (error) {
    restore();
    throw error;
  }
  if (result && typeof result.then === 'function') return result.finally(restore);
  restore();
  return result;
}

const req = (headers = {}, query = {}) => ({ headers, query });

test('cron key via header, bearer or query', () => {
  withEnv({ CRON_API_KEY: 'test-key-1', CRON_SECRET: undefined }, () => {
    assert.equal(auth.validateCronApiKey(req({ 'x-api-key': 'test-key-1' })), true);
    assert.equal(auth.validateCronApiKey(req({ authorization: 'Bearer test-key-1' })), true);
    assert.equal(auth.validateCronApiKey(req({}, { api_key: 'test-key-1' })), true);
    assert.equal(auth.validateCronApiKey(req({ 'x-api-key': 'wrong' })), false);
    assert.equal(auth.validateCronApiKey(req()), false);
  });
});

test('Vercel CRON_SECRET is accepted too', () => {
  withEnv({ CRON_API_KEY: undefined, CRON_SECRET: 'vercel-secret' }, () => {
    assert.equal(auth.validateCronApiKey(req({ authorization: 'Bearer vercel-secret' })), true);
  });
});

test('everything is refused when no key is configured', () => {
  withEnv({ CRON_API_KEY: undefined, CRON_SECRET: undefined }, () => {
    assert.equal(auth.validateCronApiKey(req({ 'x-api-key': '' })), false);
    assert.equal(auth.validateCronApiKey(req({ authorization: 'Bearer undefined' })), false);
  });
});

test('cron endpoints refuse requests without the key and never run the job', async () => {
  let ran = false;
  const handler = cronHandler('test-job', async () => {
    ran = true;
    return { ok: 1 };
  });
  const res = () => ({
    statusCode: 200,
    body: null,
    headers: {},
    setHeader(k, v) {
      this.headers[k] = v;
    },
    status(c) {
      this.statusCode = c;
      return this;
    },
    json(b) {
      this.body = b;
      return this;
    }
  });

  await withEnv({ CRON_API_KEY: 'k-123', CRON_SECRET: undefined }, async () => {
    let r = res();
    await handler({ method: 'GET', headers: {}, query: {} }, r);
    assert.equal(r.statusCode, 401);
    assert.equal(ran, false);

    r = res();
    await handler({ method: 'DELETE', headers: { 'x-api-key': 'k-123' }, query: {} }, r);
    assert.equal(r.statusCode, 405);

    r = res();
    await handler({ method: 'GET', headers: { 'x-api-key': 'k-123' }, query: {} }, r);
    assert.equal(r.statusCode, 200);
    assert.equal(r.body.ok, 1);
    assert.equal(ran, true);
  });
});
