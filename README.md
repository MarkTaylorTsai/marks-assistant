# Mark's Assistant - LINE Bot

[![CI](https://github.com/MarkTaylorTsai/marks-assistant/actions/workflows/ci.yml/badge.svg)](https://github.com/MarkTaylorTsai/marks-assistant/actions/workflows/ci.yml)

A personal reminder assistant on LINE. Tell it about tasks in plain commands and
it reminds you an hour before each one, sends a summary of the day at 5:30 AM,
and gives important ("special") tasks extra reminders. Runs on Vercel
serverless functions with a Supabase (PostgreSQL) database.

## Features

- **Morning summary** at 5:30 AM (your time zone) with all of today's tasks
- **1-hour-before reminder** for every task
- **Special tasks**: an extra reminder 1 day before and at 5:30 AM on the day
- **Recurring tasks**: daily, weekly, every 2 weeks, monthly (on a date or e.g. the first Sunday)
- **Views**: today, tomorrow, this week, this month, all upcoming
- **Cleanup**: one-time tasks are deleted a day after they happen
- **Private**: only the LINE user(s) in `USER_LINE_ID` can use it

## Tech stack

- **Runtime**: Node.js 20+ (ES modules) on Vercel serverless functions
- **Messaging**: LINE Messaging API via [`@line/bot-sdk`](https://github.com/line/line-bot-sdk-nodejs) v11
- **Database**: Supabase (PostgreSQL) via `@supabase/supabase-js`
- **Dates**: `moment-timezone` (all date maths in `TIMEZONE`)
- **Tooling**: `node --test`, ESLint (flat config), Prettier, GitHub Actions, Dependabot

## Commands

Send these to the bot in LINE. `help` shows the same list in the chat.

| Command                                        | What it does                                                 |
| ---------------------------------------------- | ------------------------------------------------------------ |
| `today` / `tomorrow` / `week` / `month`        | Tasks in that period (recurring tasks included)              |
| `list`                                         | All upcoming tasks, numbered                                 |
| `ids`                                          | Just the numbers and titles                                  |
| `add {title} [date] [time] [repeat] [special]` | Add a task                                                   |
| `update {number or "title"} ...`               | Change a task                                                |
| `delete {number or "title"}`                   | Delete a task (a recurring task is deleted with all repeats) |

The numbers shown in `list` (and in `[ ]` in the other views) are what `update` and `delete` use.

### Adding tasks

The title can be in quotes or not. The words "at" and "on" are optional.

```
add Dentist 2026-09-20 15:00
add "Gym session" at 7:00 am
add Buy groceries tomorrow 6pm
add Team meeting 2:30 pm special
add "Weekly review" at 9:00 am every Monday
add Standup 9:30 every 2 weeks on Monday
add Rent 15th of every month
add "Monthly report" on first Sunday of every month special
add 看牙醫 12/20 3pm
```

- **Date**: `YYYY-MM-DD`, `M/D`, `Dec 25`, `today`, `tomorrow`, a weekday (`Monday` = the coming one), `next Monday` (the one after that)
- **Time**: `15:00`, `3pm`, `3:30 pm`, `noon`. Without a date, the next time the clock shows it. Without a time, 9:00 AM.
- **Repeat**: `daily`, `weekly`, `every Monday`, `biweekly`, `every 2 weeks on Monday`, `every other Friday`,
  `monthly`, `15th of every month`, `first Sunday of every month`, `last Friday of the month`, `monthly first Saturday`
- **special**: adds the 1-day-before and 5:30 AM reminders

### Changing and deleting

```
update 1 to 3pm                     # same day, new time
update "Gym" to tomorrow 10:00
update 2 title "Dentist (Dr. Lin)"
update 2 notes "Bring the insurance card"
update 2 description "Cleaning"
update 3 special                    # or: update 3 not special
update 3 every Friday               # make it repeat (or change the rule)
update 3 not recurring              # stop repeating
delete 1
delete "Gym"
```

## How it works

```
LINE app ──> /api/webhook ──> lib/line-bot.js ──> Supabase (tasks, reminders)
scheduler ──> /api/cron/*  ──> lib/reminder-scheduler.js ──> LINE push messages
```

- A task is one row in `tasks`. A **recurring** task is also one row: its `scheduled_time`
  is the next occurrence. After an occurrence passes, the reminder check moves it to the
  following one and creates its reminders. Views expand repeats on the fly.
- Each reminder is a row in `reminders`. The reminder check sends the ones that are due,
  marks them as sent (so overlapping runs never send twice) and skips ones that are
  more than 90 minutes late or whose task has already started.
- All dates are handled in `TIMEZONE` (default `Asia/Taipei`), independent of the
  server's time zone (UTC on Vercel).

### Project structure

```
api/
  webhook.js               LINE webhook (signature check on the raw body)
  health.js                health check
  tasks/[id].js            PUT/PATCH a task from scripts (needs the API key)
  cron/
    daily-reminder.js      5:30 AM summary + due reminders
    hourly-reminder.js     reminder check (run every 5-15 minutes)
    special-reminder.js    alias of the reminder check, for old setups
    cleanup.js             daily cleanup
lib/
  line-bot.js              commands, replies, morning summary
  line-client.js           LINE API client with retries
  nlp-parser.js            add / update / delete command parser
  recurrence.js            repeat rules (next occurrence, expansion)
  task-views.js            numbered list and today/week/month views
  reminder-plan.js         which reminders a task gets, staleness rule
  reminder-scheduler.js    create / send / roll forward reminders
  format.js                message text
  database.js              Supabase queries
  auth.js, security.js, cron-handler.js
test/                      node --test unit and flow tests (no network)
supabase-schema.sql        database schema (re-runnable, migrates old data)
```

## Setup

See [DEPLOYMENT.md](DEPLOYMENT.md) for a step-by-step guide. In short:

1. **LINE**: create a Messaging API channel; note the channel access token, channel secret and your user ID.
2. **Supabase**: create a project and run `supabase-schema.sql` in the SQL editor; note the
   project URL and the **service_role** key.
3. **Vercel**: deploy this repo and set the environment variables below.
4. **LINE webhook**: set it to `https://<your-app>.vercel.app/api/webhook` and turn on "Use webhook".
5. **Scheduler**: create the cron jobs below.

### Environment variables

Also listed in [.env.example](.env.example).

| Variable                    | Description                                                                       | Required               |
| --------------------------- | --------------------------------------------------------------------------------- | ---------------------- |
| `LINE_CHANNEL_ACCESS_TOKEN` | LINE channel access token                                                         | Yes                    |
| `LINE_CHANNEL_SECRET`       | LINE channel secret (webhook signature)                                           | Yes                    |
| `USER_LINE_ID`              | Your LINE user ID; only these users may use the bot (comma-separated for several) | Yes                    |
| `SUPABASE_URL`              | Supabase project URL                                                              | Yes                    |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase service_role key (server only)                                           | Yes                    |
| `CRON_API_KEY`              | Secret for the cron endpoints and the task API                                    | Yes (or `CRON_SECRET`) |
| `CRON_SECRET`               | Set this instead/as well if you use Vercel Cron                                   | No                     |
| `TIMEZONE`                  | Your time zone (default `Asia/Taipei`)                                            | No                     |
| `SUPABASE_ANON_KEY`         | Old fallback; has no access with the current schema                               | No                     |

### Scheduling the cron jobs

The endpoints accept `GET` or `POST` and need the key as a header:
`X-API-Key: <CRON_API_KEY>` (or `Authorization: Bearer <key>`; `?api_key=` also works
but ends up in logs).

**Option A - cron-job.org (free, works on Vercel Hobby).** Set each job's time zone to
yours (e.g. Asia/Taipei) in the job settings:

| Job             | URL                         | Schedule (your time)        |
| --------------- | --------------------------- | --------------------------- |
| Morning summary | `/api/cron/daily-reminder`  | `30 5 * * *`                |
| Reminder check  | `/api/cron/hourly-reminder` | `*/5 * * * *` (every 5 min) |
| Cleanup         | `/api/cron/cleanup`         | `0 3 * * *`                 |

The reminder check sends a reminder on its first run after the reminder is due, so run it
every 5-15 minutes; hourly runs can make the "1 hour before" reminder up to 59 minutes late.
`/api/cron/special-reminder` still works but is no longer needed.

**Option B - Vercel Cron.** Vercel runs cron jobs in **UTC** and only once a day on the
Hobby plan, so the 5-minute reminder check needs a Pro plan (or cron-job.org for that one).
Set `CRON_SECRET` and add to `vercel.json` (times below are for Asia/Taipei, UTC+8):

```json
"crons": [
  { "path": "/api/cron/daily-reminder", "schedule": "30 21 * * *" },
  { "path": "/api/cron/hourly-reminder", "schedule": "*/5 * * * *" },
  { "path": "/api/cron/cleanup", "schedule": "0 19 * * *" }
]
```

## Development

```bash
npm ci            # install exact versions from package-lock.json
npm test          # unit and flow tests, no network or credentials needed
npm run dev       # vercel dev on http://localhost:3000 (needs a .env, see .env.example)
```

To try the webhook from LINE locally, expose the dev server (e.g. `ngrok http 3000`) and
set the ngrok URL + `/api/webhook` as the webhook URL in the LINE console.

### Scripts

| Script                 | What it does                                   |
| ---------------------- | ---------------------------------------------- |
| `npm test`             | Run all tests with Node's built-in test runner |
| `npm run lint`         | ESLint                                         |
| `npm run format`       | Format everything with Prettier                |
| `npm run format:check` | Check formatting (used in CI)                  |
| `npm run check`        | Lint + format check + tests                    |
| `npm run dev`          | Local Vercel dev server (`npx vercel dev`)     |

### Testing

The tests in `test/` cover the command parser (every example in this README and in the
in-chat help), recurrence rules, the reminder plan, the views and numbering, cron and API
key checks, the webhook signature check, the task API, the LINE client's retries and the
full add/list/update/delete and reminder flows against in-memory stand-ins for Supabase
and LINE. They pass in any machine time zone. GitHub Actions runs lint, the format check
and the tests on Node 20 and 22 for every push and pull request.

### Deployment

The app is a set of Vercel serverless functions (`api/`), so it is deployed by connecting
the repo to Vercel; there is no long-running server and therefore no Dockerfile. See
[DEPLOYMENT.md](DEPLOYMENT.md).

## Troubleshooting

- **Bot does not answer**: check the webhook URL and "Use webhook" in the LINE console,
  that `LINE_CHANNEL_SECRET` is right (wrong secret = 401 in the Vercel logs) and that your
  user ID is in `USER_LINE_ID` (others get "this is a private assistant").
- **Database errors**: run `supabase-schema.sql` again and check `SUPABASE_SERVICE_ROLE_KEY`.
  The anon key has no access by design.
- **No reminders**: check the cron jobs' history; a 401 means the API key header is missing
  or wrong. Reminders more than 90 minutes late are skipped on purpose.

## License

MIT
