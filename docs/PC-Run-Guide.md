# PC run guide

How to run the finished product on your Windows PC from the `build/complete-product` branch: first on the built-in fake model (no key, no cost), then with real keys. Commands are PowerShell, from the repository root (`ai-web-lead-manager`) unless a step says otherwise. macOS and Linux notes are at the end.

Checked on 21 Dec 2026: every step below was run on the build machine with the fake model (fresh database, migrations, first super-admin, all four processes, sign-in, a website, a document, chats through the widget, a lead extracted by the worker, the Usage page and the weekly report). The real-key steps were not run there, because no key was used on this branch.

## What will be running

```
Browser ── http://localhost:5173 ── web (Vite) ──/api──> api :4000 ──> ai :8000 ──> fake model or Claude
                                                          │   worker (no port)
                                                          └── PostgreSQL :5432 + Redis :6379 (Docker)
```

| Part | Folder | Port | Started with |
|---|---|---|---|
| Database (PostgreSQL 18 + pgvector) and Redis | repo root | 5432, 6379 | `docker compose up -d` |
| AI service (Python, FastAPI) | `services\ai` | 8000 | `uvicorn app.main:app --reload --port 8000` |
| API (Node, Express) | `apps\api` | 4000 | `npm run dev` |
| Worker (ends idle chats, extracts leads, reads documents, sends webhooks) | `apps\api` | none | `npm run worker` |
| Web: dashboard, sign-in, widget demo page | `apps\web` | 5173 | `npm run dev` |

## Conditions before you start

| You need | Version | Check with |
|---|---|---|
| Windows 10 or 11 with PowerShell | | |
| Git | any recent | `git --version` |
| Docker Desktop, running | any recent | `docker compose version` |
| Node.js | **24 LTS** or newer (the apps refuse older) | `node --version` |
| Python | **3.14** (3.11 or newer works) | `py -3.14 --version` |
| Free ports | 5432, 6379, 8000, 4000, 5173 | close anything else using them |
| Free memory | about 4 GB | |
| Only for real AI | a Claude API key, and a **monthly spend limit set in the Claude Console first** | |

If you ran Phase 1 from `main` before, you already have most of this. The database is new: Docker must be running.

## 1. Get the branch

```powershell
git fetch origin
git switch build/complete-product
git pull
```

## 2. Start the database and Redis

```powershell
docker compose up -d
docker compose ps
```

Wait until both show `healthy`. The data lives in a Docker volume; `docker compose down -v` deletes it (a full reset).

## 3. AI service, once

```powershell
cd services\ai
py -3.14 -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements-dev.txt
Copy-Item .env.example .env
cd ..\..
```

If you already had a `.venv` from Phase 1, run the `pip install` line again: Phase 2 to 11 added packages.

Open `services\ai\.env` and set:

```
LLM_PROVIDERS=fake
INTERNAL_TOKEN=pick-any-long-random-text
```

`fake` answers every AI task with canned text, so the whole product runs with no key and no cost. `INTERNAL_TOKEN` is a shared secret between the AI service and the API (used by the search tool and the team assistant); the same value goes in the API's `.env`.

## 4. API and worker, once

```powershell
cd apps\api
npm install
Copy-Item .env.example .env
cd ..\..
```

Open `apps\api\.env` and set:

```
INTERNAL_TOKEN=the same text as in services\ai\.env
ADMIN_TOKEN=another-long-random-text
REDIS_URL=redis://localhost:6379
CONVERSATION_IDLE_MINUTES=1
```

`CONVERSATION_IDLE_MINUTES=1` makes a chat end (and its lead appear) one minute after the visitor stops typing, instead of ten; good for trying it. Leave `DATABASE_URL` as it is: it matches `docker-compose.yml`.

Create the tables and your super-admin account:

```powershell
cd apps\api
npm run migrate
npm run create-admin -- you@example.com "Your Name"
cd ..\..
```

`migrate` should end with `Done: 14 migration(s).` `create-admin` asks for a password (at least 10 characters) and prints `Super-admin ready`.

## 5. Web, once

```powershell
cd apps\web
npm install
cd ..\..
```

No `.env` needed.

## 6. Run it: four terminals

Start them in this order, each from the repository root.

**Terminal 1, AI service**

```powershell
cd services\ai; .venv\Scripts\Activate.ps1
uvicorn app.main:app --reload --port 8000
```

Up when http://localhost:8000/health shows `{"status":"ok"}`.

**Terminal 2, API**

```powershell
cd apps\api; npm run dev
```

