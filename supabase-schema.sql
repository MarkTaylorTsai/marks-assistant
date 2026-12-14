-- Mark's Assistant - Supabase schema
--
-- Run the whole file in the Supabase SQL editor. It is safe to run again on an
-- existing database: it only creates what is missing and migrates data written
-- by older versions of the bot.
--
-- Access model: the bot talks to Supabase only from its Vercel functions,
-- using the service role key (SUPABASE_SERVICE_ROLE_KEY), which bypasses Row
-- Level Security. RLS is enabled with NO policies for the anon/authenticated
-- roles, so the public anon key can read or change nothing. The app filters
-- every query by user_id itself.

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- ---------------------------------------------------------------------------
-- Tables

CREATE TABLE IF NOT EXISTS tasks (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id TEXT NOT NULL,                  -- LINE user ID
    title TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
    description TEXT,
    scheduled_time TIMESTAMPTZ NOT NULL,    -- for recurring tasks: the current/next occurrence
    is_special BOOLEAN NOT NULL DEFAULT FALSE,
    is_recurring BOOLEAN NOT NULL DEFAULT FALSE,
    recurrence_pattern JSONB,               -- see lib/recurrence.js for the shapes
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    is_active BOOLEAN NOT NULL DEFAULT TRUE  -- FALSE = deleted by the user
);

CREATE TABLE IF NOT EXISTS reminders (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    task_id UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    reminder_type TEXT NOT NULL,            -- 'hourly', 'special_day_before', 'special_day_of' ('daily' in old rows)
    scheduled_time TIMESTAMPTZ NOT NULL,
    sent_at TIMESTAMPTZ,                    -- set when sent (or skipped)
    skipped BOOLEAN NOT NULL DEFAULT FALSE, -- TRUE = was too late to be useful, not sent
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Columns added after the first version
ALTER TABLE reminders ADD COLUMN IF NOT EXISTS skipped BOOLEAN NOT NULL DEFAULT FALSE;

-- ---------------------------------------------------------------------------
-- Data migration: older versions stored recurrence_pattern as a JSON *string*
-- inside the JSONB column ("{\"type\":\"weekly\"}"). Turn those into objects.

UPDATE tasks
SET recurrence_pattern = (recurrence_pattern #>> '{}')::jsonb
WHERE recurrence_pattern IS NOT NULL
  AND jsonb_typeof(recurrence_pattern) = 'string';

-- ---------------------------------------------------------------------------
-- Indexes

CREATE INDEX IF NOT EXISTS idx_tasks_user_active_time ON tasks (user_id, is_active, scheduled_time);
CREATE INDEX IF NOT EXISTS idx_tasks_recurring_time ON tasks (scheduled_time) WHERE is_recurring AND is_active;
CREATE INDEX IF NOT EXISTS idx_reminders_task_id ON reminders (task_id);
CREATE INDEX IF NOT EXISTS idx_reminders_pending ON reminders (scheduled_time) WHERE sent_at IS NULL;

-- ---------------------------------------------------------------------------
-- updated_at trigger

CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS update_tasks_updated_at ON tasks;
CREATE TRIGGER update_tasks_updated_at
    BEFORE UPDATE ON tasks
    FOR EACH ROW
    EXECUTE FUNCTION update_updated_at_column();

-- ---------------------------------------------------------------------------
-- Cleanup (called daily by /api/cron/cleanup)

CREATE OR REPLACE FUNCTION cleanup_old_tasks()
RETURNS void
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
    -- One-time tasks that ended more than a day ago
    DELETE FROM tasks
    WHERE is_recurring = FALSE
      AND scheduled_time < NOW() - INTERVAL '1 day';

    -- Tasks the user deleted more than 30 days ago
    DELETE FROM tasks
    WHERE is_active = FALSE
      AND updated_at < NOW() - INTERVAL '30 days';

    -- Sent or skipped reminders older than 30 days
    DELETE FROM reminders
    WHERE sent_at IS NOT NULL
      AND sent_at < NOW() - INTERVAL '30 days';
END;
$$;

-- ---------------------------------------------------------------------------
-- Leftovers from the first version that the code no longer uses

DROP VIEW IF EXISTS recurring_task_instances;
DROP POLICY IF EXISTS "Users can manage their own tasks" ON tasks;
DROP POLICY IF EXISTS "Users can view their own reminders" ON reminders;
DROP FUNCTION IF EXISTS set_user_context(TEXT);

-- ---------------------------------------------------------------------------
-- Row Level Security: on, with no policies -> only the service role has access.

ALTER TABLE tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE reminders ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON tasks, reminders FROM anon, authenticated;
REVOKE EXECUTE ON FUNCTION cleanup_old_tasks() FROM PUBLIC, anon, authenticated;
GRANT ALL ON tasks, reminders TO service_role;
GRANT EXECUTE ON FUNCTION cleanup_old_tasks() TO service_role;
