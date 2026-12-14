// Supabase data access. The client is created on first use so that modules
// can be loaded (and unit tested) without credentials.
//
// This bot only talks to Supabase from the server, so it should use the
// service role key (SUPABASE_SERVICE_ROLE_KEY). The schema enables Row Level
// Security with no policies for the anon/authenticated roles, which means the
// public anon key cannot read or write anything. Every query below still
// filters by user_id explicitly.

const { createClient } = require('@supabase/supabase-js');

let client = null;
let warnedAboutAnonKey = false;

function getClient() {
  if (client) return client;

  const url = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const anonKey = process.env.SUPABASE_ANON_KEY;
  const key = serviceKey || anonKey;

  if (!url || !key) {
    throw new Error('Missing Supabase configuration: set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY');
  }
  if (!serviceKey && !warnedAboutAnonKey) {
    warnedAboutAnonKey = true;
    console.warn('⚠️ SUPABASE_SERVICE_ROLE_KEY is not set; falling back to SUPABASE_ANON_KEY. ' +
      'With the RLS setup in supabase-schema.sql the anon key has no access, so queries will fail.');
  }

  client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  return client;
}

function check({ data, error }, action) {
  if (error) {
    console.error(`❌ Database error while ${action}:`, error.message || error);
    throw error;
  }
  return data;
}

const UPDATABLE_FIELDS = [
  'title', 'description', 'notes', 'scheduled_time',
  'is_special', 'is_recurring', 'recurrence_pattern'
];

function validateUpdateData(updates) {
  for (const [key, value] of Object.entries(updates)) {
    if (!UPDATABLE_FIELDS.includes(key)) throw new Error(`Field '${key}' is not allowed for updates`);

    switch (key) {
      case 'title':
        if (typeof value !== 'string' || !value.trim()) throw new Error('Title must be a non-empty string');
        if (value.length > 200) throw new Error('Title must be 200 characters or less');
        break;
      case 'description':
      case 'notes':
        if (value !== null && value !== undefined && typeof value !== 'string') throw new Error(`${key} must be a string`);
        if (value && value.length > 1000) throw new Error(`${key} must be 1000 characters or less`);
        break;
      case 'scheduled_time':
        if (typeof value !== 'string' || Number.isNaN(new Date(value).getTime())) {
          throw new Error('scheduled_time must be a valid ISO date string');
        }
        break;
      case 'is_special':
      case 'is_recurring':
        if (typeof value !== 'boolean') throw new Error(`${key} must be a boolean`);
        break;
      case 'recurrence_pattern':
        if (value !== null && value !== undefined && typeof value !== 'object') {
          throw new Error('recurrence_pattern must be an object or null');
        }
        break;
      default:
        break;
    }
  }
}

const database = {
  validateUpdateData,

  isValidUserId(userId) {
    return typeof userId === 'string' && /^U[0-9a-f]{32}$/i.test(userId);
  },

  // ---- tasks --------------------------------------------------------------

  async createTask(taskData) {
    return check(
      await getClient().from('tasks').insert([taskData]).select().single(),
      'creating a task'
    );
  },

  // All active tasks of one user, oldest first.
  async getActiveTasks(userId) {
    return check(
      await getClient()
        .from('tasks')
        .select('*')
        .eq('user_id', userId)
        .eq('is_active', true)
        .order('scheduled_time', { ascending: true }),
      'loading tasks'
    );
  },

  async getTaskById(taskId, userId) {
    return check(
      await getClient()
        .from('tasks')
        .select('*')
        .eq('id', taskId)
        .eq('user_id', userId)
        .eq('is_active', true)
        .maybeSingle(),
      'loading a task'
    );
  },

  async updateTask(taskId, updates, userId) {
    validateUpdateData(updates);
    return check(
      await getClient()
        .from('tasks')
        .update(updates)
        .eq('id', taskId)
        .eq('user_id', userId)
        .eq('is_active', true)
        .select()
        .single(),
      'updating a task'
    );
  },

  // Soft delete; also drops reminders that have not been sent yet.
  async deleteTask(taskId, userId) {
    const data = check(
      await getClient()
        .from('tasks')
        .update({ is_active: false })
        .eq('id', taskId)
        .eq('user_id', userId)
        .select()
        .single(),
      'deleting a task'
    );
    await database.deletePendingReminders(taskId);
    return data;
  },

  // Active recurring tasks (all users) whose current occurrence is before `beforeIso`.
  async getRecurringTasksDue(beforeIso) {
    return check(
      await getClient()
        .from('tasks')
        .select('*')
        .eq('is_active', true)
        .eq('is_recurring', true)
        .lt('scheduled_time', beforeIso)
        .order('scheduled_time', { ascending: true })
        .limit(200),
      'loading recurring tasks'
    );
  },

  // ---- reminders ----------------------------------------------------------

  async createReminders(reminders) {
    if (!reminders.length) return [];
    return check(
      await getClient().from('reminders').insert(reminders).select(),
      'creating reminders'
    );
  },

  async deletePendingReminders(taskId) {
    return check(
      await getClient().from('reminders').delete().eq('task_id', taskId).is('sent_at', null),
      'deleting pending reminders'
    );
  },

  // Unsent reminders due before `beforeIso`, with their (active) task.
  async getPendingReminders(beforeIso) {
    return check(
      await getClient()
        .from('reminders')
        .select('*, tasks!inner(*)')
        .lte('scheduled_time', beforeIso)
        .is('sent_at', null)
        .eq('tasks.is_active', true)
        .order('scheduled_time', { ascending: true })
        .limit(200),
      'loading pending reminders'
    );
  },

  // Marks a reminder as sent only if nobody else did first, so two cron
  // runs that overlap cannot send the same reminder twice.
  async claimReminder(reminderId) {
    const data = check(
      await getClient()
        .from('reminders')
        .update({ sent_at: new Date().toISOString() })
        .eq('id', reminderId)
        .is('sent_at', null)
        .select('id'),
      'claiming a reminder'
    );
    return Array.isArray(data) && data.length > 0;
  },

  // Undo a claim after a failed send so the next run retries it.
  async releaseReminder(reminderId) {
    return check(
      await getClient().from('reminders').update({ sent_at: null }).eq('id', reminderId),
      'releasing a reminder'
    );
  },

  // Drop reminders that were never sent and are no longer useful.
  async skipReminder(reminderId) {
    return check(
      await getClient()
        .from('reminders')
        .update({ sent_at: new Date().toISOString(), skipped: true })
        .eq('id', reminderId)
        .is('sent_at', null),
      'skipping a reminder'
    );
  },

  // ---- maintenance --------------------------------------------------------

  async cleanupOldTasks() {
    return check(await getClient().rpc('cleanup_old_tasks'), 'cleaning up old tasks');
  }
};

module.exports = database;
