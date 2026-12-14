// Recurrence rules for repeating tasks.
//
// A recurring task is stored as ONE row whose `scheduled_time` is its current
// (next) occurrence. When that occurrence passes, the scheduler rolls the row
// forward to the following occurrence (see reminder-scheduler.advanceRecurringTasks).
// Views (today / week / month) expand occurrences on the fly with
// occurrencesBetween(), so nothing else has to be stored.
//
// Pattern shapes (stored in tasks.recurrence_pattern as JSONB):
//   { type: 'daily' }
//   { type: 'weekly',   dayOfWeek: 'monday' }
//   { type: 'biweekly', dayOfWeek: 'monday' }   // anchored on scheduled_time
//   { type: 'monthly',  dayOfMonth: 15 }        // clamped to short months
//   { type: 'monthly',  weekdayOfMonth: { week: 'first'|'second'|'third'|'fourth'|'last', day: 'sunday' } }
//
// Everything here is pure (moment-timezone only) so it can be unit tested.

import moment from 'moment-timezone';

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const WEEK_ORDINALS = ['first', 'second', 'third', 'fourth', 'last'];
const TYPES = ['daily', 'weekly', 'biweekly', 'monthly'];

// Safety cap for day-by-day scans (a monthly rule always matches within ~62 days).
const MAX_SCAN_DAYS = 400;

function capitalize(word) {
  return word ? word.charAt(0).toUpperCase() + word.slice(1) : word;
}

function ordinalSuffix(n) {
  if (n % 100 >= 11 && n % 100 <= 13) return 'th';
  switch (n % 10) {
    case 1:
      return 'st';
    case 2:
      return 'nd';
    case 3:
      return 'rd';
    default:
      return 'th';
  }
}

// Accepts a pattern as an object, a JSON string (rows written by older
// versions of the bot stored a string in the JSONB column) or null.
// When `anchor` (a moment) is given, missing day information is filled from it.
function normalizePattern(value, anchor) {
  if (value === null || value === undefined || value === '') return null;

  let pattern = value;
  if (typeof value === 'string') {
    try {
      pattern = JSON.parse(value);
    } catch (error) {
      throw new Error('recurrence_pattern must be valid JSON', { cause: error });
    }
    // A double-encoded string ("\"{...}\"") from the old code path.
    if (typeof pattern === 'string') return normalizePattern(pattern, anchor);
  }

  if (!pattern || typeof pattern !== 'object' || !TYPES.includes(pattern.type)) {
    throw new Error(`Unsupported recurrence pattern: ${JSON.stringify(value)}`);
  }

  const result = { type: pattern.type };

  if (pattern.type === 'weekly' || pattern.type === 'biweekly') {
    let day = pattern.dayOfWeek ? String(pattern.dayOfWeek).toLowerCase() : null;
    if (!day && anchor) day = WEEKDAYS[anchor.day()];
    if (day && !WEEKDAYS.includes(day)) throw new Error(`Invalid day of week: ${pattern.dayOfWeek}`);
    if (day) result.dayOfWeek = day;
  }

  if (pattern.type === 'monthly') {
    if (pattern.weekdayOfMonth) {
      const week = String(pattern.weekdayOfMonth.week || '').toLowerCase();
      const day = String(pattern.weekdayOfMonth.day || '').toLowerCase();
      if (!WEEK_ORDINALS.includes(week) || !WEEKDAYS.includes(day)) {
        throw new Error('Invalid monthly weekday pattern');
      }
      result.weekdayOfMonth = { week, day };
    } else if (pattern.dayOfMonth !== undefined && pattern.dayOfMonth !== null) {
      const dom = Number(pattern.dayOfMonth);
      if (!Number.isInteger(dom) || dom < 1 || dom > 31) throw new Error('Invalid day of month');
      result.dayOfMonth = dom;
    } else if (anchor) {
      result.dayOfMonth = anchor.date();
    }
  }

  return result;
}

// Is the calendar day of moment `m` one on which the pattern fires?
// (Biweekly parity is handled by the callers, which step from an anchor.)
function matchesDay(pattern, m) {
  switch (pattern.type) {
    case 'daily':
      return true;
    case 'weekly':
    case 'biweekly':
      return !pattern.dayOfWeek || WEEKDAYS[m.day()] === pattern.dayOfWeek;
    case 'monthly':
      if (pattern.weekdayOfMonth) {
        const { week, day } = pattern.weekdayOfMonth;
        if (WEEKDAYS[m.day()] !== day) return false;
        if (week === 'last') return m.date() + 7 > m.daysInMonth();
        return Math.ceil(m.date() / 7) === WEEK_ORDINALS.indexOf(week) + 1;
      }
      if (pattern.dayOfMonth) {
        return m.date() === Math.min(pattern.dayOfMonth, m.daysInMonth());
      }
      return true;
    default:
      return false;
  }
}

