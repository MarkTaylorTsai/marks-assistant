// Kept for existing cron-job.org setups. Special reminders are ordinary rows
// in the reminders table, so this does the same as the reminder check; a
// separate schedule is no longer needed if /api/cron/hourly-reminder runs
// every few minutes.

export { default } from './hourly-reminder.js';
