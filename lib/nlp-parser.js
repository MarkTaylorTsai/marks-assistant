// Parser for the bot's text commands.
//
//   add <title> [date] [time] [recurrence] [special]
//   update <id | "title"> [to] [date] [time] [recurrence] [special | not special]
//          [title "..."] [description "..."] [notes "..."] [not recurring]
//   delete <id | "title" | title>
//
// The title may be quoted ("..." / “...” / 「...」) or unquoted; when unquoted,
// the title is everything before the schedule words. Pieces of the schedule
// can come in any order, and "at" / "on" / "the" are optional, so both
//   add Dentist 2025-09-20 15:00
//   add "Gym" at 7:00 am every Monday
// work. Pure functions only (moment-timezone), so this module is unit tested.

import moment from 'moment-timezone';
import recurrence from './recurrence.js';

const DEFAULT_TIMEZONE = 'Asia/Taipei';
const DEFAULT_TIME = { hour: 9, minute: 0 };
const MAX_MESSAGE_LENGTH = 1000;
const MAX_TITLE_LENGTH = 200;

const WEEKDAY_ALIASES = {
  sunday: 'sunday',
  sun: 'sunday',
  monday: 'monday',
  mon: 'monday',
  tuesday: 'tuesday',
  tue: 'tuesday',
  tues: 'tuesday',
  wednesday: 'wednesday',
  wed: 'wednesday',
  thursday: 'thursday',
  thu: 'thursday',
  thur: 'thursday',
  thurs: 'thursday',
  friday: 'friday',
  fri: 'friday',
  saturday: 'saturday',
  sat: 'saturday'
};

const WEEK_ORDINAL_ALIASES = {
  first: 'first',
  '1st': 'first',
  second: 'second',
  '2nd': 'second',
  third: 'third',
  '3rd': 'third',
  fourth: 'fourth',
  '4th': 'fourth',
  last: 'last'
};

const MONTHS = {
  january: 0,
  jan: 0,
  february: 1,
  feb: 1,
  march: 2,
  mar: 2,
  april: 3,
  apr: 3,
  may: 4,
  june: 5,
  jun: 5,
  july: 6,
  jul: 6,
  august: 7,
  aug: 7,
  september: 8,
  sep: 8,
  sept: 8,
  october: 9,
  oct: 9,
  november: 10,
  nov: 10,
  december: 11,
  dec: 11
};

// Words that only glue the phrase together.
const FILLER = new Set(['at', 'on', 'the', '@', 'to']);

const QUOTE_PAIRS = [
  ['"', '"'],
  ['“', '”'],
  ['「', '」'],
  ['『', '』'],
  ["'", "'"]
];

function parseError(message) {
  const error = new Error(message);
  error.userFacing = true;
  return error;
}

function resolveOptions(opts = {}) {
  const timezone = opts.timezone || process.env.TIMEZONE || DEFAULT_TIMEZONE;
  const now = opts.now ? moment.tz(opts.now, timezone) : moment.tz(timezone);
  return { timezone, now };
}

// ---------------------------------------------------------------------------
// Tokenizing

// Returns { quoted: string|null, rest: string } for text that may start with a quoted title.
function takeLeadingQuoted(text) {
  const trimmed = text.trim();
  for (const [open, close] of QUOTE_PAIRS) {
    if (trimmed.startsWith(open)) {
      const end = trimmed.indexOf(close, open.length);
      if (end > 0) {
        return {
          quoted: trimmed.slice(open.length, end).trim(),
          rest: trimmed.slice(end + close.length).trim()
        };
      }
    }
  }
  return { quoted: null, rest: trimmed };
}

function tokenize(text) {
  const raw = text.split(/\s+/).filter(Boolean);
  const tokens = [];
  for (let i = 0; i < raw.length; i++) {
    const token = raw[i];
    const next = raw[i + 1] ? raw[i + 1].toLowerCase().replace(/[.,]/g, '') : '';
    // "7:00 am" / "7 p.m." -> one token
    if (/^\d{1,2}(:\d{2})?$/.test(token) && (next === 'am' || next === 'pm')) {
      tokens.push(token + next);
      i++;
      continue;
    }
    tokens.push(token);
  }
  return tokens;
}

