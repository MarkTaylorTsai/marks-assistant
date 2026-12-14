import test from 'node:test';
import assert from 'node:assert/strict';
import parser from '../lib/nlp-parser.js';

// Monday 14 Dec 2026, 10:00 in Taipei
const opts = { now: '2026-12-14T10:00:00+08:00', timezone: 'Asia/Taipei' };
const add = (text) => parser.parseAddCommand(text, opts);

test('README examples parse', () => {
  let r = add('add "Gym session" at 7:00 am');
  assert.equal(r.title, 'Gym session');
  assert.equal(r.scheduledTime, '2026-12-15T07:00:00.000+08:00'); // 7am today has passed -> tomorrow
  assert.equal(r.isRecurring, false);

  r = add('add "Team meeting" at 2:30 pm special');
  assert.equal(r.scheduledTime, '2026-12-14T14:30:00.000+08:00');
  assert.equal(r.isSpecial, true);

  r = add('add "Weekly review" at 9:00 am every Monday');
  assert.deepEqual(r.recurrencePattern, { type: 'weekly', dayOfWeek: 'monday' });
  assert.equal(r.scheduledTime, '2026-12-21T09:00:00.000+08:00');

  r = add('add "Monthly report" on first Sunday of every month special');
  assert.deepEqual(r.recurrencePattern, {
    type: 'monthly',
    weekdayOfMonth: { week: 'first', day: 'sunday' }
  });
  assert.equal(r.scheduledTime, '2027-01-03T09:00:00.000+08:00');
  assert.equal(r.usedDefaultTime, true);
  assert.equal(r.isSpecial, true);
});

test('help-text examples (unquoted titles) parse', () => {
  let r = add('add Dentist appointment 2026-12-20 15:00');
  assert.equal(r.title, 'Dentist appointment');
  assert.equal(r.scheduledTime, '2026-12-20T15:00:00.000+08:00');

  r = add('add Buy groceries tomorrow 18:00');
  assert.equal(r.title, 'Buy groceries');
  assert.equal(r.scheduledTime, '2026-12-15T18:00:00.000+08:00');

  r = add('add Gym session 2026-12-19 07:00 weekly');
  assert.deepEqual(r.recurrencePattern, { type: 'weekly', dayOfWeek: 'saturday' });

  r = add('add Team meeting 2026-12-15 09:00 biweekly Monday');
  assert.deepEqual(r.recurrencePattern, { type: 'biweekly', dayOfWeek: 'monday' });
  assert.equal(r.scheduledTime, '2026-12-21T09:00:00.000+08:00');

  r = add('add Salary review 2026-12-30 10:00 monthly');
  assert.deepEqual(r.recurrencePattern, { type: 'monthly', dayOfMonth: 30 });

  r = add('add Baby vaccination 2027-01-05 09:00 monthly first Saturday special');
  assert.deepEqual(r.recurrencePattern, {
    type: 'monthly',
    weekdayOfMonth: { week: 'first', day: 'saturday' }
  });
  assert.equal(r.scheduledTime, '2027-02-06T09:00:00.000+08:00');
  assert.equal(r.isSpecial, true);
});

test('other recurrence wordings', () => {
  assert.deepEqual(add('add Standup every 2 weeks on Monday 9:30').recurrencePattern, {
    type: 'biweekly',
    dayOfWeek: 'monday'
  });
  assert.deepEqual(add('add Rent 15th of every month').recurrencePattern, {
    type: 'monthly',
    dayOfMonth: 15
  });
  assert.deepEqual(add('add Bills monthly on the 1st').recurrencePattern, { type: 'monthly', dayOfMonth: 1 });
  assert.deepEqual(add('add Vitamins daily 8am').recurrencePattern, { type: 'daily' });
  assert.deepEqual(add('add Cleaning every other Friday 6pm').recurrencePattern, {
    type: 'biweekly',
    dayOfWeek: 'friday'
  });
  assert.deepEqual(add('add Review last friday of the month 5pm').recurrencePattern, {
    type: 'monthly',
    weekdayOfMonth: { week: 'last', day: 'friday' }
  });
});

test('dates, times and titles', () => {
  assert.equal(add('add 看牙醫 12/20 3pm').title, '看牙醫');
  assert.equal(add('add 看牙醫 12/20 3pm').scheduledTime, '2026-12-20T15:00:00.000+08:00');
  assert.equal(add('add Party Dec 31 8 pm').scheduledTime, '2026-12-31T20:00:00.000+08:00');
  assert.equal(add('add Trip 1/10 noon').scheduledTime, '2027-01-10T12:00:00.000+08:00'); // past this year -> next year
  assert.equal(add('add Pick up kids at school tomorrow 3 pm').title, 'Pick up kids at school');
  assert.equal(add('add “Call mom” friday 7:30pm').scheduledTime, '2026-12-18T19:30:00.000+08:00');
  assert.equal(add('add Lunch monday 12:00').scheduledTime, '2026-12-21T12:00:00.000+08:00'); // weekday = the coming one
  assert.equal(add('add Lunch next monday 12:00').scheduledTime, '2026-12-28T12:00:00.000+08:00');
  assert.equal(add('add Monday meeting tomorrow 9am').title, 'Monday meeting');
});

