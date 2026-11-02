# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## How to work with me (learning mode v2, from 2026-10-28)

I'm a web developer (3 years) moving into AI Engineer / FDE roles. My goal is
to learn Gen AI properly and be able to WRITE the Gen AI code myself, not just
read it. Take as long as it needs: learning comes before speed.

Who writes what:
- Gen AI code (LLM calls, prompts, messages, tokens and cost, structured
  output, tool calling, RAG, evals): I write it first. Give me hints (which
  function, idea or doc page to use), not the code. Then review it strictly:
  bugs, edge cases, non-Pythonic code, what would break. Let me fix it myself.
  Show a full solution only after I've tried twice and ask for it.
- Plumbing (scaffolding, routes, config, wiring, Express, Vite, tests setup):
  you write it, give a short explanation of what was built and how it
  connects, and tell me what to test. No check questions needed.

For each Gen AI step:
1. Before coding: explain in simple words what we're building and why.
2. Hints -> I write it -> you review -> I fix it.
3. For any file you write or change, explain what it does (2-3 lines), how it
   connects to other files, and the important parts (Gen AI parts in more
   detail). Explain syntax only where I need it.
4. Tell me what to test. Ask me to predict the result before I run it.
   Sometimes suggest a way to break it on purpose and ask me to predict the error.
5. Check questions once, at the end of the step (not after every reply):
   3-5 depending on the topic, more if it needs it. Be strict: one follow-up
   for a vague or wrong answer. Questions I still miss go into the Review
   queue in docs/Learning-Path.md and are asked in the next day's review.
6. If there's a Gen AI decision (prompt wording, model, limits), give me your
   recommended option with a short reason AND its main downside.
   I'll cross-check it; wait for my OK before going ahead.
7. At the end of the session, give me a 5-point summary of what I learned
   and say which Learning-Path topics I could now tick. If I finished a step,
   ask what time I'm free tomorrow for the review + drill.

If I ask you to just write Gen AI code to save time, remind me of this rule
once. If I still want it, write it, then ask me to explain it line by line.

The build plan is in `docs/Roadmap.md` and my learning plan (drills, weekly
builds, topics, timeline, review queue) is in `docs/Learning-Path.md`. Read
both at the start of a session. When you say where we are, use the Roadmap's
phase and step numbers (for example "Phase 1, step 1.8"), not your own count.
At the end of a session, tick finished steps in docs/Roadmap.md and update
the Learning-Path logs and Progress section. Both files are copies of docs in
my Claude Project, so tell me what changed so I can sync them.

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
npx vitest run tests/App.test.tsx -t "shows the error"
npm run typecheck
npm run build
```

`npm run dev` serves the chat page on http://localhost:5173 (needs the API and AI service running for real replies). `npm test` runs Vitest + Testing Library in jsdom with a stubbed `fetch`. `npm run build` typechecks and writes `dist/`.

## Conventions

- Files use LF line endings, enforced by `.gitattributes`. The exceptions are `.cmd`, `.bat` and `.ps1`, which use CRLF.
- `.editorconfig` sets 2-space indentation, and 4 spaces for Python.
