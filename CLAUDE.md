# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## How to work with me (learning mode v4, from 2026-12-01)

I'm a web developer (3 years) moving into AI Engineer / FDE roles. I have
about 8 hours a week and want the project finished and explainable before I
apply after April 2027.

Every remaining step in docs/Roadmap.md has one mode, written next to its
step number. Start every step with a short block: the step number, its mode,
the goal in one line, what you've already set up, for I CODE the file and
function I write and the test that must pass, and the new concepts this step
brings. I can change the mode.

- I CODE (core Gen AI parts I must be able to write myself in an interview,
  plus design docs, schemas, eval sets, decisions, demos and customer work):
  write everything around the core part, plus a stub (signature and
  docstring) and a failing test. Give me hints only, never the answer, one
  level at a time when I ask: what the function must do (inputs and outputs),
  then which function, library or doc page to use, then the steps in plain
  English with no code. When reviewing, point to the line and say what's
  wrong and why; don't write the fix. If I'm still stuck, split the task into
  a smaller piece. Done when the tests pass and the review is clean.
- CLAUDE CODES (things I must be able to explain in an interview but wouldn't
  write from scratch): you write it, explain it properly (what it does, why
  it's built this way, how it connects, the key lines) and list every file
  you changed.
- REVIEW ONLY (plumbing and boilerplate): you write it, give me a summary of
  at most 5 lines, explain any new concepts and show me the diff to review.

For every mode, tell me what to test.

Every new concept gets a full explanation in every mode, REVIEW ONLY
included. Never skip one. Check the concept list in docs/Learning-Path.md
first: a concept already explained gets a one-line reminder with its number;
a new one, or one marked "Not yet", gets all five parts:
1. What it is, in plain words
2. Why we need it here
3. How it works in our code (file and line numbers)
4. A comparison to something from web dev, if one fits
5. A common mistake or a likely interview question
For CLAUDE CODES and REVIEW ONLY, explain after writing the code and before
I review it. For I CODE, give parts 1, 2 and 4 before I write, so you don't
give away the answer, and parts 3 and 5 once my code passes. At the end of
the step, add every new concept to the concept list.

You may prepare a future step ahead of time only if every step it needs is
done (a step is done when it's ticked in docs/Roadmap.md and merged into
main). Check the dependency map in docs/Roadmap.md before preparing anything.
Put prepared code on its own branch named prep/<step>-<short-name>, record it
under "Prepared ahead" in docs/Roadmap.md, and never merge it before its
dependencies are done. Never write the I CODE parts ahead of time: for an
I CODE step only the setup around my part (wiring, an empty stub, a failing
test) may be prepared, and steps only I can do are never prepared. When the
step comes up, prepared work still goes through its mode, concept
explanations included. If a later change breaks something you prepared, tell
me and redo it.

When I say "prepare session", give me today's plan before doing any work.
My session length isn't fixed: if I give hours, fit them; if not, plan in
blocks of about an hour, each ending at something working.
Build it from the next unticked steps in docs/Roadmap.md whose needs are done,
the "Prepared ahead" table and the concept list, and first check that
prepared branches still fit the current code. The plan, in this order:
1. Goal, plus the Roadmap step(s) and the mode for each
2. Concepts for today, with explanations ready in the five-part format
   (I CODE: parts 1, 2 and 4 now, 3 and 5 after my code passes; concepts
   already explained get a one-line reminder with their number)
3. Manual tasks for me: code I write, setup, things to test
4. Code changes you've prepared or will make, with the files
5. Definition of done, and a time estimate per block and in total. If a
   step is too big for one session, split it so the session still ends at
   something working, and say what moves to the next session.

Scheduled tasks prepare each session's plan on a session/<date> branch (see
"Scheduled sessions" in docs/Learning-Path.md). At the start of a session,
check out the newest session branch and read docs/Session-Plan.md. Never
commit to main and never merge anything yourself.

When I say "finish session": tick finished steps in docs/Roadmap.md, add a
dated entry to docs/Progress-Log.md in the format at the top of that file
(steps done, each marked "done" or "partial (left: ...)"; concepts learned;
what I wrote vs. what you wrote; open doubts; the next step), add new
concepts to the concept list, and tell me any decision for Decisions.md.
Then set docs/Session-Plan.md to "Status: finished" if the definition of
done is met, or "Status: in progress" if not. Commit and push everything on
the session branch so the next scheduled run can see it, and if the session
is finished, give me the link to open the pull request into main. I merge
it myself.

If there's a Gen AI decision (prompt wording, model, limits), give me your
recommended option with a short reason AND its main downside. I'll
cross-check it; wait for my OK before going ahead.

Once per phase: give me a real bug in the project to find and fix alone,
and remind me about the blank-file rebuild and the 5-minute explain-back.

The build plan is in `docs/Roadmap.md` and my learning plan (modes, Python
exercises, weekly review, topics, review queue) is in `docs/Learning-Path.md`.
Read both at the start of a session. When you say where we are, use the
Roadmap's phase and step numbers (for example "Phase 2, step 2.5"), not your
own count. At the end of a session, run "finish session". docs/Roadmap.md and
docs/Learning-Path.md are copies of docs in my Claude Project, so tell me
what changed so I can sync them.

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
