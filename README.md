# AI Lead Agent (AI Web Lead Manager)

An AI chat assistant that any business can add to its website with one line of code. It answers visitors from the business's own FAQ, asks the questions the business cares about, and turns each conversation into a scored lead that reaches the owner by email and Google Sheet within a minute.

**Try it on your PC:** [docs/Demo-Guide.md](docs/Demo-Guide.md) · **Go live on your domain:** [docs/Deploy.md](docs/Deploy.md)

## What it does

| Feature | Where |
|---|---|
| Chat widget for any website: one `<script>` tag, Shadow DOM so the site's CSS can't break it, mobile full screen, resumes after a refresh | `apps/web/src/widget/` |
| Per-client settings without code: name, assistant name, tone, questions, FAQ, next step, colours, privacy note | Admin page → Settings |
| Answers only from the client's FAQ; says the team will confirm anything else | `services/ai/app/prompts.py` |
| Lead capture: name, email, phone, company, need, budget, timeline, location, intent and a 10-second summary, through a forced tool call | `services/ai/app/leads.py` |
| No invented contact details: an email or phone must appear in what the visitor typed | `validate_lead` |
| Rule-based score 0-100 (same lead, same score) | `score_lead` |
| Alerts once per lead: email over SMTP and a row in the client's Google Sheet | `apps/api/src/alerts/`, [docs/Google-Sheet-Alerts.md](docs/Google-Sheet-Alerts.md) |
| Saved chats and every LLM call's tokens and cost; long chats trimmed to a token budget with a rolling summary | `apps/api/src/chat/`, `services/ai/app/history.py`, `summary.py` |
| Safety: rate limits per visitor and per site, monthly AI budget per client, allowed websites per client (CORS), prompt-injection rules and an attack test set, privacy note in the chat | `apps/api/src/widget/`, `services/ai/evals/` |
| Admin page: clients, leads with status and CSV export, chat transcripts with lead, alerts and cost, install snippet with live preview | `apps/web/src/admin/` |
| Three demo businesses, clearly labelled as demos: US immigration law firm, Indian study-abroad consultants, UK dental practice | `apps/web/public/demo/`, `apps/api/src/seed.ts` |
| Production: Docker images, HTTPS by Caddy, migrations on start | `deploy/`, `*/Dockerfile` |

## How it fits together

```
visitor's browser                 your server
┌────────────────┐   HTTPS   ┌──────────────────────────────────────────────┐
│ client website │──────────▶│ apps/api (Express, port 4000)                │
│  + widget.js   │           │  /api/widget/:siteKey/*  chat, config        │
└────────────────┘           │  /api/admin/*            admin (token)       │
┌────────────────┐           │  /widget.js /admin /demo static files        │
│ admin page     │──────────▶│  lead worker → email (SMTP) + Google Sheet   │
└────────────────┘           └───────┬─────────────────────┬────────────────┘
                                     │                     │
                              PostgreSQL            services/ai (FastAPI, 8000)
                       clients, conversations,      /chat     reply (+ summary)
                       messages, llm_calls,         /extract  structured lead
                       leads, alerts                        │
                                                         Claude API
```

Only `services/ai` holds the Claude API key. The browser only ever talks to `apps/api`.

## Repo layout

```
apps/web/       widget.js, admin page, demo sites, dev chat page (React + Vite + TS)
apps/api/       API, database, lead worker, alerts (Node 24 + Express 5 + TS + PostgreSQL)
services/ai/    LLM calls: chat, summaries, lead extraction, scoring (Python + FastAPI)
deploy/         production docker compose + Caddy (HTTPS)
docs/           demo guide, deploy guide, design docs, roadmap and learning notes
practice/       practice packs from the learning phase
```

## Commands

See [CLAUDE.md](CLAUDE.md) for every command (run, test, lint, single test) per service. Tests run in CI on every push.

## Learning notes

This project started as a learning build (see [docs/Roadmap.md](docs/Roadmap.md) and [docs/Learning-Path.md](docs/Learning-Path.md)). The `project-demo-ready` branch finishes the parts a paying client needs; the rest of the roadmap (streaming, RAG over documents, multi-user login, CRM integrations, evals in CI) stays for later.