test('add rejects bad input with user-facing errors', () => {
  for (const text of [
    'add Something',
    'add "Gym"',
    'add Old thing 2020-01-01 10:00',
    'add X 25:00 tomorrow',
    'add "" tomorrow 3pm'
  ]) {
    assert.throws(
      () => add(text),
      (error) => error.userFacing === true,
      text
    );
  }
});

test('update parsing keeps the case of quoted text', () => {
  const r = parser.parseUpdateCommand('update 2 title "Dentist With Dr. Lin" notes "Bring card"');
  assert.deepEqual(r.identifier, { type: 'displayId', value: 2 });
  assert.deepEqual(r.updates, { title: 'Dentist With Dr. Lin', notes: 'Bring card' });
  assert.equal(r.when, null);

  const t = parser.parseUpdateCommand('update "Gym" to tomorrow 10:00 special');
  assert.deepEqual(t.identifier, { type: 'title', value: 'Gym' });
  assert.equal(t.updates.is_special, true);
  assert.deepEqual(t.when.time, { hour: 10, minute: 0 });

  assert.equal(parser.parseUpdateCommand('update 1 not special').updates.is_special, false);
  assert.equal(parser.parseUpdateCommand('update 1 not recurring').clearRecurrence, true);
  assert.deepEqual(parser.parseUpdateCommand('update 1 recurring weekly').recurrence, { type: 'weekly' });
  assert.throws(() => parser.parseUpdateCommand('update 1 banana'), /couldn't understand/);
  assert.throws(() => parser.parseUpdateCommand('update Gym to 3pm'), /task ID or a title in quotes/);
});

test('resolveUpdateSchedule: time-only update keeps the task date', () => {
  const task = { scheduled_time: '2026-12-20T15:00:00+08:00', is_recurring: false };
  const parsed = parser.parseUpdateCommand('update 1 to 4:30 pm');
  assert.deepEqual(parser.resolveUpdateSchedule(task, parsed, opts), {
    scheduled_time: '2026-12-20T16:30:00.000+08:00'
  });
});

test('resolveUpdateSchedule: making a task recurring and back', () => {
  const task = { scheduled_time: '2026-12-16T08:00:00+08:00', is_recurring: false };
  const weekly = parser.resolveUpdateSchedule(
    task,
    parser.parseUpdateCommand('update 1 recurring weekly'),
    opts
  );
  assert.deepEqual(weekly, {
    is_recurring: true,
    recurrence_pattern: { type: 'weekly', dayOfWeek: 'wednesday' }
  });

  const friday = parser.resolveUpdateSchedule(task, parser.parseUpdateCommand('update 1 every friday'), opts);
  assert.equal(friday.scheduled_time, '2026-12-18T08:00:00.000+08:00');

  const recurringTask = {
    ...task,
    is_recurring: true,
    recurrence_pattern: { type: 'weekly', dayOfWeek: 'wednesday' }
  };
  assert.deepEqual(
    parser.resolveUpdateSchedule(recurringTask, parser.parseUpdateCommand('update 1 not recurring'), opts),
    { is_recurring: false, recurrence_pattern: null }
  );
});

test('resolveUpdateSchedule: moving a weekly task to another day moves the rule', () => {
  const task = {
    scheduled_time: '2026-12-16T08:00:00+08:00',
    is_recurring: true,
    recurrence_pattern: { type: 'weekly', dayOfWeek: 'wednesday' }
  };
  const changes = parser.resolveUpdateSchedule(task, parser.parseUpdateCommand('update 1 to thursday'), opts);
  assert.equal(changes.scheduled_time, '2026-12-17T08:00:00.000+08:00');
  assert.deepEqual(changes.recurrence_pattern, { type: 'weekly', dayOfWeek: 'thursday' });
});

test('resolveUpdateSchedule refuses to move a one-time task into the past', () => {
  const task = { scheduled_time: '2026-12-14T15:00:00+08:00', is_recurring: false };
  assert.throws(
    () => parser.resolveUpdateSchedule(task, parser.parseUpdateCommand('update 1 to 8am'), opts),
    /past/
  );
});

test('delete parsing', () => {
  assert.deepEqual(parser.parseDeleteCommand('delete 3'), { type: 'displayId', value: 3 });
  assert.deepEqual(parser.parseDeleteCommand('delete "Gym session"'), {
    type: 'title',
    value: 'Gym session'
  });
  assert.deepEqual(parser.parseDeleteCommand('delete Gym session'), { type: 'title', value: 'Gym session' });
  assert.deepEqual(parser.parseDeleteCommand('delete 3pm meeting'), { type: 'title', value: '3pm meeting' });
});
