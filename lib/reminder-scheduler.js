// Creates, sends and maintains reminders. Called from the bot (when tasks
// change) and from the cron endpoints.

import moment from 'moment-timezone';
import database from './database.js';
import lineClient from './line-client.js';
import { planReminders, isStale } from './reminder-plan.js';
import { formatReminder } from './format.js';
import recurrence from './recurrence.js';

function timezone() {
  return process.env.TIMEZONE || 'Asia/Taipei';
}

// Create the reminders for a task's current occurrence.
async function scheduleRemindersForTask(task, now = new Date()) {
  const reminders = planReminders(task, now, timezone());
  await database.createReminders(reminders);
  return reminders;
}

// Replace the unsent reminders of a task (after its time or flags changed).
async function rescheduleRemindersForTask(task, now = new Date()) {
  await database.deletePendingReminders(task.id);
  return scheduleRemindersForTask(task, now);
}

// Send every reminder that is due. Returns counts.
async function processPendingReminders(now = new Date()) {
  const pending = await database.getPendingReminders(new Date(now).toISOString());
  const result = { due: pending.length, sent: 0, skipped: 0, failed: 0 };

  for (const reminder of pending) {
    const task = reminder.tasks;
    try {
      if (isStale(reminder, task, now)) {
        await database.skipReminder(reminder.id);
        result.skipped++;
        continue;
      }
      if (!(await database.claimReminder(reminder.id))) continue; // another run took it

      try {
        await lineClient.push(task.user_id, formatReminder(task, reminder.reminder_type, timezone(), now));
        result.sent++;
      } catch (sendError) {
        await database.releaseReminder(reminder.id);
        throw sendError;
      }
    } catch (error) {
      result.failed++;
      console.error('❌ Failed to send reminder:', {
        reminderId: reminder.id,
        reminderType: reminder.reminder_type,
        taskId: task && task.id,
        error: error.message
      });
    }
  }

  console.log('✅ Reminder run finished:', result);
  return result;
}

// Move recurring tasks whose occurrence has passed on to their next
// occurrence, and create reminders for it.
async function advanceRecurringTasks(now = new Date()) {
  const tz = timezone();
  const nowM = moment.tz(now, tz);
  const tasks = await database.getRecurringTasksDue(nowM.toISOString());
  const result = { due: tasks.length, advanced: 0, failed: 0 };

  for (const task of tasks) {
    try {
      const next = recurrence.nextOnOrAfter(task, nowM.clone().add(1, 'second'), tz);
      const updated = await database.updateTask(
        task.id,
        {
          scheduled_time: next.format('YYYY-MM-DDTHH:mm:ss.SSSZ')
        },
        task.user_id
      );
      await rescheduleRemindersForTask(updated, now);
      result.advanced++;
    } catch (error) {
      result.failed++;
      console.error('❌ Failed to advance recurring task:', { taskId: task.id, error: error.message });
    }
  }

  if (tasks.length) console.log('✅ Recurring tasks advanced:', result);
  return result;
}

// Delete old one-time tasks, soft-deleted tasks and old reminders (SQL function).
async function cleanup() {
  await database.cleanupOldTasks();
  return { cleaned: true };
}

export {
  scheduleRemindersForTask,
  rescheduleRemindersForTask,
  processPendingReminders,
  advanceRecurringTasks,
  cleanup
};
export default {
  scheduleRemindersForTask,
  rescheduleRemindersForTask,
  processPendingReminders,
  advanceRecurringTasks,
  cleanup
};
