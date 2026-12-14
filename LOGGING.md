# Logging

The functions log to stdout/stderr, which Vercel shows under **Deployments > Functions /
Logs**. Lines start with an emoji so they are easy to scan:

| Prefix      | Meaning                                                                                           |
| ----------- | ------------------------------------------------------------------------------------------------- |
| `⏱️` / `✅` | cron job started / finished, with its counts                                                      |
| `⚠️`        | something was skipped or retried (e.g. LINE API retry, message from a user not in `USER_LINE_ID`) |
| `❌`        | an operation failed; the line names the task or reminder ID and the error message                 |
| `🔒`        | security event (bad LINE signature, missing/wrong API key)                                        |

## What each cron run reports

Every cron endpoint answers with JSON and logs the same numbers, for example:

```
⏱️ Cron job "reminder-check" started
✅ Reminder run finished: { due: 2, sent: 1, skipped: 1, failed: 0 }
✅ Cron job "reminder-check" finished { duration: '412ms', recurring: { due: 0, advanced: 0, failed: 0 }, reminders: { ... } }
```

- `reminders.sent` - reminders pushed to LINE
- `reminders.skipped` - reminders that were more than 90 minutes late or whose task had already started (not sent, marked `skipped` in the table)
- `reminders.failed` - LINE refused the push; the reminder is released and retried on the next run
- `recurring.advanced` - recurring tasks moved on to their next occurrence

## What is not logged

- Request headers (they carry the cron API key) and message bodies of webhook requests
- Secrets or tokens of any kind

Task and reminder IDs appear in error lines so problems can be traced; Vercel keeps logs
only for a limited time.
