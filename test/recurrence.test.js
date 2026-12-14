import test from 'node:test';
import assert from 'node:assert/strict';
import moment from 'moment-timezone';
import recurrence from '../lib/recurrence.js';

const TZ = 'Asia/Taipei';
const at = (s) => moment.tz(s, TZ);
const fmt = (m) => m.format('YYYY-MM-DD HH:mm ddd');

test('normalizePattern accepts objects, JSON strings and double-encoded strings', () => {
  assert.deepEqual(recurrence.normalizePattern({ type: 'weekly', dayOfWeek: 'Monday' }), {
    type: 'weekly',
    dayOfWeek: 'monday'
  });
  assert.deepEqual(recurrence.normalizePattern('{"type":"monthly","dayOfMonth":15}'), {
    type: 'monthly',
    dayOfMonth: 15
  });
  assert.deepEqual(recurrence.normalizePattern(JSON.stringify('{"type":"daily"}')), { type: 'daily' });
  assert.equal(recurrence.normalizePattern(null), null);
  assert.throws(() => recurrence.normalizePattern({ type: 'yearly' }));
});

test('normalizePattern fills missing days from the anchor date', () => {
  const anchor = at('2026-12-16 07:00'); // Wednesday the 16th
  assert.deepEqual(recurrence.normalizePattern({ type: 'weekly' }, anchor), {
    type: 'weekly',
    dayOfWeek: 'wednesday'
  });
  assert.deepEqual(recurrence.normalizePattern({ type: 'monthly' }, anchor), {
    type: 'monthly',
    dayOfMonth: 16
  });
});

test('weekly occurrences stay on the same local weekday and time', () => {
  // 07:00 Monday in Taipei is Sunday 23:00 UTC - the old code drifted a day here.
  const task = {
    scheduled_time: '2026-12-14T07:00:00+08:00',
    recurrence_pattern: { type: 'weekly', dayOfWeek: 'monday' }
  };
  const list = recurrence.occurrencesBetween(task, at('2026-12-01'), at('2027-01-05'), TZ).map(fmt);
  assert.deepEqual(list, [
    '2026-12-14 07:00 Mon',
    '2026-12-21 07:00 Mon',
    '2026-12-28 07:00 Mon',
    '2027-01-04 07:00 Mon'
  ]);
});

test('biweekly keeps the anchor parity', () => {
  const task = {
    scheduled_time: '2026-12-14T09:00:00+08:00',
    recurrence_pattern: { type: 'biweekly', dayOfWeek: 'monday' }
  };
  const next = recurrence.nextOnOrAfter(task, at('2026-12-22'), TZ);
  assert.equal(fmt(next), '2026-12-28 09:00 Mon');
  const list = recurrence.occurrencesBetween(task, at('2027-01-01'), at('2027-01-31'), TZ).map(fmt);
  assert.deepEqual(list, ['2027-01-11 09:00 Mon', '2027-01-25 09:00 Mon']);
});

test('monthly on the 31st clamps to short months without drifting', () => {
  const task = {
    scheduled_time: '2027-01-31T10:00:00+08:00',
    recurrence_pattern: { type: 'monthly', dayOfMonth: 31 }
  };
  const list = recurrence.occurrencesBetween(task, at('2027-01-01'), at('2027-05-01'), TZ).map(fmt);
  assert.deepEqual(list, [
    '2027-01-31 10:00 Sun',
    '2027-02-28 10:00 Sun',
    '2027-03-31 10:00 Wed',
    '2027-04-30 10:00 Fri'
  ]);
});

test('monthly nth / last weekday', () => {
  const first = {
    scheduled_time: '2027-01-03T10:00:00+08:00',
    recurrence_pattern: { type: 'monthly', weekdayOfMonth: { week: 'first', day: 'sunday' } }
  };
  assert.deepEqual(recurrence.occurrencesBetween(first, at('2027-01-01'), at('2027-03-31'), TZ).map(fmt), [
    '2027-01-03 10:00 Sun',
    '2027-02-07 10:00 Sun',
    '2027-03-07 10:00 Sun'
  ]);
  const last = {
    scheduled_time: '2027-01-29T18:00:00+08:00',
    recurrence_pattern: { type: 'monthly', weekdayOfMonth: { week: 'last', day: 'friday' } }
  };
  assert.deepEqual(recurrence.occurrencesBetween(last, at('2027-01-01'), at('2027-03-31'), TZ).map(fmt), [
    '2027-01-29 18:00 Fri',
    '2027-02-26 18:00 Fri',
    '2027-03-26 18:00 Fri'
  ]);
});

test('nextOnOrAfter jumps forward from a stale scheduled_time', () => {
  const task = { scheduled_time: '2026-01-05T07:00:00+08:00', recurrence_pattern: { type: 'daily' } };
  assert.equal(fmt(recurrence.nextOnOrAfter(task, at('2026-12-14 08:00'), TZ)), '2026-12-15 07:00 Tue');
  assert.equal(fmt(recurrence.nextOnOrAfter(task, at('2026-12-14 06:00'), TZ)), '2026-12-14 07:00 Mon');
});

test('describePattern', () => {
  assert.equal(recurrence.describePattern({ type: 'weekly', dayOfWeek: 'monday' }), 'Every Monday');
  assert.equal(
    recurrence.describePattern('{"type":"biweekly","dayOfWeek":"friday"}'),
    'Every 2 weeks on Friday'
  );
  assert.equal(recurrence.describePattern({ type: 'monthly', dayOfMonth: 22 }), 'Monthly on the 22nd');
  assert.equal(
    recurrence.describePattern({ type: 'monthly', weekdayOfMonth: { week: 'first', day: 'sunday' } }),
    'Monthly on the first Sunday'
  );
  assert.equal(recurrence.describePattern({ type: 'daily' }), 'Every day');
});
