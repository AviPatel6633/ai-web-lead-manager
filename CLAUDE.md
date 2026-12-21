# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## How to work on this branch (build mode, from 2026-12-21)

`build/complete-product` finishes the Roadmap without the learning parts:
Claude writes every step (no I CODE hints, practice packs, rebuilds, bug
hunts, explain-backs or session files). Read docs/Build-Progress.md first: it
says which steps are done, skipped or decided, and what's next.
- Follow docs/Roadmap.md phases and steps in order; one commit per step, with
  the step number in the message. Push the branch after each step.
- Tests use the fake LLM (services/ai) and a fake fetch (apps); database tests
  need PostgreSQL (docker compose up -d, or any local Postgres).
- Never commit to main or merge anything; the owner reviews and merges.
- Open decisions get a reasonable default, recorded in Build-Progress.md.
- System and database design: docs/design/.

## Project

AI Web Lead Manager: a lead qualification SaaS. A chatbot on a website talks to visitors, qualifies them, and turns each conversation into a structured lead summary for sales teams.

## Current state

The roadmap is built on `build/complete-product` (Phases 2 to 12; see docs/Build-Progress.md for every step, decision and open issue). Running it on a PC, with the fake model or real keys: docs/PC-Run-Guide.md. How it works and what each part covers: docs/Logic-and-Topics.md. Production: docs/Phase-11-Design.md, `deploy/` (one server) and `infra/terraform/` (AWS).

## Architecture

A monorepo with three deployable parts:

| Path | Stack | Role |
|---|---|---|
| `apps/web` | React + TypeScript + Vite | Dashboard and chat UI |
| `apps/api` | Node.js + Express + TypeScript | Core backend, built as a modular monolith |
| `services/ai` | Python + FastAPI | LLM calls, extraction, qualification |

Request flow: `web → api → ai → LLM provider`; the worker (`npm run worker` in apps/api) runs background jobs; PostgreSQL (pgvector) and Redis come from `docker compose up -d`. `LLM_PROVIDERS=fake` in services/ai/.env runs everything without a key.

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

The first runs the dev server, the second runs all tests, the third runs a single test, the fourth lints (rules in `pyproject.toml`; `ruff check . --fix` fixes what it can).

API (run from `apps\api`; first time: `npm install`):

```cmd
npm run dev
npm test
npx vitest run tests/chat.test.ts -t "returns 504"
npm run typecheck
npm run build
```

`npm run dev` watches and reloads `src/server.ts` on port 4000. `npm test` runs all tests (Vitest + supertest, with a fake `fetch` so no AI service is needed). The third command runs a single test by name. `npm run build` compiles to `dist/` and `npm start` runs it.

Web (run from `apps\web`; first time: `npm install`):

```cmd
npm run dev
npm test
npx vitest run tests/App.test.tsx -t "friendly error"
npm run typecheck
npm run build
```

`npm run dev` serves the chat page on http://localhost:5173 (needs the API and AI service running for real replies). `npm test` runs Vitest + Testing Library in jsdom with a stubbed `fetch`. `npm run build` typechecks and writes `dist/`.

API extras (from `apps\api`): `npm run migrate`, `npm run worker`, `npm run create-admin -- you@example.com "Name"`, `npm run weekly-report -- <slug>`, `npm run export-feedback`, `npm run export-csv`, `npm run mcp`. Database tests (`tests/db/`) need PostgreSQL running.

AI service extras (from `services\ai`): evals `python -m evals.run_extraction --check`, `run_injection`, `run_retrieval [--compare-embedders] [--faithfulness]`, `run_agent`, `run_intent [--distill]`; experiments `python -m experiments.caching [--live]`.

CI (`.github/workflows/ci.yml`) runs on every push: `services/ai` ruff + pytest; `apps/api` typecheck, migrations, tests, then a backup and restore test; `apps/web` typecheck, tests, build; and a build of the three Docker images. It needs no secrets. `evals.yml` runs the real-model evals when the `LLM_API_KEY` secret is set; `deploy.yml` deploys merges to `main` once the AWS variables are set.

## Conventions

- Files use LF line endings, enforced by `.gitattributes`. The exceptions are `.cmd`, `.bat` and `.ps1`, which use CRLF.
- `.editorconfig` sets 2-space indentation, and 4 spaces for Python.
