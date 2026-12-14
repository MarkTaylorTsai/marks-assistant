// Turns task rows into what the user sees: the numbered "upcoming" list and
// the occurrences inside a date range (today / week / month), with recurring
// tasks expanded. Pure functions so they can be unit tested.
//
// Display IDs ("1", "2", ...) always come from the upcoming list, so the
// number shown next to a task in any view is the one `update N` / `delete N`
// acts on.

import moment from 'moment-timezone';
import recurrence from './recurrence.js';

function isRecurring(task) {
  return !!(task.is_recurring && task.recurrence_pattern);
}

// The occurrence of `task` to show in the upcoming list (from the start of today).
function upcomingTime(task, now, timezone) {
  const startOfToday = moment.tz(now, timezone).startOf('day');
  if (isRecurring(task)) {
    try {
      return recurrence.nextOnOrAfter(task, startOfToday, timezone);
    } catch (e) {
      return moment.tz(task.scheduled_time, timezone);
    }
  }
  const time = moment.tz(task.scheduled_time, timezone);
  return time.isBefore(startOfToday) ? null : time;
}

// [{ task, time (ISO), displayId }] sorted by time.
function buildUpcoming(tasks, now, timezone) {
  return tasks
    .filter((task) => task.is_active !== false)
    .map((task) => ({ task, time: upcomingTime(task, now, timezone) }))
    .filter((item) => item.time)
    .sort((a, b) => a.time.valueOf() - b.time.valueOf() || String(a.task.id).localeCompare(String(b.task.id)))
    .map((item, index) => ({ task: item.task, time: item.time.toISOString(), displayId: index + 1 }));
}

// Occurrences within [start, end] as [{ task, time (ISO), displayId }], sorted.
function occurrencesInRange(tasks, start, end, timezone, upcoming) {
  const ids = new Map((upcoming || []).map((item) => [item.task.id, item.displayId]));
  const startM = moment.tz(start, timezone);
  const endM = moment.tz(end, timezone);
  const items = [];

  for (const task of tasks) {
    if (task.is_active === false) continue;
    if (isRecurring(task)) {
      let times;
      try {
        times = recurrence.occurrencesBetween(task, startM, endM, timezone);
      } catch {
        times = []; // a malformed pattern hides the task instead of breaking the view
      }
      for (const time of times) items.push({ task, time });
    } else {
      const time = moment.tz(task.scheduled_time, timezone);
      if (!time.isBefore(startM) && !time.isAfter(endM)) items.push({ task, time });
    }
  }

  return items
    .sort((a, b) => a.time.valueOf() - b.time.valueOf())
    .map((item) => ({
      task: item.task,
      time: item.time.toISOString(),
      displayId: ids.get(item.task.id) || null
    }));
}

function rangeFor(view, now, timezone) {
  const m = moment.tz(now, timezone);
  switch (view) {
    case 'today':
      return { start: m.clone().startOf('day'), end: m.clone().endOf('day') };
    case 'tomorrow':
      return { start: m.clone().add(1, 'day').startOf('day'), end: m.clone().add(1, 'day').endOf('day') };
    case 'week':
      return { start: m.clone().startOf('week'), end: m.clone().endOf('week') };
    case 'month':
      return { start: m.clone().startOf('month'), end: m.clone().endOf('month') };
    default:
      throw new Error(`Unknown view: ${view}`);
  }
}

export { buildUpcoming, occurrencesInRange, rangeFor, upcomingTime };
export default { buildUpcoming, occurrencesInRange, rangeFor, upcomingTime };
