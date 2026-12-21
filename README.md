# AI Web Lead Manager

AI-powered lead qualification SaaS: a website chatbot that talks to visitors, qualifies them, and turns conversations into structured lead summaries for sales teams.

## Status

**Built to the end of the roadmap on the `build/complete-product` branch** (Phases 2 to 12): website chat widget with streaming replies, lead extraction and scoring, knowledge base answers with citations, guardrails, businesses with sign-in and roles, dashboard with analytics and A/B tests, a team assistant with approval, MCP server, webhooks and HubSpot, cost and speed work, production setup (Docker, CI/CD, AWS Terraform, alerts, backups), a security pass, privacy controls and pilot guides.

- **Run it on your PC:** [docs/PC-Run-Guide.md](docs/PC-Run-Guide.md) (works with no API key, on a built-in fake model).
- **How it works:** [docs/Logic-and-Topics.md](docs/Logic-and-Topics.md).
- **What was built, step by step:** [docs/Build-Progress.md](docs/Build-Progress.md).

The setup steps below are from Phase 1; the PC run guide replaces them.

## Structure

```
apps/
  web/        React + TypeScript + Vite   (chat page, later the dashboard)
  api/        Node.js + Express + TS      (core backend)
services/
  ai/         Python + FastAPI            (LLM calls, later extraction and scoring)
deploy/       one-server production setup (Docker Compose, Caddy)
infra/        AWS setup (Terraform)
scripts/      deploy, backup and restore scripts
loadtest/     k6 load test
docs/         roadmap, design docs, guides
```

Request flow: `web (5173) → api (4000) → ai (8000) → Claude`. Only `services/ai` holds the LLM API key; the browser never talks to Claude directly.

## Requirements

- Windows with PowerShell (the commands below are PowerShell)
- Git, Node.js 24 LTS, Python 3.14 (3.11 also works)
- A Claude API key from the [Claude Console](https://console.anthropic.com/)

## One-time setup

Run these from the repo root (`ai-web-lead-manager`).

**1. AI service** (Python virtualenv + packages + env file):

```powershell
cd services\ai
py -3.14 -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements-dev.txt
Copy-Item .env.example .env
cd ..\..
```

Open `services\ai\.env` and set `LLM_API_KEY=` to your key. This is the only file that holds the key. There is no `.env` in the repo root.

**2. API:**

```powershell
cd apps\api
npm install
Copy-Item .env.example .env
cd ..\..
```

**3. Web:**

```powershell
cd apps\web
npm install
cd ..\..
```

The web app works without a `.env`. Copy `apps\web\.env.example` to `.env` only if the API runs on a different port.

## Run it

Open **three terminals**, all starting at the repo root. Start them in this order, from the bottom of the request flow up, so each service is ready before the one that calls it.

**Terminal 1: AI service**

```powershell
cd services\ai
.venv\Scripts\Activate.ps1
uvicorn app.main:app --reload --port 8000
```

It's up when you see `Uvicorn running on http://127.0.0.1:8000`. Check: http://localhost:8000/health shows `{"status":"ok"}`.

**Terminal 2: API**

```powershell
cd apps\api
npm run dev
```

It's up when you see `API listening on http://localhost:4000 (AI service: http://localhost:8000)`. Check: http://localhost:4000/api/health shows `{"status":"ok"}`.

**Terminal 3: Web**

```powershell
cd apps\web
npm run dev
```

It's up when Vite prints `Local:   http://localhost:5173/`.

## Check it works

1. Open http://localhost:5173.
2. Type `Hi` and press Enter.
3. "Thinking…" appears, then the assistant replies within a few seconds, usually asking what you need.

Terminal 1 logs one line per call with the model, tokens, cost and latency.

## Run the tests

None of the tests call Claude or need the other services running.

```powershell
cd services\ai; .venv\Scripts\Activate.ps1; pytest; cd ..\..
cd apps\api; npm test; cd ..\..
cd apps\web; npm test; cd ..\..
```

## Troubleshooting

| What you see | Cause | Fix |
|---|---|---|
| Page: "Our assistant is unavailable right now." | The AI service or the API isn't running, or the key is missing. | Check terminals 1 and 2. If terminal 2 says `AI service returned 503`, terminal 1 will say `LLM_API_KEY is not set` or that the key was rejected: put a valid key in `services\ai\.env` (not the repo root) and restart uvicorn. |
| Page: "The assistant took too long to answer." | Claude didn't answer within `LLM_TIMEOUT_SECONDS` on any of the 3 attempts. | Try again. If it keeps happening, check `LLM_TIMEOUT_SECONDS` in `services\ai\.env` (default `20`) and your network. |
| `Activate.ps1 cannot be loaded because running scripts is disabled` | PowerShell blocks scripts by default. | Run `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` once, then activate again. |
| `uvicorn` not found, or `No module named 'app'` | Wrong folder or wrong virtualenv. | `cd services\ai` and activate **its** `.venv`. `(Get-Command python).Source` should end in `services\ai\.venv\Scripts\python.exe`. |
| API exits with `AI_SERVICE_URL must be a full URL` | `AI_SERVICE_URL` in `apps\api\.env` has no `http://`. | Use `AI_SERVICE_URL=http://localhost:8000`. |
| Port already in use | Another program, or an old copy of the service, holds 8000, 4000 or 5173. | Close the old terminal, or change the port: uvicorn `--port` + `AI_SERVICE_URL` in `apps\api\.env`, or `API_PORT` + `VITE_API_URL` in `apps\web\.env`. |

More commands (single tests, typecheck, build) are in [CLAUDE.md](CLAUDE.md). The build plan is in [docs/Roadmap.md](docs/Roadmap.md).
