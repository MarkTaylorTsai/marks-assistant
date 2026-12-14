# Deployment Guide

How to deploy Mark's Assistant to Vercel with Supabase and LINE.

## Prerequisites

- Node.js 18+ (for local testing)
- Accounts: Vercel, Supabase, LINE Developers, and cron-job.org (or a Vercel Pro plan for Vercel Cron)

## 1. LINE channel

1. In the [LINE Developers Console](https://developers.line.biz/) create a provider and a
   **Messaging API** channel.
2. **Messaging API** tab: issue a **channel access token** (long-lived).
3. **Basic settings** tab: copy the **channel secret** and **Your user ID** (starts with `U`).
4. In the LINE Official Account settings, turn off auto-reply and greeting messages so only the bot answers.

## 2. Supabase database

1. Create a project at [Supabase](https://supabase.com/).
2. Open the SQL editor, paste all of `supabase-schema.sql` and run it.
   The script can be run again later; it also migrates data from the first version of the bot.
3. **Project Settings > API**: copy the **Project URL** and the **service_role** key.
   The service_role key bypasses Row Level Security, so keep it only in Vercel's
   environment variables. The schema gives the public anon key no access at all.

## 3. Vercel

1. Import the repository in Vercel (or run `npx vercel` in the project folder).
   No build step or framework is needed; files in `api/` become functions.
2. **Settings > Environment Variables** - add (see `.env.example`):

   | Name                        | Value                                                  |
   | --------------------------- | ------------------------------------------------------ |
   | `LINE_CHANNEL_ACCESS_TOKEN` | from step 1                                            |
   | `LINE_CHANNEL_SECRET`       | from step 1                                            |
   | `USER_LINE_ID`              | your user ID from step 1                               |
   | `SUPABASE_URL`              | from step 2                                            |
   | `SUPABASE_SERVICE_ROLE_KEY` | from step 2                                            |
   | `CRON_API_KEY`              | a long random string, e.g. from `openssl rand -hex 32` |
   | `TIMEZONE`                  | `Asia/Taipei` (optional, this is the default)          |

3. Redeploy so the variables take effect, then open `https://<your-app>.vercel.app/api/health`.

## 4. LINE webhook

1. LINE console > Messaging API: set **Webhook URL** to `https://<your-app>.vercel.app/api/webhook`.
2. Click **Verify** (should succeed) and turn on **Use webhook**.
3. Add the bot as a friend (QR code on the same page). It replies with the help text.

## 5. Cron jobs (cron-job.org)

Create three jobs. For each one: method GET, add a request header
`X-API-Key: <your CRON_API_KEY>`, and set the job's **time zone** to yours (e.g. Asia/Taipei).

| Title           | URL                                                      | Schedule        |
| --------------- | -------------------------------------------------------- | --------------- |
| Morning summary | `https://<your-app>.vercel.app/api/cron/daily-reminder`  | every day 05:30 |
| Reminder check  | `https://<your-app>.vercel.app/api/cron/hourly-reminder` | every 5 minutes |
| Cleanup         | `https://<your-app>.vercel.app/api/cron/cleanup`         | every day 03:00 |

Each run answers with JSON such as `{"success":true,"reminders":{"sent":1,...}}`, which
cron-job.org shows in the job history. A `401` means the header is missing or wrong.

Using Vercel Cron instead: see "Scheduling the cron jobs" in the README (UTC schedules,
`CRON_SECRET`, and the Hobby-plan once-a-day limit).

## 6. Try it

```
help
add Test task today 23:00
add "Weekly meeting" at 10:00 am every Monday
list
update 1 to 22:30
delete 1
```

To check reminders, add a task about 70 minutes ahead; the reminder arrives on the first
reminder-check run after it is due.

## Troubleshooting

| Symptom                                           | Check                                                                                  |
| ------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Webhook "Verify" fails                            | URL ends in `/api/webhook`; latest deployment is live                                  |
| 401 "Invalid signature" in Vercel logs            | `LINE_CHANNEL_SECRET` matches the channel                                              |
| Bot says "this is a private assistant"            | your user ID is in `USER_LINE_ID`                                                      |
| Database / permission errors                      | `SUPABASE_SERVICE_ROLE_KEY` is set (not the anon key); schema was run                  |
| No reminders                                      | cron job history (401 = API key header); `TIMEZONE`; task was in the future when added |
| Reminder wording "starts in 55 min" instead of 60 | normal - depends on when the reminder check runs                                       |
