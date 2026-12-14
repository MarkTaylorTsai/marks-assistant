# Security

## Reporting a vulnerability

Please do not open a public issue for security problems. Report them privately through
the repository's **Security** tab ("Report a vulnerability") or contact the maintainer
directly. Only the latest code on the default branch is supported.

## What protects Mark's Assistant

1. **LINE signature verification** - `/api/webhook` computes the HMAC-SHA256 of the
   raw request body with `LINE_CHANNEL_SECRET` and rejects requests whose
   `X-Line-Signature` does not match (401). The raw bytes are used, not re-serialised
   JSON, so valid requests are never rejected and forged ones never pass.
2. **Allowed users** - only the LINE user IDs in `USER_LINE_ID` can use the bot. Anyone
   else who adds it gets "this is a private assistant" and nothing is stored.
3. **Cron and task API authentication** - `/api/cron/*` and `/api/tasks/:id` need
   `CRON_API_KEY` (or Vercel's `CRON_SECRET`) as `X-API-Key` or `Authorization: Bearer`.
   Keys are compared in constant time. If no key is configured, every request is refused.
   The task API additionally needs the owner's LINE user ID in `X-User-Id`; the user ID
   alone is not a secret and is never accepted as authentication.
4. **Database access** - the functions use the Supabase service_role key from server-side
   environment variables. Row Level Security is enabled with no policies for the
   `anon`/`authenticated` roles, so the public anon key can read or write nothing.
   Every query is also filtered by `user_id` in the code.
5. **No secrets in logs** - request headers (which carry the cron key) are not logged.
   Prefer the header over the `?api_key=` query parameter, because URLs are logged by
   Vercel and cron services.
6. **Input limits** - commands up to 1000 characters, titles up to 200, notes and
   descriptions up to 1000, request bodies up to 1 MB (64 KB for the task API).
   Task text is only ever sent back as plain LINE text.
7. **Rate limiting** - a simple in-memory limit per IP (120/min on the webhook, since LINE
   shares a few IPs; 10/min on the task API). It is per serverless instance, so it only
   slows down a single noisy client.
8. **Security headers** - `nosniff`, `X-Frame-Options: DENY`, a `default-src 'none'` CSP,
   HSTS and `Cache-Control: no-store` on every response.

## Keeping it safe

- Keep all keys in Vercel's environment variables; never commit `.env` (it is in `.gitignore`).
- Use a long random `CRON_API_KEY` (e.g. `openssl rand -hex 32`).
- The service_role key gives full database access - never put it in a browser, an app or a URL.
- Watch the Vercel logs for `🔒 Security event` lines (`invalid_line_signature`,
  `unauthorized_cron_access`, `unauthorized_task_api_access`).

## If a secret leaks

| Secret                         | What to do                                                                             |
| ------------------------------ | -------------------------------------------------------------------------------------- |
| `LINE_CHANNEL_ACCESS_TOKEN`    | Reissue it in the LINE console, update Vercel, redeploy                                |
| `LINE_CHANNEL_SECRET`          | Reissue it in the LINE console (Basic settings), update Vercel, redeploy               |
| `SUPABASE_SERVICE_ROLE_KEY`    | Rotate the JWT secret / API keys in Supabase, update Vercel, redeploy; review the data |
| `CRON_API_KEY` / `CRON_SECRET` | Set a new value in Vercel and in every cron job, redeploy                              |

## Reporting a problem

Please report security issues privately to the maintainer instead of opening a public issue.
