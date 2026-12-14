// Daily housekeeping: deletes one-time tasks that ended more than a day ago,
// soft-deleted tasks older than 30 days and old reminders (SQL function
// cleanup_old_tasks), and rolls recurring tasks forward.

import { cronHandler } from '../../lib/cron-handler.js';
import reminderScheduler from '../../lib/reminder-scheduler.js';

export default cronHandler('cleanup', async (now) => {
  const recurring = await reminderScheduler.advanceRecurringTasks(now);
  await reminderScheduler.cleanup();
  return { recurring, cleaned: true };
});
