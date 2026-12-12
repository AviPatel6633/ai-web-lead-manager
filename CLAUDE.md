# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Build mode (from 2026-12-12)

Learning mode is paused: Claude writes all remaining code, including steps that
were I CODE, on branches with pull requests that I review. Never push to or
merge `main`. The learning rules below apply again only when I say so.

## How to work with me (learning mode v4, from 2026-12-01)

Full rules: "Learning mode v4" in docs/Learning-Path.md. Read it and
docs/Roadmap.md at the start of every session.
- Every Roadmap step has one mode; name it at the start. I CODE: I write it,
  you give hints only, never the answer. CLAUDE CODES: you write it, explain
  it, list the files. REVIEW ONLY: you write it, a 5-line summary + the diff.
- Start each step with: step, mode, goal, what's set up, new concepts, and
  for I CODE the file, function and failing test.
- Explain every new concept in five parts (what, why here, our code with
  lines, web dev comparison, mistake or question to test myself); check and
  update the concept list. For I CODE, parts 3 and 5 after my code passes.
- Gen AI decisions: your recommendation and its main downside; wait for my OK.
- Prepare ahead only when all needs are done (dependency map), on a prep/
  branch, never the I CODE parts.
- "prepare session" and "finish session" work as Learning-Path describes.
  Finish session always ends by rebuilding the progress page
  (`python tools/progress-page/build.py`) and publishing it; never skip it.
- Scheduled plans are on session/<date> branches: check out the newest and
  read docs/Session-Plan.md. Never commit to main or merge anything.
- Say where we are with Roadmap step numbers.
- Keep every file in the repo about the project and learning it: no personal
  plans or notes about my life outside the project (the repo is public).
- Practice packs for each phase live in `practice/phase-N/` (Learning-Path
  section 7): hints in words, never the answer; never commit a reference solution.

## Project

AI Web Lead Manager: a lead qualification SaaS. A chatbot on a website talks to visitors, qualifies them, and turns each conversation into a structured lead summary for sales teams.

## Current state

Sellable v1 is built (branch `project-demo-ready`, 2026-12-12): an embeddable widget per client, lead extraction and scoring, email and Google Sheet alerts, an admin page, three demo businesses, rate limits and a monthly AI budget per client, and Docker files for production. `README.md` describes the features; `docs/Demo-Guide.md` is the local run-through; `docs/Deploy.md` covers HTTPS on a domain.

- `services/ai`: `/chat` builds the system prompt from the client profile apps/api sends (`app/prompts.py` `build_system_prompt`, FAQ in `<faq>` tags, safety rules last), fits history into `HISTORY_TOKEN_BUDGET` (`app/history.py`) and folds older turns into a rolling summary (`app/summary.py`). `/extract` turns a conversation into a lead with a forced tool call (`app/leads.py`): contact details must appear in the visitor's own text, and the score is rule-based. `evals/` holds prompt-injection attacks to run against the real model.
- `apps/api`: migrations `001` (chat tables) and `002` (clients, leads, alerts). `src/chat/service.ts` runs one chat turn for both the dev page (`/api/chat`, no client) and the widget (`/api/widget/:siteKey/*`, `src/widget/routes.ts`: CORS per client, in-memory rate limits, budget check). After each reply `src/leads/worker.ts` calls `/extract` in the background, upserts the lead and sends alerts once (`src/alerts/send.ts`: SMTP via nodemailer, Google Apps Script webhook). `src/admin/routes.ts` is the admin API behind `ADMIN_TOKEN`. With `STATIC_DIR` set, the API also serves `apps/web/dist` (`/widget.js`, `/admin`, `/demo`). `npm run seed` adds the demo clients.
- `apps/web`: `index.html` is the dev chat page, `admin.html` the admin page (`src/admin/`), `src/widget/` the widget (built separately by `vite.widget.config.ts` into `dist/widget.js`), `public/demo/` the demo sites.

A copy of the roadmap is in `docs/Roadmap.md`; the decision log (Decisions.md) lives only in the Claude project. `docs/` is also for architecture notes, API contracts and decision records as they're written.

## Architecture

A monorepo with three deployable parts:

| Path | Stack | Role |
|---|---|---|
| `apps/web` | React + TypeScript + Vite | Dashboard and chat UI |
| `apps/api` | Node.js + Express + TypeScript | Core backend, built as a modular monolith |
| `services/ai` | Python + FastAPI | LLM calls, extraction, qualification |

Request flow (Phase 1): `web → api → ai → LLM provider`.

Rules that span services:
- **Only `services/ai` holds the LLM API key and talks to the LLM provider.** `apps/api` reaches the LLM only through the AI service (`AI_SERVICE_URL`), and `apps/web` only through `apps/api`.
- **Only `VITE_*` variables reach the browser.** Never put secrets in `apps/web` env vars.
- Each service has its own `.env` next to its own `.env.example` (`services/ai`, `apps/api`, `apps/web`); there is no root `.env`. Each service finds its `.env` from its source file's location, not the current folder. Default ports: AI service 8000, API 4000.

