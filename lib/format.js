// Text formatting for LINE messages. Pure functions so they can be unit tested.

import moment from 'moment-timezone';
import recurrence from './recurrence.js';

// LINE text messages are limited to 5000 characters.
const MAX_TEXT_LENGTH = 5000;

function truncate(text, max = MAX_TEXT_LENGTH) {
  if (text.length <= max) return text;
  const suffix = '\n…(truncated)';
  return text.slice(0, max - suffix.length) + suffix;
}

function formatDateTime(iso, timezone, now) {
  const date = moment.tz(iso, timezone);
  const today = moment.tz(now || undefined, timezone).startOf('day');
  const day = date.clone().startOf('day');
  const time = date.format('h:mm A');

  if (day.isSame(today)) return `Today at ${time}`;
  if (day.isSame(today.clone().add(1, 'day'))) return `Tomorrow at ${time}`;
  if (day.year() !== today.year()) return date.format('ddd, MMM D YYYY, h:mm A');
  return date.format('ddd, MMM D, h:mm A');
}

function taskBadges(task) {
  return `${task.is_special ? ' ⭐' : ''}${task.is_recurring ? ' 🔄' : ''}`;
}

// items: [{ task, time, displayId }] from task-views
function formatTaskList(items, title, timezone, now) {
  if (!items.length) return `${title}\n\nNo tasks found.`;
  const lines = items.map((item) => {
    const id = item.displayId ? `[${item.displayId}] ` : '';
    let line = `${id}${item.task.title} - ${formatDateTime(item.time, timezone, now)}${taskBadges(item.task)}`;
    if (item.task.is_recurring) line += `\n    ${recurrence.describePattern(item.task.recurrence_pattern)}`;
    return line;
  });
  return truncate(`${title}\n\n${lines.join('\n')}\n\n💡 Use the number in [ ] with update / delete.`);
}

function formatTaskIds(items) {
  if (!items.length) return '🆔 Task IDs\n\nNo upcoming tasks.';
  const lines = items.map((item) => `${item.displayId} - ${item.task.title}`);
  return truncate(
    `🆔 Task IDs (${items.length} tasks)\n\n${lines.join('\n')}\n\n` +
      '💡 Use these numbers with update / delete, e.g. update 1 to 3pm'
  );
}

function formatReminder(task, reminderType, timezone, now) {
  const when = formatDateTime(task.scheduled_time, timezone, now);
  const minutes = Math.max(0, Math.round(moment(task.scheduled_time).diff(moment(now), 'minutes', true)));
  let message;

  switch (reminderType) {
    case 'hourly':
      message = `⏰ Reminder: ${task.title} starts in ${minutes} min`;
      break;
    case 'special_day_before':
      message = `⭐ Special Reminder: ${task.title} is tomorrow!`;
      break;
    case 'special_day_of':
      message = `⭐ Special Task Today: ${task.title}`;
      break;
    default:
      message = `🔔 Reminder: ${task.title}`;
  }

  message += `\n\n📅 ${when}`;
  if (task.description) message += `\n📝 ${task.description}`;
  if (task.notes) message += `\n💭 Note: ${task.notes}`;
  if (task.is_recurring) message += `\n🔄 ${recurrence.describePattern(task.recurrence_pattern)}`;
  return truncate(message);
}

const HELP_TEXT = `🤖 Mark's Assistant - Commands

📅 View tasks
• today / tomorrow / week / month
• list - all upcoming tasks (numbered)
• ids - just the numbers and titles

➕ Add: add {title} [date] [time] [repeat] [special]
• add Dentist 2026-09-20 15:00
• add "Gym" at 7:00 am every Monday
• add Buy groceries tomorrow 6pm
• add Team meeting 9:00 every 2 weeks on Monday
• add Rent 15th of every month
• add Church 10am first Sunday of every month
• add Anniversary dinner 2/17 7pm special
Date: YYYY-MM-DD, M/D, Dec 25, today, tomorrow, Monday, next Monday
Time: 15:00, 3pm, 3:30 pm, noon (default 9:00 AM)
Repeat: daily, weekly, every Monday, biweekly, every 2 weeks on Monday, monthly, 15th of every month, first Sunday of every month
Special: extra reminders 1 day before and at 5:30 AM that day

✏️ Update (use the number from list)
• update 1 to 3pm
• update "Gym" to tomorrow 10:00
• update 1 title "New name"
• update 1 notes "Bring passport"
• update 1 special / update 1 not special
• update 1 every Friday / update 1 not recurring

🗑️ Delete
• delete 1
• delete "Gym"

⏰ Every task gets a reminder 1 hour before, plus a 5:30 AM summary of the day.`;

export {
  MAX_TEXT_LENGTH,
  truncate,
  formatDateTime,
  formatTaskList,
  formatTaskIds,
  formatReminder,
  taskBadges,
  HELP_TEXT
};
export default {
  MAX_TEXT_LENGTH,
  truncate,
  formatDateTime,
  formatTaskList,
  formatTaskIds,
  formatReminder,
  taskBadges,
  HELP_TEXT
};
