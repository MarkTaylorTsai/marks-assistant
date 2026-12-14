import test from 'node:test';
import assert from 'node:assert/strict';
import views from '../lib/task-views.js';
import format from '../lib/format.js';

const TZ = 'Asia/Taipei';
const now = '2026-12-14T10:00:00+08:00'; // Monday

const tasks = [
  { id: 'a', title: 'Dentist', scheduled_time: '2026-12-16T15:00:00+08:00', is_active: true },
  {
    id: 'b',
    title: 'Gym',
    scheduled_time: '2026-12-14T07:00:00+08:00',
    is_active: true,
    is_recurring: true,
    recurrence_pattern: { type: 'weekly', dayOfWeek: 'monday' }
  },
  { id: 'c', title: 'Yesterday', scheduled_time: '2026-12-13T09:00:00+08:00', is_active: true },
  {
    id: 'd',
    title: 'Standup',
    scheduled_time: '2026-12-14T09:30:00+08:00',
    is_active: true,
    is_recurring: true,
    recurrence_pattern: '{"type":"daily"}'
  }
];

test('upcoming list numbers tasks from the start of today and skips past one-time tasks', () => {
  const upcoming = views.buildUpcoming(tasks, now, TZ);
  assert.deepEqual(
    upcoming.map((i) => [i.displayId, i.task.title]),
    [
      [1, 'Gym'],
      [2, 'Standup'],
      [3, 'Dentist']
    ]
  );
});

test('week view expands recurring tasks and keeps the list numbers', () => {
  const upcoming = views.buildUpcoming(tasks, now, TZ);
  const { start, end } = views.rangeFor('week', now, TZ); // Sun 13th - Sat 19th
  const items = views.occurrencesInRange(tasks, start, end, TZ, upcoming);
  const gym = items.filter((i) => i.task.id === 'b');
  const standup = items.filter((i) => i.task.id === 'd');
  assert.equal(gym.length, 1);
  assert.equal(standup.length, 6); // Mon-Sat (Sunday the 13th is before the first occurrence)
  assert.ok(items.some((i) => i.task.id === 'c')); // still in this week's range
  assert.equal(items.find((i) => i.task.id === 'a').displayId, 3);
});

test('a stale recurring task still shows on the right day', () => {
  const stale = [
    {
      id: 'x',
      title: 'Piano',
      scheduled_time: '2026-11-02T18:00:00+08:00',
      is_active: true,
      is_recurring: true,
      recurrence_pattern: { type: 'weekly', dayOfWeek: 'monday' }
    }
  ];
  const { start, end } = views.rangeFor('today', now, TZ);
  const items = views.occurrencesInRange(stale, start, end, TZ, views.buildUpcoming(stale, now, TZ));
  assert.equal(items.length, 1);
  assert.equal(items[0].time, '2026-12-14T10:00:00.000Z');
});

test('task list text', () => {
  const upcoming = views.buildUpcoming(tasks, now, TZ);
  const text = format.formatTaskList(upcoming, 'All', TZ, now);
  assert.match(text, /\[1\] Gym - Today at 7:00 AM 🔄\n {4}Every Monday/);
  assert.match(text, /\[3\] Dentist - Wed, Dec 16, 3:00 PM/);
  assert.equal(format.formatTaskList([], 'Empty', TZ, now), 'Empty\n\nNo tasks found.');
});

test('long output is cut to the LINE limit', () => {
  const many = Array.from({ length: 400 }, (_, i) => ({
    id: `t${i}`,
    title: `Task number ${i} with a fairly long title`,
    scheduled_time: '2026-12-20T10:00:00+08:00',
    is_active: true
  }));
  const text = format.formatTaskList(views.buildUpcoming(many, now, TZ), 'Many', TZ, now);
  assert.ok(text.length <= format.MAX_TEXT_LENGTH);
});