function norm(token) {
  return token.toLowerCase().replace(/[,，。!！.]+$/, '');
}

// ---------------------------------------------------------------------------
// Single pieces

function parseTimeToken(token) {
  const t = token.toLowerCase().replace(/\./g, '');
  if (t === 'noon') return { hour: 12, minute: 0 };
  if (t === 'midnight') return { hour: 0, minute: 0 };

  let match = t.match(/^(\d{1,2}):(\d{2})$/);
  if (match) {
    const hour = Number(match[1]);
    const minute = Number(match[2]);
    if (hour > 23 || minute > 59) throw parseError(`Invalid time: ${token}`);
    return { hour, minute };
  }

  match = t.match(/^(\d{1,2})(?::(\d{2}))?(am|pm)$/);
  if (match) {
    let hour = Number(match[1]);
    const minute = match[2] ? Number(match[2]) : 0;
    if (hour < 1 || hour > 12 || minute > 59) throw parseError(`Invalid time: ${token}`);
    if (match[3] === 'pm' && hour !== 12) hour += 12;
    if (match[3] === 'am' && hour === 12) hour = 0;
    return { hour, minute };
  }
  return null;
}

function parseDayOrdinal(token) {
  const match = /^(\d{1,2})(st|nd|rd|th)?$/.exec(token || '');
  if (!match) return null;
  const day = Number(match[1]);
  return day >= 1 && day <= 31 ? day : null;
}

// "first sunday" or "15th" (only meaningful next to monthly / of every month)
function matchMonthlyDetail(words, i) {
  const ordinal = WEEK_ORDINAL_ALIASES[words[i]];
  const day = WEEKDAY_ALIASES[words[i + 1]];
  if (ordinal && day) {
    return { pattern: { type: 'monthly', weekdayOfMonth: { week: ordinal, day } }, length: 2 };
  }
  const dom = parseDayOrdinal(words[i]);
  if (dom && !WEEKDAY_ALIASES[words[i + 1]]) {
    return { pattern: { type: 'monthly', dayOfMonth: dom }, length: 1 };
  }
  return null;
}

// Recurrence phrases. Returns { pattern, length } or null.
function matchRecurrence(words, i) {
  const w = (k) => words[i + k];
  const weekday = (k) => WEEKDAY_ALIASES[w(k)];

  // daily / every day / everyday
  if (w(0) === 'daily' || w(0) === 'everyday') return { pattern: { type: 'daily' }, length: 1 };
  if (w(0) === 'every' && w(1) === 'day') return { pattern: { type: 'daily' }, length: 2 };

  // weekly [monday]
  if (w(0) === 'weekly') {
    if (weekday(1)) return { pattern: { type: 'weekly', dayOfWeek: weekday(1) }, length: 2 };
    return { pattern: { type: 'weekly' }, length: 1 };
  }

  // biweekly [monday]
  if (w(0) === 'biweekly' || w(0) === 'fortnightly') {
    if (weekday(1)) return { pattern: { type: 'biweekly', dayOfWeek: weekday(1) }, length: 2 };
    return { pattern: { type: 'biweekly' }, length: 1 };
  }

  if (w(0) === 'every') {
    // every monday
    if (weekday(1)) return { pattern: { type: 'weekly', dayOfWeek: weekday(1) }, length: 2 };
    // every week [monday]
    if (w(1) === 'week') {
      if (weekday(2)) return { pattern: { type: 'weekly', dayOfWeek: weekday(2) }, length: 3 };
      return { pattern: { type: 'weekly' }, length: 2 };
    }
    // every other monday / every other week [monday]
    if (w(1) === 'other') {
      if (weekday(2)) return { pattern: { type: 'biweekly', dayOfWeek: weekday(2) }, length: 3 };
      if (w(2) === 'week') {
        if (weekday(3)) return { pattern: { type: 'biweekly', dayOfWeek: weekday(3) }, length: 4 };
        return { pattern: { type: 'biweekly' }, length: 3 };
      }
    }
    // every 2 weeks [monday]
    if ((w(1) === '2' || w(1) === 'two') && (w(2) === 'weeks' || w(2) === 'week')) {
      if (weekday(3)) return { pattern: { type: 'biweekly', dayOfWeek: weekday(3) }, length: 4 };
      return { pattern: { type: 'biweekly' }, length: 3 };
    }
    // every month [15th | first sunday]
    if (w(1) === 'month') {
      const tail = matchMonthlyDetail(words, i + 2);
      if (tail) return { pattern: tail.pattern, length: 2 + tail.length };
      return { pattern: { type: 'monthly' }, length: 2 };
    }
  }

  // monthly [15th | first sunday]
  if (w(0) === 'monthly') {
    const tail = matchMonthlyDetail(words, i + 1);
    if (tail) return { pattern: tail.pattern, length: 1 + tail.length };
    return { pattern: { type: 'monthly' }, length: 1 };
  }

  // first sunday of every month / first sunday monthly / 15th of every month / 15th monthly
  const detail = matchMonthlyDetail(words, i);
  if (detail) {
    const after = i + detail.length;
    if (words[after] === 'monthly') return { pattern: detail.pattern, length: detail.length + 1 };
    if ((words[after] === 'every' || words[after] === 'each') && words[after + 1] === 'month') {
      return { pattern: detail.pattern, length: detail.length + 2 };
    }
    if (words[after] === 'of') {
      if ((words[after + 1] === 'every' || words[after + 1] === 'each') && words[after + 2] === 'month') {
        return { pattern: detail.pattern, length: detail.length + 3 };
      }
      if (words[after + 1] === 'month') {
        // "of the month" ("the" is dropped as filler)
        return { pattern: detail.pattern, length: detail.length + 2 };
      }
    }
  }
  return null;
}

