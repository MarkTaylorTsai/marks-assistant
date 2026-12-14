// Handles LINE webhook events: text commands, postbacks and follows.
// Every user-initiated answer is sent with the free reply API; push messages
// are only used by the cron jobs (reminders and the morning summary).

import moment from 'moment-timezone';
import database from './database.js';
import lineClient from './line-client.js';
import nlpParser from './nlp-parser.js';
import reminderScheduler from './reminder-scheduler.js';
import views from './task-views.js';
import format from './format.js';
import recurrence from './recurrence.js';

function timezone() {
  return process.env.TIMEZONE || 'Asia/Taipei';
}

// USER_LINE_ID (comma-separated for more than one person) limits who can use
// the bot. If it is unset everyone who adds the bot can use it.
function allowedUsers() {
  return (process.env.USER_LINE_ID || '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);
}

function isAllowedUser(userId) {
  const allowed = allowedUsers();
  return allowed.length === 0 || allowed.includes(userId);
}

const VIEW_TITLES = {
  today: "📅 Today's Tasks",
  tomorrow: "📅 Tomorrow's Tasks",
  week: "📅 This Week's Tasks",
  month: "📅 This Month's Tasks"
};

async function loadUpcoming(userId, now) {
  const tasks = await database.getActiveTasks(userId);
  return { tasks, upcoming: views.buildUpcoming(tasks, now, timezone()) };
}

async function viewText(userId, view, now) {
  const tz = timezone();
  const { tasks, upcoming } = await loadUpcoming(userId, now);
  const { start, end } = views.rangeFor(view, now, tz);
  const items = views.occurrencesInRange(tasks, start, end, tz, upcoming);
  return format.formatTaskList(items, VIEW_TITLES[view], tz, now);
}

// Finds one task by display number or title. Returns { task } or { message }.
async function findTask(userId, identifier, now) {
  const { upcoming } = await loadUpcoming(userId, now);

  if (identifier.type === 'displayId') {
    const item = upcoming.find((entry) => entry.displayId === identifier.value);
    if (!item) return { message: `❌ Task ${identifier.value} not found. Send "list" to see the numbers.` };
    return { task: item.task };
  }

  const wanted = identifier.value.toLowerCase();
  let matches = upcoming.filter((entry) => entry.task.title.toLowerCase() === wanted);
  if (!matches.length) matches = upcoming.filter((entry) => entry.task.title.toLowerCase().includes(wanted));

  if (!matches.length) return { message: `❌ No task found with title "${identifier.value}"` };
  if (matches.length > 1) {
    const list = matches
      .map(
        (entry) =>
          `[${entry.displayId}] ${entry.task.title} - ${format.formatDateTime(entry.time, timezone(), now)}`
      )
      .join('\n');
    return {
      message: `Several tasks match "${identifier.value}":\n\n${list}\n\nPlease use the number, e.g. update ${matches[0].displayId} ...`
    };
  }
  return { task: matches[0].task };
}

function describeTask(task, now) {
  let text = `📅 ${format.formatDateTime(task.scheduled_time, timezone(), now)}${format.taskBadges(task)}`;
  if (task.is_recurring) text += `\n🔄 ${recurrence.describePattern(task.recurrence_pattern)}`;
  return text;
}

async function handleAdd(userId, text, now) {
  const data = nlpParser.parseAddCommand(text, { now, timezone: timezone() });
  const task = await database.createTask({
    user_id: userId,
    title: data.title,
    scheduled_time: data.scheduledTime,
    is_special: data.isSpecial,
    is_recurring: data.isRecurring,
    recurrence_pattern: data.recurrencePattern,
    is_active: true
  });

  try {
    await reminderScheduler.scheduleRemindersForTask(task, now);
  } catch (error) {
    // The task exists; it just has no automatic reminders yet.
    console.error('⚠️ Failed to schedule reminders for new task:', { taskId: task.id, error: error.message });
  }

  let reply = `✅ Added "${task.title}"\n${describeTask(task, now)}`;
  if (data.usedDefaultTime) reply += '\n(No time given, so I used 9:00 AM. Change it with "update".)';
  return reply;
}

async function handleUpdate(userId, text, now) {
  const parsed = nlpParser.parseUpdateCommand(text);
  const found = await findTask(userId, parsed.identifier, now);
  if (!found.task) return found.message;

  const changes = {
    ...parsed.updates,
    ...nlpParser.resolveUpdateSchedule(found.task, parsed, { now, timezone: timezone() })
  };
  if (!Object.keys(changes).length) return `Nothing to change for "${found.task.title}".`;

  const updated = await database.updateTask(found.task.id, changes, userId);
  const affectsReminders = ['scheduled_time', 'is_special', 'is_recurring', 'recurrence_pattern'].some(
    (field) => field in changes
  );
  if (affectsReminders) {
    try {
      await reminderScheduler.rescheduleRemindersForTask(updated, now);
    } catch (error) {
      console.error('⚠️ Failed to reschedule reminders:', { taskId: updated.id, error: error.message });
    }
  }
  return `✅ Updated "${updated.title}"\n${describeTask(updated, now)}`;
}

async function handleDelete(userId, text, now) {
  const identifier = nlpParser.parseDeleteCommand(text);
  const found = await findTask(userId, identifier, now);
  if (!found.task) return found.message;

  await database.deleteTask(found.task.id, userId);
  const series = found.task.is_recurring ? ' (all future repeats)' : '';
  return `🗑️ Deleted "${found.task.title}"${series}`;
}

// Returns the reply text for one text message.
async function respondToText(userId, rawText, now = new Date()) {
  const text = rawText.trim();
  const lower = text.toLowerCase();
  const command = lower.split(/\s+/)[0];

  if (['help', 'commands', '?', 'hey assistant', '幫助', '說明'].includes(lower)) return format.HELP_TEXT;
  if (VIEW_TITLES[lower]) return viewText(userId, lower, now);
  if (lower === 'list') {
    const { upcoming } = await loadUpcoming(userId, now);
    return format.formatTaskList(upcoming, '📋 All Upcoming Tasks', timezone(), now);
  }
  if (lower === 'ids') {
    const { upcoming } = await loadUpcoming(userId, now);
    return format.formatTaskIds(upcoming);
  }

  try {
    if (command === 'add') return await handleAdd(userId, text, now);
    if (command === 'update' || command === 'edit')
      return await handleUpdate(userId, text.replace(/^edit/i, 'update'), now);
    if (command === 'delete' || command === 'remove')
      return await handleDelete(userId, text.replace(/^remove/i, 'delete'), now);
  } catch (error) {
    if (error.userFacing) return `❌ ${error.message}`;
    throw error;
  }

  return 'I didn\'t understand that. Send "help" to see what I can do.';
}

async function handlePostback(event, userId) {
  const data = event.postback?.data || '';
  const [action, taskId] = data.split(':');

  // Buttons from the task cards sent by earlier versions of the bot.
  if (action === 'delete_task' && taskId) {
    const task = await database.getTaskById(taskId, userId);
    if (!task) return '❌ That task no longer exists.';
    await database.deleteTask(task.id, userId);
    return `🗑️ Deleted "${task.title}"`;
  }
  if (action === 'update_task') {
    return 'To change a task, send "list" to see its number, then e.g. update 1 to 3pm';
  }
  return null;
}

async function handleEvent(event) {
  const userId = event.source?.userId;
  const replyToken = event.replyToken;

  if (!userId || !replyToken) return; // group/room events without a user, unfollow, etc.

  if (!isAllowedUser(userId)) {
    console.warn('⚠️ Ignoring event from a user who is not in USER_LINE_ID');
    if (event.type === 'message' || event.type === 'follow') {
      await lineClient.reply(replyToken, 'Sorry, this is a private assistant.');
    }
    return;
  }

  let reply = null;
  try {
    if (event.type === 'message' && event.message?.type === 'text') {
      reply = await respondToText(userId, event.message.text);
    } else if (event.type === 'postback') {
      reply = await handlePostback(event, userId);
    } else if (event.type === 'follow') {
      reply = `👋 Hi! I'm your reminder assistant.\n\n${format.HELP_TEXT}`;
    }
  } catch (error) {
    console.error('❌ Error handling event:', { type: event.type, error: error.message });
    reply = 'Sorry, something went wrong. Please try again.';
  }

  if (reply) await lineClient.reply(replyToken, reply);
}

async function handleWebhook(events) {
  for (const event of events) {
    try {
      await handleEvent(event);
    } catch (error) {
      console.error('❌ Failed to answer event:', { type: event.type, error: error.message });
    }
  }
}

// Morning summary pushed by the daily cron job.
async function sendDailySummary(userId, now = new Date()) {
  const tz = timezone();
  const { tasks, upcoming } = await loadUpcoming(userId, now);
  const { start, end } = views.rangeFor('today', now, tz);
  const items = views.occurrencesInRange(tasks, start, end, tz, upcoming);

  const text = items.length
    ? format.formatTaskList(
        items,
        `🌅 Good morning! Here's ${moment.tz(now, tz).format('dddd, MMM D')}:`,
        tz,
        now
      )
    : '🌅 Good morning! You have no tasks scheduled for today. Have a great day!';
  await lineClient.push(userId, text);
  return items.length;
}

export { handleWebhook, respondToText, sendDailySummary, isAllowedUser, allowedUsers };
export default { handleWebhook, respondToText, sendDailySummary, isAllowedUser, allowedUsers };
