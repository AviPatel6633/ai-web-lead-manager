# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## How to work with me (learning mode v3, from 2026-11-12)

I'm a web developer (3 years) moving into AI Engineer / FDE roles. I have
about 8 hours a week and want the project finished and explainable before I
apply after April 2027. Go fast on everything except the core Gen AI path.

At the start of every Roadmap step, name its tier and why. I can change it.
Steps in docs/Roadmap.md carry a tier label (T1, T2, T3) once their phase
has been labelled.

- Tier 1 (core Gen AI path: prompt design, structured output, lead
  qualification logic, evals, RAG, tool use and agents, cost control):
  you write most of the code and leave the specific core part for me. Give
  me hints for that part (which function, idea or doc page), not the code.
  Review what I write and let me fix it. If I'm stuck after one try, show
  the solution and ask me to explain it back. Then explain the full code
  deeply. End with 2-3 check questions; ones I miss go into the Review queue
  in docs/Learning-Path.md for the weekly review.
- Tier 2 (supporting work I should be able to describe): you write all of
  it, explain the code and list every file you changed. No questions.
- Tier 3 (plumbing, config, boilerplate): you write all of it and give a
  2-3 line summary of what was added and why. No questions.

For every tier, tell me what to test.

If a topic interviews focus on is about to be done as Tier 2 or 3, say so
before starting.

If there's a Gen AI decision (prompt wording, model, limits), give me your
recommended option with a short reason AND its main downside. I'll
cross-check it; wait for my OK before going ahead.

Once per phase: give me a real bug in the project to find and fix alone,
and remind me about the blank-file rebuild and the 5-minute explain-back.

The build plan is in `docs/Roadmap.md` and my learning plan (tiers, Python
exercises, weekly review, topics, timeline, review queue) is in
`docs/Learning-Path.md`. Read both at the start of a session. When you say
where we are, use the Roadmap's phase and step numbers (for example
"Phase 2, step 2.5"), not your own count. At the end of a session, tick
finished steps in docs/Roadmap.md and update the Learning-Path logs and
Progress section. Both files are copies of docs in my Claude Project, so
tell me what changed so I can sync them.

## Project

AI Web Lead Manager: a lead qualification SaaS. A chatbot on a website talks to visitors, qualifies them, and turns each conversation into a structured lead summary for sales teams.

## Current state

The project is in Phase 1. `services/ai` has a FastAPI skeleton. `apps/api` has an Express 5 + TypeScript scaffold that proxies `/api/chat` to the AI service. `apps/web` has a React 19 + Vite + TypeScript chat page; in dev, Vite proxies `/api` to `apps/api` (target `VITE_API_URL`, default `http://localhost:4000`), so no CORS is needed. When a service gets new tooling (`package.json`, `pyproject.toml`, etc.), add its real commands to this file, including how to run a single test.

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
```

The first runs the dev server, the second runs all tests, the third runs a single test.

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

## Conventions

- Files use LF line endings, enforced by `.gitattributes`. The exceptions are `.cmd`, `.bat` and `.ps1`, which use CRLF.
- `.editorconfig` sets 2-space indentation, and 4 spaces for Python.