function matchDate(words, i) {
  const w = words[i];
  if (w === 'today' || w === 'tonight') return { date: { kind: 'today' }, length: 1 };
  if (w === 'tomorrow' || w === 'tmr' || w === 'tmrw') return { date: { kind: 'tomorrow' }, length: 1 };

  let match = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(w);
  if (match) {
    return {
      date: {
        kind: 'absolute',
        year: Number(match[1]),
        month: Number(match[2]) - 1,
        day: Number(match[3]),
        raw: w
      },
      length: 1
    };
  }
  match = /^(\d{1,2})\/(\d{1,2})$/.exec(w);
  if (match) {
    return {
      date: { kind: 'monthDay', month: Number(match[1]) - 1, day: Number(match[2]), raw: w },
      length: 1
    };
  }
  if (MONTHS[w] !== undefined && parseDayOrdinal(words[i + 1])) {
    return {
      date: {
        kind: 'monthDay',
        month: MONTHS[w],
        day: parseDayOrdinal(words[i + 1]),
        raw: `${w} ${words[i + 1]}`
      },
      length: 2
    };
  }
  if (w === 'next' && WEEKDAY_ALIASES[words[i + 1]]) {
    return { date: { kind: 'weekday', day: WEEKDAY_ALIASES[words[i + 1]], next: true }, length: 2 };
  }
  if (WEEKDAY_ALIASES[w]) {
    return { date: { kind: 'weekday', day: WEEKDAY_ALIASES[w], next: false }, length: 1 };
  }
  return null;
}

