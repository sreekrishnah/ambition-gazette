# Deployment

Updated 2026-12-04. Nothing here has been run on a hosted environment since the move to a Relate-only core; the first deploy should be treated as a test.

## The one thing to get right: Relate's disk

Relate runs inside the API process and stores everything in the directory named by `RELATE_DATABASE_PATH`: the news corpus, ambitions, assumptions, judgements, decisions, actions, briefings and memory. **That directory is the only copy.** Postgres holds accounts, daily limits, job logs and review notifications, and nothing that could rebuild a plan.

- Use a **persistent volume** (Render paid disk, Fly or Railway volume, a VM disk) and **back it up** (copy the directory while the API is stopped, or snapshot the volume). Relate allows one writer, so run exactly one API instance.
- **Do not use an ephemeral disk** (Render's free tier). Every redeploy would wipe every user's plan and actions. The earlier design could restore them from Postgres; this one cannot.
- What is rebuilt after a restart without loss: market-factor vectors (re-embedded at startup) and assumption-to-factor links (re-linked in the background), so indirect exposure can look thinner for the first minutes.
- There is no graceful-shutdown flush any more because there is no queue: a write is either in the Relate transaction or it is not.

## Parts

| Part | Host | Notes |
|---|---|---|
| App (`app/`) | Vercel | Set `NEXT_PUBLIC_API_URL` and `INTERNAL_API_URL` to the API's public URL. Leave `NEXT_PUBLIC_DEMO_MODE=false`. |
| API (`api/`) | A host with a persistent disk | Build `npm install && npm run build`, start `npm start`. Variables as in `api/.env.example`: `GEMINI_API_KEY`, `AUTH_SECRET` (32+ chars), `CRON_SECRET`, `RELATE_DATABASE_PATH`, optional `FRONTEND_URL`, `API_PUBLIC_URL`. |
| Accounts and limits | Postgres (Supabase) | Default `STORAGE=supabase`: set `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL` and run `npm run migrate` from `api/`. Or `STORAGE=relate`: these tables go into Relate too and no Postgres is needed. |
| Daily run | GitHub Actions | `.github/workflows/daily-batch.yml`; set repository secrets `API_PUBLIC_URL` and `CRON_SECRET`. A host that sleeps when idle can miss the built-in 06:00 timer; the Actions schedule wakes it. |
| Email | SMTP relay on port 2525 | Many free hosts block ports 25, 465 and 587. Set `SMTP_*` and `MAIL_FROM`. |

## Not verified

The Postgres accounts path was exercised on a development database only (the running API read a user from it). Review notifications and the SMTP send have been tested against stand-ins, not a live server. The CI workflow has not run on GitHub.

For judges: do not look at a deployment to see the data model. Use the committed `graph-store/` (see the [README](../README.md)) or the [browser demo](../demo/).