Up when it prints `API listening on http://localhost:4000 (AI service: http://localhost:8000, database ready)`.

**Terminal 3, worker**

```powershell
cd apps\api; npm run worker
```

Prints `Worker started (idle chats end after 1 min)` and `Job queue: Redis`.

**Terminal 4, web**

```powershell
cd apps\web; npm run dev
```

Up when Vite prints `Local: http://localhost:5173/`.

## 7. Check it works (about 10 minutes)

1. **Sign in:** http://localhost:5173/login with the email and password from `create-admin`. You land on the dashboard of the Default business, and you can open the super-admin panel at http://localhost:5173/admin.
2. **Business profile:** Settings: fill in what the business does and a product with a price, for example `Birthday cake: Rs 1,200 per kg`. Save.
3. **A document:** Knowledge > upload a small `.md`, `.txt`, `.html` or `.pdf` (a price list or FAQ). Within a few seconds its status is `ready` (the worker read it).
4. **A website:** Websites > Add, name it, leave allowed origins empty for now. Copy its site key (`site_...`).
5. **The widget:** open `http://localhost:5173/demo.html?siteKey=site_...` (your key). The chat launcher appears bottom right. Ask a question, give a budget, then a name and an email.
6. **The lead:** wait one minute, then open Leads. The chat shows up as a lead with a score and a short summary; click it to see the conversation, the sources used and the cost.
7. **The rest of the dashboard:** Analytics, Usage (cost, speed, cached share), Team (invite someone), Integrations, Assistant (turn the feature on first in the admin panel).
8. **Weekly report:** `cd apps\api; npm run weekly-report -- default`.

With the fake model, the replies are canned ("Do you have a budget range in mind?") and the lead fields come from simple patterns. That proves the plumbing, not the quality: quality needs a real model (step 9).

## 8. Run the tests

None of these call a real AI provider. The API tests need the Docker database running (step 2).

```powershell
cd services\ai; .venv\Scripts\Activate.ps1; ruff check .; pytest; cd ..\..
cd apps\api; npm run typecheck; npm test; cd ..\..
cd apps\web; npm run typecheck; npm test; npm run build; cd ..\..
```

Expected on 21 Dec 2026: 225 Python tests, 230 API tests, 57 web tests, all passing. One test: `pytest tests/test_safety.py -k links`, `npx vitest run tests/db/privacy.test.ts`.

## 9. Switch from the fake model to real keys

1. Set a **monthly spend limit** in the Claude Console (console.anthropic.com > Settings > Limits). Do this first.
2. In `services\ai\.env`:

   ```
   LLM_PROVIDERS=anthropic
   LLM_API_KEY=sk-ant-...
   ```

   Optional fallback: add `OPENAI_API_KEY=...` and `LLM_PROVIDERS=anthropic,openai`. Optional local model: install Ollama, `ollama pull llama3.2`, add `ollama` to `LLM_PROVIDERS`.
3. Restart terminal 1. Chat again on the demo page: replies now come from Claude, and Usage shows real cost.
4. Better search (optional): `EMBEDDING_PROVIDER=voyage` and `VOYAGE_API_KEY=...` in `services\ai\.env`. Then delete and upload your documents again, because vectors made by the fake embedder don't match Voyage's.
5. Run the evals once, so you know the quality on your key (a few cents):

   ```powershell
   cd services\ai; .venv\Scripts\Activate.ps1
   python -m evals.run_extraction --providers anthropic --check
   python -m evals.run_injection
   python -m evals.run_retrieval --faithfulness
   python -m experiments.caching --live
   python -m evals.run_intent
   ```

Only `services\ai\.env` holds AI keys. Never commit `.env` files (they are git-ignored).

## 10. Optional features and what each needs