// Parses a schedule phrase. Every word must be understood, otherwise null.
// Returns { date, time, recurrence, special, clearRecurrence }.
// `allowFlags` enables the update-only words (not special / not recurring / recurring).
function parseSchedule(tokens, { allowFlags = false } = {}) {
  const words = tokens.map(norm).filter((word) => word && !FILLER.has(word));
  const result = { date: null, time: null, recurrence: null, special: undefined, clearRecurrence: false };
  let found = false;

  for (let i = 0; i < words.length;) {
    const word = words[i];

    if (word === 'special' || word === '⭐') {
      if (result.special !== undefined) return null;
      result.special = true;
      i++;
      continue;
    }
    if (allowFlags && word === 'not' && words[i + 1] === 'special') {
      if (result.special !== undefined) return null;
      result.special = false;
      i += 2;
      continue;
    }
    if (
      allowFlags &&
      ((word === 'not' && words[i + 1] === 'recurring') || word === 'once' || word === 'one-time')
    ) {
      result.clearRecurrence = true;
      i += word === 'not' ? 2 : 1;
      found = true;
      continue;
    }
    if (allowFlags && word === 'recurring') {
      // "update 1 recurring weekly" - the word itself carries no meaning
      i++;
      continue;
    }

    const rec = matchRecurrence(words, i);
    if (rec) {
      if (result.recurrence) return null;
      result.recurrence = rec.pattern;
      i += rec.length;
      found = true;
      continue;
    }

    const time = parseTimeToken(word);
    if (time) {
      if (result.time) return null;
      result.time = time;
      i++;
      found = true;
      continue;
    }

    const date = matchDate(words, i);
    if (date) {
      if (result.date) return null;
      result.date = date.date;
      i += date.length;
      found = true;
      continue;
    }

    return null;
  }

  if (!found && result.special === undefined) return null;
  return result;
}

// ---------------------------------------------------------------------------
// Turning a parsed phrase into a concrete time

function resolveDate(date, now, timezone) {
  const today = now.clone().startOf('day');
  switch (date.kind) {
    case 'today':
      return today;
    case 'tomorrow':
      return today.add(1, 'day');
    case 'absolute': {
      const m = moment.tz({ year: date.year, month: date.month, day: date.day }, timezone);
      if (!m.isValid() || m.month() !== date.month) throw parseError(`Invalid date: ${date.raw}`);
      return m;
    }
    case 'monthDay': {
      let m = moment.tz({ year: today.year(), month: date.month, day: date.day }, timezone);
      if (!m.isValid() || m.month() !== date.month) throw parseError(`Invalid date: ${date.raw}`);
      if (m.isBefore(today)) {
        m = moment.tz({ year: today.year() + 1, month: date.month, day: date.day }, timezone);
      }
      return m;
    }
    case 'weekday': {
      const target = recurrence.WEEKDAYS.indexOf(date.day);
      let daysToAdd = target - today.day();
      if (daysToAdd <= 0) daysToAdd += 7; // the coming one, never today
      if (date.next) daysToAdd += 7; // "next monday" = the one after that
      return today.add(daysToAdd, 'days');
    }
    default:
      throw parseError('Invalid date');
  }
}

function setTime(day, time) {
  return day.clone().hour(time.hour).minute(time.minute).second(0).millisecond(0);
}

function formatIso(m) {
  return m.format('YYYY-MM-DDTHH:mm:ss.SSSZ');
}

// Concrete start time for a new task from a parsed schedule phrase.
function resolveNewSchedule(schedule, now, timezone) {
  const time = schedule.time || DEFAULT_TIME;
  let start = null;
  let pattern = null;

  if (schedule.date) {
    start = setTime(resolveDate(schedule.date, now, timezone), time);
  } else if (!schedule.recurrence) {
    // Time only: the next time the clock shows it.
    start = setTime(now.clone().startOf('day'), time);
    if (!start.isAfter(now)) start.add(1, 'day');
  }

  if (schedule.recurrence) {
    pattern = recurrence.normalizePattern(schedule.recurrence, start || now);
    const from = start && start.isAfter(now) ? start : now;
    start = recurrence.firstOnOrAfter(pattern, from, time);
  }

  return { start, pattern };
}

// ---------------------------------------------------------------------------
// Commands

function checkMessage(message) {
  if (!message || typeof message !== 'string') throw parseError('Message must be a non-empty string');
  const text = message.trim();
  if (text.length > MAX_MESSAGE_LENGTH) {
    throw parseError(`Message too long. Please keep commands under ${MAX_MESSAGE_LENGTH} characters.`);
  }
  return text;
}

function checkTitle(title) {
  if (!title || !title.trim()) throw parseError('Task title cannot be empty');
  if (title.length > MAX_TITLE_LENGTH)
    throw parseError(`Task title must be ${MAX_TITLE_LENGTH} characters or less`);
  return title.trim();
}