function atTime(day, time) {
  return day.clone().hour(time.hour).minute(time.minute).second(0).millisecond(0);
}

// First moment >= `from` that falls on a matching day, at `time` ({hour, minute}).
function firstOnOrAfter(pattern, from, time) {
  const startDay = from.clone().startOf('day');
  for (let i = 0; i < MAX_SCAN_DAYS; i++) {
    const candidate = atTime(startDay.clone().add(i, 'days'), time);
    if (!candidate.isBefore(from) && matchesDay(pattern, candidate)) return candidate;
  }
  throw new Error('Could not find a date matching the recurrence pattern');
}

// The occurrence that follows `current` (itself an occurrence).
function nextAfter(pattern, current) {
  const time = { hour: current.hour(), minute: current.minute() };
  if (pattern.type === 'biweekly') return current.clone().add(2, 'weeks');
  if (pattern.type === 'weekly' && pattern.dayOfWeek === WEEKDAYS[current.day()]) {
    return current.clone().add(1, 'week');
  }
  return firstOnOrAfter(pattern, current.clone().add(1, 'day').startOf('day'), time);
}

// First occurrence of `task` (scheduled_time = an occurrence, pattern = rule)
// at or after `from`. Returns a moment in `timezone`.
function nextOnOrAfter(task, from, timezone) {
  const anchor = moment.tz(task.scheduled_time, timezone);
  const pattern = normalizePattern(task.recurrence_pattern, anchor);
  const target = moment.tz(from, timezone);
  if (!pattern || !anchor.isBefore(target)) return anchor;

  if (pattern.type === 'biweekly') {
    const periods = Math.floor(target.diff(anchor, 'days') / 14);
    const current = anchor.clone().add(periods * 2, 'weeks');
    while (current.isBefore(target)) current.add(2, 'weeks');
    return current;
  }
  return firstOnOrAfter(pattern, target, { hour: anchor.hour(), minute: anchor.minute() });
}

// All occurrences of a recurring task within [start, end], as moments.
function occurrencesBetween(task, start, end, timezone, limit = 100) {
  const pattern = normalizePattern(task.recurrence_pattern, moment.tz(task.scheduled_time, timezone));
  const endM = moment.tz(end, timezone);
  const results = [];
  if (!pattern) return results;

  let current = nextOnOrAfter(task, start, timezone);
  while (!current.isAfter(endM) && results.length < limit) {
    results.push(current.clone());
    current = nextAfter(pattern, current);
  }
  return results;
}

function describePattern(value) {
  let pattern;
  try {
    pattern = normalizePattern(value);
  } catch (e) {
    return 'Recurring';
  }
  if (!pattern) return '';
  switch (pattern.type) {
    case 'daily':
      return 'Every day';
    case 'weekly':
      return pattern.dayOfWeek ? `Every ${capitalize(pattern.dayOfWeek)}` : 'Weekly';
    case 'biweekly':
      return pattern.dayOfWeek ? `Every 2 weeks on ${capitalize(pattern.dayOfWeek)}` : 'Every 2 weeks';
    case 'monthly':
      if (pattern.weekdayOfMonth) {
        return `Monthly on the ${pattern.weekdayOfMonth.week} ${capitalize(pattern.weekdayOfMonth.day)}`;
      }
      if (pattern.dayOfMonth) {
        return `Monthly on the ${pattern.dayOfMonth}${ordinalSuffix(pattern.dayOfMonth)}`;
      }
      return 'Monthly';
    default:
      return 'Recurring';
  }
}

export {
  WEEKDAYS,
  WEEK_ORDINALS,
  normalizePattern,
  matchesDay,
  firstOnOrAfter,
  nextAfter,
  nextOnOrAfter,
  occurrencesBetween,
  describePattern,
  ordinalSuffix,
  capitalize
};
export default {
  WEEKDAYS,
  WEEK_ORDINALS,
  normalizePattern,
  matchesDay,
  firstOnOrAfter,
  nextAfter,
  nextOnOrAfter,
  occurrencesBetween,
  describePattern,
  ordinalSuffix,
  capitalize
};
