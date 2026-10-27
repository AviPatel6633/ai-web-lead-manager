# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## How to work with me (learning mode)

I'm learning Gen AI by building this project. I don't need to learn syntax,
but I must understand the code and the Gen AI decisions.

For every step:
1. Before coding: explain in simple words what we're building and why.
2. After coding: for each new or changed file, explain
   - what the file does (2-3 lines)
   - how it connects to other files
   - the important parts (Gen AI parts in more detail: prompts,
     messages, models, tokens, LLM output)
   Skip obvious syntax.
3. Tell me exactly what to test and what result to expect.
4. Ask me 2-3 short questions to check I understood.
   Don't move to the next step until I answer.
5. If there's a Gen AI decision (prompt wording, model, limits),
   give me your recommended option with a short hint/reason.
   I'll cross-check it; wait for my OK before going ahead.
6. At the end of the session, give me a 5-point summary of what I learned.

## Project

AI Web Lead Manager: a lead qualification SaaS. A chatbot on a website talks to visitors, qualifies them, and turns each conversation into a structured lead summary for sales teams.

## Current state

The project is in Phase 1. `services/ai` has a FastAPI skeleton. `apps/web` and `apps/api` still hold only `.gitkeep` placeholders, so they have no commands yet. Don't invent any. When a service gets its tooling (`package.json`, `pyproject.toml`, etc.), add its real commands to this file, including how to run a single test.

The roadmap and the decision log (Roadmap.md and Decisions.md) live in the Claude project, not in this repo. `docs/` is for architecture notes, API contracts and decision records as they're written.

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
- Each service has its own `.env`. The root `.env.example` lists the variables for every service. Default ports: AI service 8000, API 4000.

## Local setup

The development machine runs Windows. Requirements: Git, Node.js 24 LTS, Python 3.14 (3.11 as a fallback).

AI service virtualenv (it goes in `services/ai/.venv`, which git ignores):

```cmd
cd services\ai
py -3.14 -m venv .venv
.venv\Scripts\activate
pip install -r requirements-dev.txt
```

## Commands

AI service (run from `services\ai` with the venv active):

```cmd
uvicorn app.main:app --reload --port 8000
pytest
pytest tests/test_health.py::test_health_returns_ok
```

The first runs the dev server, the second runs all tests, the third runs a single test.

## Conventions

- Files use LF line endings, enforced by `.gitattributes`. The exceptions are `.cmd`, `.bat` and `.ps1`, which use CRLF.
- `.editorconfig` sets 2-space indentation, and 4 spaces for Python.
