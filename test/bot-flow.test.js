// Command and reminder flows against an in-memory stand-in for Supabase and LINE.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import database from '../lib/database.js';
import lineClient from '../lib/line-client.js';
import lineBot from '../lib/line-bot.js';
import scheduler from '../lib/reminder-scheduler.js';

process.env.TIMEZONE = 'Asia/Taipei';

const USER = `U${'a'.repeat(32)}`;
let tasks;
let reminders;
let pushed;

function installFakes() {
  tasks = [];
  reminders = [];
  pushed = [];
  Object.assign(database, {
    async createTask(data) {
      const row = { id: crypto.randomUUID(), description: null, notes: null, ...data };
      tasks.push(row);
      return { ...row };
    },
    async getActiveTasks(userId) {
      return tasks.filter((t) => t.user_id === userId && t.is_active).map((t) => ({ ...t }));
    },
    async getTaskById(id, userId) {
      const row = tasks.find((t) => t.id === id && t.user_id === userId && t.is_active);
      return row ? { ...row } : null;
    },
    async updateTask(id, updates, userId) {
      database.validateUpdateData(updates);
      const row = tasks.find((t) => t.id === id && t.user_id === userId);
      Object.assign(row, updates);
      return { ...row };
    },
    async deleteTask(id) {
      tasks.find((t) => t.id === id).is_active = false;
      reminders = reminders.filter((r) => r.task_id !== id || r.sent_at);
    },
    async getRecurringTasksDue(before) {
      return tasks.filter(
        (t) => t.is_active && t.is_recurring && new Date(t.scheduled_time) < new Date(before)
      );
    },
    async createReminders(list) {
      for (const r of list) reminders.push({ id: crypto.randomUUID(), sent_at: null, ...r });
      return list;
    },
    async deletePendingReminders(taskId) {
      reminders = reminders.filter((r) => r.task_id !== taskId || r.sent_at);
    },
    async getPendingReminders(before) {
      return reminders
        .filter((r) => !r.sent_at && new Date(r.scheduled_time) <= new Date(before))
        .map((r) => ({ ...r, tasks: tasks.find((t) => t.id === r.task_id) }))
        .filter((r) => r.tasks && r.tasks.is_active);
    },
    async claimReminder(id) {
      const r = reminders.find((x) => x.id === id);
      if (r.sent_at) return false;
      r.sent_at = new Date().toISOString();
      return true;
    },
    async releaseReminder(id) {
      reminders.find((x) => x.id === id).sent_at = null;
    },
    async skipReminder(id) {
      Object.assign(
        reminders.find((x) => x.id === id),
        { sent_at: 'skipped', skipped: true }
      );
    }
  });
  lineClient.push = async (userId, message) => {
    pushed.push({ userId, message });
  };
}

const monday10 = new Date('2026-12-14T10:00:00+08:00');

