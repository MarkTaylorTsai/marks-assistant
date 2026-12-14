import test from 'node:test';
import assert from 'node:assert/strict';
import { planReminders, isStale } from '../lib/reminder-plan.js';

const TZ = 'Asia/Taipei';
const now = '2026-12-14T10:00:00+08:00';

test('every task gets a 1-hour-before reminder', () => {
  const reminders = planReminders({ id: 't1', scheduled_time: '2026-12-14T15:00:00+08:00' }, now, TZ);
  assert.deepEqual(reminders, [
    { task_id: 't1', reminder_type: 'hourly', scheduled_time: '2026-12-14T06:00:00.000Z' }
  ]);
});

test('special tasks also get day-before and 05:30 day-of reminders (in local time)', () => {
  const reminders = planReminders(
    { id: 't2', is_special: true, scheduled_time: '2026-12-16T14:00:00+08:00' },
    now,
    TZ
  );
  assert.deepEqual(
    reminders.map((r) => [r.reminder_type, r.scheduled_time]),
    [
      ['hourly', '2026-12-16T05:00:00.000Z'],
      ['special_day_before', '2026-12-15T06:00:00.000Z'],
      ['special_day_of', '2026-12-15T21:30:00.000Z'] // 05:30 on the 16th in Taipei
    ]
  );
});

test('reminders in the past are not created', () => {
  const reminders = planReminders(
    { id: 't3', is_special: true, scheduled_time: '2026-12-14T10:30:00+08:00' },
    now,
    TZ
  );
  assert.deepEqual(reminders, []);
});

test('no day-of reminder for an early-morning special task', () => {
  const reminders = planReminders(
    { id: 't4', is_special: true, scheduled_time: '2026-12-16T06:00:00+08:00' },
    now,
    TZ
  );
  assert.deepEqual(
    reminders.map((r) => r.reminder_type),
    ['hourly', 'special_day_before']
  );
});

test('stale reminders are skipped', () => {
  const task = { scheduled_time: '2026-12-14T11:00:00+08:00' };
  assert.equal(isStale({ scheduled_time: '2026-12-14T09:55:00+08:00' }, task, now), false);
  assert.equal(isStale({ scheduled_time: '2026-12-14T07:00:00+08:00' }, task, now), true);
  assert.equal(
    isStale(
      { scheduled_time: '2026-12-14T09:00:00+08:00' },
      { scheduled_time: '2026-12-14T09:59:00+08:00' },
      now
    ),
    true
  );
});