const ADD_USAGE =
  'Format: add {task title} [date] [time] [repeat] [special]\n' +
  'e.g. add Dentist tomorrow 3pm, add "Gym" at 7:00 am every Monday';

function parseAddCommand(message, opts) {
  const { timezone, now } = resolveOptions(opts);
  const text = checkMessage(message);
  const match = /^add\s+([\s\S]+)$/i.exec(text);
  if (!match) throw parseError(`What should I add?\n${ADD_USAGE}`);

  const { quoted, rest } = takeLeadingQuoted(match[1]);
  let title;
  let schedule = null;

  if (quoted !== null) {
    title = quoted;
    if (rest) {
      schedule = parseSchedule(tokenize(rest));
      if (!schedule) throw parseError(`I couldn't understand the date/time "${rest}".\n${ADD_USAGE}`);
    }
  } else {
    // Title = the shortest prefix after which the remaining words form a valid schedule.
    const tokens = tokenize(rest);
    for (let split = 1; split < tokens.length; split++) {
      const candidate = parseSchedule(tokens.slice(split));
      if (candidate) {
        title = tokens.slice(0, split).join(' ');
        schedule = candidate;
        break;
      }
    }
    if (!schedule) throw parseError(`I couldn't find a date or time in that command.\n${ADD_USAGE}`);
  }

  title = checkTitle(title);
  if (!schedule || (!schedule.date && !schedule.time && !schedule.recurrence)) {
    throw parseError(`Please give a date, time or repeat rule.\n${ADD_USAGE}`);
  }

  const { start, pattern } = resolveNewSchedule(schedule, now, timezone);
  const result = {
    title,
    scheduledTime: formatIso(start),
    recurrencePattern: pattern,
    isRecurring: !!pattern,
    isSpecial: schedule.special === true,
    usedDefaultTime: !schedule.time
  };
  validateTaskData(result, { timezone, now });
  return result;
}

// Accepts `<command> 3 ...` or `<command> "Gym" ...`
function parseIdentifier(command, text) {
  const match = new RegExp(`^${command}\\s+([\\s\\S]+)$`, 'i').exec(text);
  if (!match) throw parseError(`Which task? e.g. ${command} 1 or ${command} "Gym"`);
  const body = match[1].trim();

  const { quoted, rest } = takeLeadingQuoted(body);
  if (quoted !== null) {
    return { identifier: { type: 'title', value: checkTitle(quoted) }, rest };
  }
  const idMatch = /^#?(\d+)(?=\s|$)([\s\S]*)$/.exec(body);
  if (idMatch) {
    const id = Number(idMatch[1]);
    if (id < 1) throw parseError('Task ID must be a positive number');
    return { identifier: { type: 'displayId', value: id }, rest: idMatch[2].trim() };
  }
  return { identifier: null, rest: body };
}

function parseDeleteCommand(message) {
  const text = checkMessage(message);
  const { identifier, rest } = parseIdentifier('delete', text);
  if (identifier) {
    if (rest) throw parseError(`Unexpected text after the task: "${rest}"`);
    return identifier;
  }
  // Unquoted title: delete Gym session
  return { type: 'title', value: checkTitle(rest) };
}

const UPDATE_USAGE =
  'e.g. update 1 to 3pm, update "Gym" to tomorrow 10:00, ' +
  'update 1 title "New name", update 1 special, update 1 not recurring';