test('add, list, update and delete through text commands', async () => {
  installFakes();
  let reply = await lineBot.respondToText(USER, 'add Dentist tomorrow 3pm special', monday10);
  assert.match(reply, /Added "Dentist"/);
  assert.match(reply, /Tomorrow at 3:00 PM ⭐/);
  assert.deepEqual(reminders.map((r) => r.reminder_type).sort(), [
    'hourly',
    'special_day_before',
    'special_day_of'
  ]);

  reply = await lineBot.respondToText(USER, 'add "Gym" at 7:00 am every Monday', monday10);
  assert.match(reply, /Every Monday/);

  reply = await lineBot.respondToText(USER, 'list', monday10);
  assert.match(reply, /\[1\] Dentist/);
  assert.match(reply, /\[2\] Gym/);

  reply = await lineBot.respondToText(USER, 'update 1 to 4:30 pm', monday10);
  assert.match(reply, /Tomorrow at 4:30 PM/);
  const hourly = reminders.find((r) => r.reminder_type === 'hourly' && r.task_id === tasks[0].id);
  assert.equal(hourly.scheduled_time, '2026-12-15T07:30:00.000Z'); // rescheduled to 15:30 Taipei

  reply = await lineBot.respondToText(USER, 'update 1 title "Dentist (Dr. Lin)"', monday10);
  assert.match(reply, /Updated "Dentist \(Dr. Lin\)"/);

  reply = await lineBot.respondToText(USER, 'delete "gym"', monday10);
  assert.match(reply, /Deleted "Gym" \(all future repeats\)/);
  assert.equal(reminders.filter((r) => r.task_id === tasks[1].id).length, 0);

  reply = await lineBot.respondToText(USER, 'delete 9', monday10);
  assert.match(reply, /Task 9 not found/);

  reply = await lineBot.respondToText(USER, 'add Something', monday10);
  assert.match(reply, /^❌/);

  assert.match(await lineBot.respondToText(USER, 'HELP', monday10), /Commands/);
  assert.match(await lineBot.respondToText(USER, 'hello', monday10), /didn't understand/);
});

test('reminders are sent once, stale ones are skipped, recurring tasks roll forward', async () => {
  installFakes();
  const monday9 = new Date('2026-12-14T09:00:00+08:00');
  await lineBot.respondToText(USER, 'add Call bank today 12:00', monday9);
  await lineBot.respondToText(USER, 'add "Piano" at 11:00 every monday', monday9);

  // 11:05: the Piano hourly reminder (10:00) and Call bank (11:00) are due.
  let result = await scheduler.processPendingReminders(new Date('2026-12-14T11:05:00+08:00'));
  assert.equal(result.sent, 1); // Piano starts at 11:00 -> its reminder is stale now
  assert.equal(result.skipped, 1);
  assert.match(pushed[0].message, /Call bank starts in 55 min/);

  result = await scheduler.processPendingReminders(new Date('2026-12-14T11:06:00+08:00'));
  assert.equal(result.sent, 0);

  const advanced = await scheduler.advanceRecurringTasks(new Date('2026-12-14T11:30:00+08:00'));
  assert.equal(advanced.advanced, 1);
  const piano = tasks.find((t) => t.title === 'Piano');
  assert.equal(piano.scheduled_time, '2026-12-21T11:00:00.000+08:00');
  assert.ok(
    reminders.some(
      (r) => r.task_id === piano.id && !r.sent_at && r.scheduled_time === '2026-12-21T02:00:00.000Z'
    )
  );
});

test("morning summary lists today's occurrences including recurring ones", async () => {
  installFakes();
  await lineBot.respondToText(USER, 'add Standup daily 9:30', new Date('2026-12-10T10:00:00+08:00'));
  await lineBot.respondToText(USER, 'add Lunch with Amy today 12:30', new Date('2026-12-14T05:00:00+08:00'));
  const count = await lineBot.sendDailySummary(USER, new Date('2026-12-14T05:30:00+08:00'));
  assert.equal(count, 2);
  assert.match(pushed[0].message, /Good morning! Here's Monday, Dec 14/);
  assert.match(pushed[0].message, /Standup - Today at 9:30 AM/);
});

test('webhook events: allowed user gets an answer, strangers are turned away', async () => {
  installFakes();
  const replies = [];
  lineClient.reply = async (token, message) => {
    replies.push({ token, message });
  };
  const saved = process.env.USER_LINE_ID;
  process.env.USER_LINE_ID = USER;
  try {
    await lineBot.handleWebhook([
      {
        type: 'message',
        replyToken: 'r1',
        source: { type: 'user', userId: USER },
        message: { type: 'text', text: 'help' }
      },
      {
        type: 'message',
        replyToken: 'r2',
        source: { type: 'user', userId: `U${'b'.repeat(32)}` },
        message: { type: 'text', text: 'list' }
      },
      { type: 'follow', replyToken: 'r3', source: { type: 'user', userId: USER } },
      {
        type: 'message',
        replyToken: 'r4',
        source: { type: 'user', userId: USER },
        message: { type: 'sticker' }
      }
    ]);
  } finally {
    if (saved === undefined) delete process.env.USER_LINE_ID;
    else process.env.USER_LINE_ID = saved;
  }
  assert.equal(replies.length, 3);
  assert.match(replies[0].message, /Commands/);
  assert.equal(replies[1].message, 'Sorry, this is a private assistant.');
  assert.match(replies[2].message, /Hi! I'm your reminder assistant/);
});
