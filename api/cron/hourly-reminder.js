// Reminder check: sends every reminder that is due (1 hour before a task,
// and the special day-before / day-of reminders) and rolls recurring tasks
// whose occurrence has passed on to the next one.
//
// Despite the name, run it every 5-15 minutes: a reminder is sent on the
// first run after it is due, so an hourly run can be up to 59 minutes late.

const { cronHandler } = require('../../lib/cron-handler');
const reminderScheduler = require('../../lib/reminder-scheduler');

module.exports = cronHandler('reminder-check', async (now) => {
  const recurring = await reminderScheduler.advanceRecurringTasks(now);
  const reminders = await reminderScheduler.processPendingReminders(now);
  return { recurring, reminders };
});
