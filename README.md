# AI Web Lead Manager

AI-powered lead qualification SaaS: a website chatbot that talks to visitors, qualifies them, and turns conversations into structured lead summaries for sales teams.

## Structure

```
apps/
  web/        React + TypeScript + Vite   (dashboard, chat UI)
  api/        Node.js + Express + TS      (core backend, modular monolith)
services/
  ai/         Python + FastAPI            (LLM calls, extraction, qualification)
docs/         Architecture notes and decisions
```

Request flow (Phase 1): `web → api → ai → LLM provider`. The LLM API key lives only in `services/ai`.

## Status

Phase 0: setup. See the project roadmap.

## Local setup (Windows)

Requirements: Git, Node.js 24 LTS, Python 3.14 (3.11 as fallback).

```cmd
:: AI service (once it exists)
cd services\ai
py -3.14 -m venv .venv
.venv\Scripts\activate
```

Each service has its own `.env.example`. Copy it to `.env` in the same folder (`services/ai`, `apps/api`, and optionally `apps/web`). There is no root `.env`. The LLM key goes only in `services/ai/.env`. Never commit `.env`.