function parseUpdateCommand(message) {
  const text = checkMessage(message);
  const { identifier, rest } = parseIdentifier('update', text);
  if (!identifier) {
    throw parseError(
      'Please give a task ID or a title in quotes, e.g. update 1 to 3pm or update "Gym session" to 8am'
    );
  }

  const updates = {};

  // Quoted text fields keep their original case.
  const fieldRegex = /\b(title|description|desc|notes?)\s*[:=]?\s*(?:"([^"]*)"|“([^”]*)”|「([^」]*)」)/gi;
  const remaining = rest
    .replace(fieldRegex, (all, field, a, b, c) => {
      const value = (a ?? b ?? c ?? '').trim();
      const key = field.toLowerCase();
      if (key === 'title') updates.title = checkTitle(value);
      else if (key === 'description' || key === 'desc') updates.description = value || null;
      else updates.notes = value || null;
      return ' ';
    })
    .trim();

  let schedule = null;
  if (remaining) {
    schedule = parseSchedule(tokenize(remaining), { allowFlags: true });
    if (!schedule) throw parseError(`I couldn't understand "${remaining}".\n${UPDATE_USAGE}`);
    if (schedule.special !== undefined) updates.is_special = schedule.special;
  }

  const hasWhen = !!(schedule && (schedule.date || schedule.time));
  const result = {
    identifier,
    updates,
    when: hasWhen ? { date: schedule.date, time: schedule.time } : null,
    recurrence: schedule ? schedule.recurrence : null,
    clearRecurrence: !!(schedule && schedule.clearRecurrence)
  };

  if (!Object.keys(updates).length && !result.when && !result.recurrence && !result.clearRecurrence) {
    throw parseError(`What should I change? ${UPDATE_USAGE}`);
  }
  return result;
}

// Applies the schedule part of a parsed update to an existing task row.
// Returns the DB fields to change (scheduled_time / is_recurring / recurrence_pattern).
function resolveUpdateSchedule(task, parsed, opts) {
  if (!parsed.when && !parsed.recurrence && !parsed.clearRecurrence) return {};

  const { timezone, now } = resolveOptions(opts);
  const changes = {};
  const current = moment.tz(task.scheduled_time, timezone);
  let pattern = null;
  if (task.is_recurring) {
    try {
      pattern = recurrence.normalizePattern(task.recurrence_pattern, current);
    } catch (e) {
      pattern = null;
    }
  }

  let start = current.clone();
  if (parsed.when) {
    const day = parsed.when.date
      ? resolveDate(parsed.when.date, now, timezone)
      : current.clone().startOf('day');
    const time = parsed.when.time || { hour: current.hour(), minute: current.minute() };
    start = setTime(day, time);
  }

  if (parsed.clearRecurrence) {
    pattern = null;
    changes.is_recurring = false;
    changes.recurrence_pattern = null;
  } else if (parsed.recurrence) {
    pattern = recurrence.normalizePattern(parsed.recurrence, start);
  } else if (pattern && parsed.when && parsed.when.date && !recurrence.matchesDay(pattern, start)) {
    // Moving a repeating task to another day moves the rule with it.
    if (pattern.dayOfWeek) pattern = { ...pattern, dayOfWeek: recurrence.WEEKDAYS[start.day()] };
    else if (pattern.dayOfMonth) pattern = { ...pattern, dayOfMonth: start.date() };
  }

  if (pattern) {
    const from = start.isBefore(now) ? now : start;
    start = recurrence.firstOnOrAfter(pattern, from, { hour: start.hour(), minute: start.minute() });
    changes.is_recurring = true;
    changes.recurrence_pattern = pattern;
  } else if (start.isBefore(now)) {
    throw parseError('Cannot schedule tasks in the past');
  }

  if (!start.isSame(current)) changes.scheduled_time = formatIso(start);
  return changes;
}

function validateTaskData(taskData, opts) {
  const { timezone, now } = resolveOptions(opts);
  checkTitle(taskData.title);
  if (!taskData.scheduledTime) throw parseError('Please specify a time for the task');
  const scheduled = moment.tz(taskData.scheduledTime, timezone);
  if (!scheduled.isValid()) throw parseError('Invalid scheduled time format');
  if (!taskData.isRecurring && scheduled.isBefore(now)) throw parseError('Cannot schedule tasks in the past');
  return true;
}

export {
  parseAddCommand,
  parseUpdateCommand,
  parseDeleteCommand,
  resolveUpdateSchedule,
  validateTaskData,
  parseSchedule,
  parseTimeToken,
  tokenize
};
export default {
  parseAddCommand,
  parseUpdateCommand,
  parseDeleteCommand,
  resolveUpdateSchedule,
  validateTaskData,
  parseSchedule,
  parseTimeToken,
  tokenize
};
