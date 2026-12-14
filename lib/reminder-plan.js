// Which reminders a task gets, and when a pending reminder is too old to send.
// Pure functions (moment-timezone only) so they can be unit tested.
//
//   hourly             - 1 hour before every task
//   special_day_before - 24 hours before a special task
//   special_day_of     - 05:30 (local time) on the day of a special task
//
// The 05:30 morning summary of all tasks is sent by the daily cron job, not by
// per-task reminders.

import moment from 'moment-timezone';

const DAY_OF_HOUR = 5;
const DAY_OF_MINUTE = 30;

// A reminder that is still unsent this long after it was due is skipped
// instead of sent (e.g. the cron service was down for a while).
const STALE_AFTER_MINUTES = 90;

function planReminders(task, now, timezone) {
  const nowM = moment.tz(now, timezone);
  const taskTime = moment.tz(task.scheduled_time, timezone);
  const reminders = [];
  const add = (type, when) => {
    if (when.isAfter(nowM) && when.isBefore(taskTime)) {
      reminders.push({ task_id: task.id, reminder_type: type, scheduled_time: when.toISOString() });
    }
  };

  add('hourly', taskTime.clone().subtract(1, 'hour'));

  if (task.is_special) {
    add('special_day_before', taskTime.clone().subtract(1, 'day'));
    const dayOf = taskTime.clone().hour(DAY_OF_HOUR).minute(DAY_OF_MINUTE).second(0).millisecond(0);
    // Skip when it would land within the hourly reminder's hour anyway.
    if (dayOf.isBefore(taskTime.clone().subtract(1, 'hour'))) add('special_day_of', dayOf);
  }

  return reminders;
}

// Should this pending reminder be dropped instead of sent?
function isStale(reminder, task, now) {
  const nowM = moment(now);
  const due = moment(reminder.scheduled_time);
  if (nowM.diff(due, 'minutes') > STALE_AFTER_MINUTES) return true;
  // The task itself has already started (or was moved earlier).
  if (task && task.scheduled_time && !moment(task.scheduled_time).isAfter(nowM)) return true;
  return false;
}

export { planReminders, isStale, STALE_AFTER_MINUTES };
export default { planReminders, isStale, STALE_AFTER_MINUTES };
