// Daily housekeeping: deletes one-time tasks that ended more than a day ago,
// soft-deleted tasks older than 30 days and old reminders (SQL function
// cleanup_old_tasks), and rolls recurring tasks forward.

const { cronHandler } = require('../../lib/cron-handler');
const reminderScheduler = require('../../lib/reminder-scheduler');

module.exports = cronHandler('cleanup', async (now) => {
  const recurring = await reminderScheduler.advanceRecurringTasks(now);
  await reminderScheduler.cleanup();
  return { recurring, cleaned: true };
});
