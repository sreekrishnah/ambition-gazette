# Deployment

Updated 2026-12-04. Nothing here has been run on a hosted environment since the move to a Relate-only core; the first deploy should be treated as a test.

## The one thing to get right: Relate's disk

Relate runs inside the API process and stores everything in the directory named by `RELATE_DATABASE_PATH`: the news corpus, ambitions, assumptions, judgements, decisions, actions, briefings and memory. **That directory is the only copy.** Postgres holds accounts, daily limits, job logs and review notifications, and nothing that could rebuild a plan.

- Use a **persistent volume** (Render paid disk, Fly or Railway volume, a VM disk) and **back it up** (copy the directory while the API is stopped, or snapshot the volume). Relate allows one writer, so run exactly one API instance.
- **Do not use an ephemeral disk** (Render's free tier). Every redeploy would wipe every user's plan and actions. The earlier design could restore them from Postgres; this one cannot.
- What is rebuilt after a restart without loss: market-factor vectors (re-embedded at startup) and assumption-to-factor links (re-linked in the background), so indirect exposure can look thinner for the first minutes.
- There is no graceful-shutdown flush any more because there is no queue: a write is either in the Relate transaction or it is not.

## Vercel (app) and Render (API)

- **Free tier (what `render.yaml` uses now):** works, with limits. There is no persistent disk and the service sleeps after about 15 minutes idle, so the container filesystem resets on every sleep or redeploy, and the first request after a sleep takes about a minute. The image therefore reseeds on wake: it carries the committed `graph-store/` (real news, starter plans, market factors and propagation edges) and starts from it each time, so the API boots with data and sign-up works. After the API starts, `docker-entrypoint.sh` recreates the two public demo logins (Mery and Joe) with their ambitions, assumptions and a set of actions in every status, through the public API (`scripts/wake-seed.mjs`, `scripts/seed-demo-actions.mjs`); this takes a minute or two and needs the Gemini key for the ambitions, and `SEED_DEMO=0` turns it off. What is lost on each wake: every other account, plan, action and briefing made since, and the demo accounts' 1000-article corpus and briefings (those need the news providers and Gemini to rebuild and live on the local machine, so show them from the local app). To keep data, change `plan` to `starter`, add a disk at `/var/data` and set `RELATE_DATABASE_PATH=/var/data/reality`.

- **Render must be a paid web service with a disk.** Free web services have no persistent disk (and sleep), so every redeploy would delete every plan. Use a paid instance, attach a disk (for example mounted at `/var/data`), set `RELATE_DATABASE_PATH=/var/data/reality`, and keep **exactly one instance** (Relate allows one writer). A deploy restarts the process, so there is a few seconds of downtime per release.

**Connecting them, in this order** (each side needs the other's URL, so one value is filled in twice):
1. Render: create the service (settings above) with `GEMINI_API_KEY`, `AUTH_SECRET` (32+ random characters), `CRON_SECRET`, `RELATE_DATABASE_PATH`, `STORAGE=relate` (no Postgres needed) and `NODE_ENV=production`. Deploy. Open `https://<service>.onrender.com/api/health`; it must answer. Set `API_PUBLIC_URL` to that URL.
2. Vercel: import the repo, root directory `app`, set `NEXT_PUBLIC_API_URL` and `INTERNAL_API_URL` to the Render URL. Deploy and note the Vercel URL.
3. Render again: set `FRONTEND_URL` to the Vercel URL (exact origin, no trailing slash) and redeploy. Without this the browser blocks every call from the app with a CORS error.
4. Open the Vercel URL, sign in, and confirm the dashboard loads and the voice widget connects.

- **Render settings:** Runtime **Docker**, Dockerfile `api/Dockerfile`, Docker build context the repository root, health check path `/api/health`. Render sets `PORT`; the API reads it. Do not use the native Node runtime: Relate's Linux library needs glibc 2.39 or newer and Render's native image is older (`GLIBC_2.39 not found`), so the Dockerfile uses Debian trixie. Leave the start command empty.
- **Vercel settings:** root directory `app`; set `NEXT_PUBLIC_API_URL` and `INTERNAL_API_URL` to the Render URL (https, no trailing slash).
- **CORS:** set `FRONTEND_URL` on Render to the exact production Vercel origin. The API allows one origin, so Vercel preview URLs are blocked from calling it unless you change that.
- **Voice (Socket.IO):** the browser connects straight to the Render URL; Vercel does not proxy WebSockets, which is fine. Render supports WebSockets without extra settings.
- **Daily run:** a paid Render service does not sleep, so the built-in 06:00 timer works; the GitHub Actions trigger is a harmless backup.
- **Backups:** Render disk snapshots, or stop the service and copy the directory. Test a restore before relying on it.

## Parts

| Part | Host | Notes |
|---|---|---|
| App (`app/`) | Vercel | Set `NEXT_PUBLIC_API_URL` and `INTERNAL_API_URL` to the API's public URL. Leave `NEXT_PUBLIC_DEMO_MODE=false`. |
| API (`api/`) | A host with a persistent disk | Docker (`api/Dockerfile`). Variables as in `api/.env.example`: `GEMINI_API_KEY`, `AUTH_SECRET` (32+ chars), `CRON_SECRET`, `RELATE_DATABASE_PATH`, optional `FRONTEND_URL`, `API_PUBLIC_URL`. |
| Accounts and limits | Postgres (Supabase) | Default `STORAGE=supabase`: set `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL` and run `npm run migrate` from `api/`. Or `STORAGE=relate`: these tables go into Relate too and no Postgres is needed. |
| Daily run | GitHub Actions | `.github/workflows/daily-batch.yml`; set repository secrets `API_PUBLIC_URL` and `CRON_SECRET`. A host that sleeps when idle can miss the built-in 06:00 timer; the Actions schedule wakes it. |
| Email | SMTP relay on port 2525 | Many free hosts block ports 25, 465 and 587. Set `SMTP_*` and `MAIL_FROM`. |

## Not verified

The Postgres accounts path was exercised on a development database only (the running API read a user from it). Review notifications and the SMTP send have been tested against stand-ins, not a live server. CI first failed at `npm ci` (the API lockfile lacked Linux optional packages), was fixed, and has passed on GitHub since 5 Dec 2026 (CI workflow, three pushes).

For judges: do not look at a deployment to see the data model. Use the committed `graph-store/` (see the [README](../README.md)) or the [browser demo](../demo/).