## Local setup

The development machine runs Windows. Requirements: Git, Node.js 24 LTS, Python 3.14 (3.11 as a fallback).

AI service virtualenv (it goes in `services/ai/.venv`, which git ignores):

```cmd
cd services\ai
py -3.14 -m venv .venv
.venv\Scripts\activate
pip install -r requirements-dev.txt
```

Env files (once per clone; then put your key in `services\ai\.env`):

```cmd
copy services\ai\.env.example services\ai\.env
copy apps\api\.env.example apps\api\.env
```

`apps\web\.env` is optional (only to change `VITE_API_URL`).

## Commands

AI service (run from `services\ai` with the venv active):

```cmd
uvicorn app.main:app --reload --port 8000
pytest
pytest tests/test_health.py::test_health_returns_ok
ruff check .
```

`python -m evals.run_injection_evals` runs the prompt-injection attacks against the real model (needs `LLM_API_KEY`).

The first runs the dev server, the second runs all tests, the third runs a single test, the fourth lints (rules in `pyproject.toml`; `ruff check . --fix` fixes what it can).

API (run from `apps\api`; first time: `npm install`):

```cmd
npm run migrate
npm run seed
npm run dev
npm test
npx vitest run tests/chat.test.ts -t "returns 504"
npx vitest run tests/sellable.test.ts -t "rate-limits"
npx vitest run tests/db/migrations.test.ts
npm run typecheck
npm run build
```

`npm run migrate` runs pending migrations on `DATABASE_URL`; `npm run seed` adds the demo clients (safe to repeat). `npm run dev` watches and reloads `src/server.ts` on port 4000; it stops at startup if the database is unreachable or a migration is pending. `npm test` runs all tests (Vitest + supertest, with a fake `fetch` so no AI service is needed); the tests in `tests/db/` and `tests/chat.test.ts` need PostgreSQL running and each file works in its own throwaway database `leadmanager_test_<name>` (set `TEST_DATABASE_URL` to use another server). Run Vitest from PowerShell or cmd: from Git Bash on `/e/...` it can see the drive as both `e:` and `E:` and fail with "Vitest failed to find the runner". The third command runs a single test by name. `npm run build` compiles to `dist/` and `npm start` runs it.

Web (run from `apps\web`; first time: `npm install`):

```cmd
npm run dev
npm test
npx vitest run tests/App.test.tsx -t "friendly error"
npm run typecheck
npm run build
```

`npm run dev` serves the dev chat page on http://localhost:5173 and the admin page on http://localhost:5173/admin.html (needs the API and AI service running). `npm test` runs Vitest + Testing Library in jsdom with a stubbed `fetch`. `npm run build` typechecks and writes `dist/` (pages, demo sites and `widget.js`); `npm run build:widget` rebuilds only the widget. The demo sites need `widget.js`, so test them through the API on http://localhost:4000/demo after a build.

Production (from `deploy/`, on the server): `docker compose up -d --build`, then `docker compose exec api node dist/seed.js` once. Details in `docs/Deploy.md`.

Database (run from the repo root; needs Docker Desktop running):

```cmd
docker compose up -d
docker compose ps
docker compose exec postgres psql -U leadmanager -d leadmanager
docker compose exec postgres psql -U leadmanager -d leadmanager -f /checks/001_check.sql
docker compose down
```

`up -d` starts PostgreSQL 18 in the background on `127.0.0.1:5432`; `ps` should show it `(healthy)`. The third opens a SQL prompt. The fourth checks migration 001 (step 2.2): it runs the migration in a transaction, tests it, and rolls back. It needs a database where 001 hasn't run yet, so after `npm run migrate` it stops with `FAIL 0`; reset first with `down -v` and `up -d`. `apps/api/migrations` and `apps/api/tests/sql` are mounted read-only in the container as `/migrations` and `/checks`. `down` stops it and keeps the data; `down -v` also deletes the data.

CI (`.github/workflows/ci.yml`) runs on every push, one job per service: `services/ai` runs `ruff check .` and `pytest`; `apps/api` starts a PostgreSQL 18 service container, then runs `npm ci`, `npm run typecheck`, `npm run migrate` and `npm test`; `apps/web` runs the same plus `npm run build`. It needs no secrets (the CI database password is a throwaway, like D8). Results are in the repo's Actions tab.

## Conventions

- Files use LF line endings, enforced by `.gitattributes`. The exceptions are `.cmd`, `.bat` and `.ps1`, which use CRLF.
- `.editorconfig` sets 2-space indentation, and 4 spaces for Python.
