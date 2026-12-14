// 05:30 local time: roll recurring tasks forward, send the morning summary,
// then send any reminders that are due.
// Schedule: see README ("Scheduling the cron jobs").

const { cronHandler, requireUserIds } = require('../../lib/cron-handler');
const lineBot = require('../../lib/line-bot');
const reminderScheduler = require('../../lib/reminder-scheduler');

module.exports = cronHandler('daily-reminder', async (now) => {
  const userIds = requireUserIds();
  const recurring = await reminderScheduler.advanceRecurringTasks(now);

  let tasksToday = 0;
  let summariesFailed = 0;
  for (const userId of userIds) {
    try {
      tasksToday += await lineBot.sendDailySummary(userId, now);
    } catch (error) {
      summariesFailed++;
      console.error('❌ Morning summary failed:', { error: error.message });
    }
  }

  const reminders = await reminderScheduler.processPendingReminders(now);
  if (summariesFailed === userIds.length) throw new Error('Morning summary could not be sent');
  return { users: userIds.length, tasksToday, summariesFailed, recurring, reminders };
});