| Feature | Turn on | Needs |
|---|---|---|
| Tracing (see each request's steps) | `docker compose --profile tracing up -d`, then `OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318` in both `.env` files; open http://localhost:16686 | nothing else |
| Sending approved emails | `EMAIL_PROVIDER=resend`, `EMAIL_FROM`, `RESEND_API_KEY` in `apps\api\.env` | a Resend account and a verified sending domain; with `log` (default) emails are only written to the API's log |
| HubSpot | `HUBSPOT_CLIENT_ID`, `HUBSPOT_CLIENT_SECRET`, `HUBSPOT_REDIRECT_URI=http://localhost:5173/api/integrations/hubspot/callback`, `INTEGRATIONS_KEY` (64 hex characters: `-join ((1..32) | % { '{0:x2}' -f (Get-Random -Max 256) })`) | a HubSpot developer app with that redirect address and the scopes listed at the top of `apps\api\src\integrations\hubspot.ts`; then the CRM feature in the admin panel |
| Webhooks | the webhooks feature in the admin panel; Integrations > Webhooks | an `https://` receiver (on a PC, a tunnel such as ngrok or a request inspector) |
| Team assistant | the agent feature in the admin panel | a real model works best; the fake one does one search and answers |
| A/B tests, FAQ answer cache | the abTests and answerCache features in the admin panel | at least 100 chats per variant before an A/B result means anything |
| Alerts | `ALERT_EMAIL`, `DAILY_SPEND_ALERT_USD` in `apps\api\.env` | email sending (above) for the emails; the `ALERT` log lines appear either way |
| Load test | install k6, then `$env:K6_NO_USAGE_REPORT="true"; k6 run -e BASE_URL=http://localhost:4000 -e SITE_KEY=site_... loadtest/chat.js` | raise `RATE_LIMIT_PER_IP` and `RATE_LIMIT_PER_SITE` in `apps\api\.env` first; use the fake model |
| Intent model on Colab | upload `services\ai\evals\golden\intent.jsonl` and `services\ai\notebooks\intent_lora.ipynb` to Colab | a free Colab GPU |

## 11. Production (when you are ready)

- One server: `deploy\docker-compose.yml` with `deploy\.env` (from `deploy\.env.example`), and `scripts/deploy-compose.sh` on the server. HTTPS comes from Caddy. Backups: `docker compose --profile backup up -d`.
- AWS: `infra\terraform\README.md`, then `.github\workflows\deploy.yml` deploys every merge to `main`.
- Before the first real business: `docs\Runbook.md`, `docs\Privacy-and-Retention.md`, and `docs\pilot\`.

Not done on the build machine: building the Docker images (no Docker engine there; CI builds them on every push), and `terraform plan`/`apply` (the AWS provider couldn't be downloaded there). Expect to fix small things the first time you run those.

## 12. Limits to know

- The fake model is for plumbing only. Never judge quality, run evals or measure cost with it.
- The internal test chat at http://localhost:5173/ is for development (`DEV_CHAT=true`); production turns it off.
- With `REDIS_URL` empty the job queue and rate limits use PostgreSQL and memory instead; both work on a PC.
- Rate limits (20 messages a minute per visitor IP) apply to the widget on your PC too; you may hit them when testing fast.
- One flaky test was seen once under full-suite load (`leads-dashboard.test.ts`, the A/B test) and passed on every rerun; and in 2 of 10 load-test runs about 1% of chat turns failed with a history error that was not reproduced again (docs/Build-Progress.md, Open issues). The API now logs the details if it happens.

## 13. Troubleshooting

| What you see | Cause | Fix |
|---|---|---|
| API exits with a database error | Docker isn't running, or the database isn't healthy yet | `docker compose ps`; start Docker Desktop; wait for `healthy` |
| `Activate.ps1 cannot be loaded` | PowerShell blocks scripts | `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` once |
| Widget says "Sorry, I can't answer right now" | AI service down, or `LLM_PROVIDERS` names a provider with no key | check terminal 1; with no key use `LLM_PROVIDERS=fake` |
| Widget shows nothing on the demo page | no or wrong `?siteKey=`, or the website's allowed origins don't include `http://localhost:5173` | copy the key again; leave allowed origins empty while testing |
| Document stays `pending` | the worker isn't running | start terminal 3 |
| No lead appears | the chat hasn't been quiet for `CONVERSATION_IDLE_MINUTES` yet, or the worker isn't running | wait, or check terminal 3 |
| `401` everywhere in the dashboard | signed out (sessions last 30 days, or a password change signed you out) | sign in again |
| Knowledge search returns nothing after switching to Voyage | old vectors from the fake embedder | delete and upload the documents again |
| `npm test` in apps\api fails to connect | tests create their own databases on the Docker PostgreSQL | start Docker first (step 2) |

## 14. macOS and Linux

Same steps with these changes: `python3.14 -m venv .venv` and `source .venv/bin/activate`; `cp` instead of `Copy-Item`; forward slashes in paths; the k6 option is `K6_NO_USAGE_REPORT=true k6 run ...`; a random hex key is `openssl rand -hex 32`.

## 15. Review and merge

Everything is on `build/complete-product`; `main` is unchanged. When you have tried it:

1. Read `docs/Build-Progress.md` (every step and decision) and the two design docs.
2. Open a pull request from `build/complete-product` to `main` on GitHub and look through the changes.
3. Merge when you are happy. Nothing is merged without you.
