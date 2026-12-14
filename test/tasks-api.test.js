// PUT/PATCH /api/tasks/:id against an in-memory stand-in for Supabase.
import test from 'node:test';
import assert from 'node:assert/strict';

import handler from '../api/tasks/[id].js';
import database from '../lib/database.js';

const USER = `U${'b'.repeat(32)}`;
const TASK_ID = '0b1c2d3e-4f50-4a61-8b72-93a4b5c6d7e8';
const KEY = 'test-api-key';

let rows;
let rescheduled;

function install() {
  process.env.CRON_API_KEY = KEY;
  rows = [
    {
      id: TASK_ID,
      user_id: USER,
      title: 'Gym',
      scheduled_time: '2030-01-07T23:00:00.000Z',
      is_special: false,
      is_recurring: false,
      recurrence_pattern: null,
      is_active: true
    }
  ];
  rescheduled = [];
  Object.assign(database, {
    async getTaskById(id, userId) {
      const row = rows.find((r) => r.id === id && r.user_id === userId && r.is_active);
      return row ? { ...row } : null;
    },
    async updateTask(id, updates) {
      const row = rows.find((r) => r.id === id);
      Object.assign(row, updates);
      return { ...row };
    },
    async deletePendingReminders(taskId) {
      rescheduled.push(taskId);
    },
    async createReminders(list) {
      return list;
    }
  });
}

function call({ method = 'PATCH', id = TASK_ID, headers = {}, body } = {}) {
  const res = {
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
    json(payload) {
      this.body = payload;
      return this;
    }
  };
  const req = {
    method,
    query: { id },
    body,
    headers: { 'x-forwarded-for': `198.51.100.${Math.floor(Math.random() * 250)}`, ...headers }
  };
  return handler(req, res).then(() => res);
}

const authed = { 'x-api-key': KEY, 'x-user-id': USER };

test('refuses requests without the API key', async () => {
  install();
  const res = await call({ headers: { 'x-user-id': USER }, body: { title: 'x' } });
  assert.equal(res.statusCode, 401);
  assert.equal(rows[0].title, 'Gym');
});

test('validates the method, id, user and body', async () => {
  install();
  assert.equal((await call({ method: 'GET', headers: authed })).statusCode, 405);
  assert.equal((await call({ id: 'nope', headers: authed, body: { title: 'x' } })).statusCode, 400);
  assert.equal(
    (await call({ headers: { 'x-api-key': KEY, 'x-user-id': 'bob' }, body: { title: 'x' } })).statusCode,
    400
  );
  assert.equal((await call({ headers: authed, body: { user_id: 'x' } })).statusCode, 400);
  assert.equal((await call({ headers: authed, body: { is_recurring: true } })).statusCode, 400);
});

test('updates a task, keeps Chinese titles and reschedules reminders when the time changes', async () => {
  install();
  let res = await call({ headers: authed, body: { title: '  健身房  ' } });
  assert.equal(res.statusCode, 200);
  assert.equal(rows[0].title, '健身房');
  assert.deepEqual(rescheduled, []);

  res = await call({ headers: authed, body: { scheduled_time: '2030-01-08T01:00:00+08:00' } });
  assert.equal(res.statusCode, 200);
  assert.equal(rows[0].scheduled_time, '2030-01-07T17:00:00.000Z');
  assert.deepEqual(rescheduled, [TASK_ID]);
});

test('answers 404 for another user’s task', async () => {
  install();
  const res = await call({
    headers: { 'x-api-key': KEY, 'x-user-id': `U${'c'.repeat(32)}` },
    body: { title: 'x' }
  });
  assert.equal(res.statusCode, 404);
});
