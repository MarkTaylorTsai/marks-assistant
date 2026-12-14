// PUT/PATCH /api/tasks/:id - update a task from outside LINE (scripts, tools).
//
// Requires the same key as the cron jobs (X-API-Key or Authorization: Bearer)
// plus the owner's LINE user ID in the X-User-Id header. The user ID alone is
// not a secret, so it is not accepted as authentication.

import database from '../../lib/database.js';
import security from '../../lib/security.js';
import auth from '../../lib/auth.js';
import recurrence from '../../lib/recurrence.js';
import reminderScheduler from '../../lib/reminder-scheduler.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ALLOWED_FIELDS = [
  'title',
  'description',
  'notes',
  'scheduled_time',
  'is_special',
  'is_recurring',
  'recurrence_pattern'
];
const REMINDER_FIELDS = ['scheduled_time', 'is_special', 'is_recurring', 'recurrence_pattern'];

class BadRequest extends Error {}

function validateUpdates(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body))
    throw new BadRequest('A JSON object body is required');

  const updates = {};
  for (const [key, value] of Object.entries(body)) {
    if (!ALLOWED_FIELDS.includes(key))
      throw new BadRequest(`Field '${key}' is not allowed. Allowed: ${ALLOWED_FIELDS.join(', ')}`);

    switch (key) {
      case 'title':
        if (typeof value !== 'string' || !value.trim())
          throw new BadRequest('title must be a non-empty string');
        if (value.trim().length > 200) throw new BadRequest('title must be 200 characters or less');
        updates.title = value.trim();
        break;
      case 'description':
      case 'notes':
        if (value !== null && typeof value !== 'string')
          throw new BadRequest(`${key} must be a string or null`);
        if (value && value.length > 1000) throw new BadRequest(`${key} must be 1000 characters or less`);
        updates[key] = value ? value.trim() || null : null;
        break;
      case 'scheduled_time': {
        const date = new Date(value);
        if (typeof value !== 'string' || Number.isNaN(date.getTime())) {
          throw new BadRequest('scheduled_time must be an ISO 8601 date string');
        }
        updates.scheduled_time = date.toISOString();
        break;
      }
      case 'is_special':
      case 'is_recurring':
        if (typeof value !== 'boolean') throw new BadRequest(`${key} must be a boolean`);
        updates[key] = value;
        break;
      case 'recurrence_pattern':
        try {
          updates.recurrence_pattern = recurrence.normalizePattern(value);
        } catch (error) {
          throw new BadRequest(error.message);
        }
        break;
      default:
        break;
    }
  }

  if (!Object.keys(updates).length) throw new BadRequest('No fields to update');
  return updates;
}

export default async function handler(req, res) {
  security.setSecurityHeaders(res);
  if (security.rateLimit(req, res) === false) return undefined;

  if (!['PUT', 'PATCH'].includes(req.method)) {
    res.setHeader('Allow', 'PUT, PATCH');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  if (!auth.validateCronApiKey(req)) {
    security.logSecurityEvent('unauthorized_task_api_access', { clientIP: security.getClientIP(req) });
    return res.status(401).json({ error: 'Unauthorized' });
  }

  try {
    security.validateRequestSize(req, 64 * 1024);

    const taskId = req.query.id;
    if (!taskId || !UUID_REGEX.test(taskId)) return res.status(400).json({ error: 'Invalid task ID' });

    const userId = req.headers['x-user-id'];
    if (!database.isValidUserId(userId))
      return res.status(400).json({ error: 'X-User-Id header must be a LINE user ID' });

    const updates = validateUpdates(req.body);

    const existing = await database.getTaskById(taskId, userId);
    if (!existing) return res.status(404).json({ error: 'Task not found' });

    const merged = { ...existing, ...updates };
    if (merged.is_recurring && !merged.recurrence_pattern) {
      return res.status(400).json({ error: 'A recurring task needs a recurrence_pattern' });
    }
    if (updates.is_recurring === false) updates.recurrence_pattern = null;

    const updated = await database.updateTask(taskId, updates, userId);

    if (REMINDER_FIELDS.some((field) => field in updates)) {
      try {
        await reminderScheduler.rescheduleRemindersForTask(updated);
      } catch (error) {
        console.error('⚠️ Failed to reschedule reminders:', { taskId, error: error.message });
      }
    }

    return res.status(200).json({ success: true, task: updated, updatedFields: Object.keys(updates) });
  } catch (error) {
    if (error instanceof BadRequest) return res.status(400).json({ error: error.message });
    if (error.statusCode === 413) return res.status(413).json({ error: error.message });
    console.error('❌ Task update failed:', { error: error.message, taskId: req.query.id });
    return res.status(500).json({ error: 'Internal server error' });
  }
}
