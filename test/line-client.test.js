// Retry behaviour of the LINE client wrapper (no network).
import test from 'node:test';
import assert from 'node:assert/strict';

import { withRetry } from '../lib/line-client.js';

const httpError = (status) => Object.assign(new Error(`HTTP ${status}`), { status, body: '{}' });

test('retries 429 and 5xx responses, then succeeds', async (t) => {
  t.mock.method(console, 'warn', () => {});
  let calls = 0;
  const result = await withRetry(
    async () => {
      calls++;
      if (calls === 1) throw httpError(429);
      if (calls === 2) throw httpError(503);
      return 'ok';
    },
    3,
    1
  );
  assert.equal(result, 'ok');
  assert.equal(calls, 3);
});

test('does not retry client errors', async (t) => {
  t.mock.method(console, 'error', () => {});
  let calls = 0;
  await assert.rejects(
    withRetry(
      async () => {
        calls++;
        throw httpError(400);
      },
      3,
      1
    ),
    /HTTP 400/
  );
  assert.equal(calls, 1);
});

test('gives up after the last attempt', async (t) => {
  t.mock.method(console, 'warn', () => {});
  t.mock.method(console, 'error', () => {});
  let calls = 0;
  await assert.rejects(
    withRetry(
      async () => {
        calls++;
        throw httpError(500);
      },
      2,
      1
    )
  );
  assert.equal(calls, 2);
});
