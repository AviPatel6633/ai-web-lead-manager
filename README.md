# AI Web Lead Manager

AI-powered lead qualification SaaS: a website chatbot that talks to visitors, qualifies them, and turns conversations into structured lead summaries for sales teams.

## Status

**Phase 1 (local prototype) is done.** You can chat in the browser with an assistant that asks qualifying questions (what you need, budget, timeline, contact details). Replies come from Claude through the three services below. If a service is down or slow, the page shows a friendly message.

**Next (Phase 2):** chats are saved in PostgreSQL so a conversation can be resumed, long chats are trimmed or summarized to fit the model's memory, and tests run on every push.

## Structure

```
apps/
  web/        React + TypeScript + Vite   (chat page, later the dashboard)
  api/        Node.js + Express + TS      (core backend)
services/
  ai/         Python + FastAPI            (LLM calls, later extraction and scoring)
docs/         Roadmap, learning path, architecture notes
```

Request flow: `web (5173) → api (4000) → ai (8000) → Claude`. Only `services/ai` holds the LLM API key; the browser never talks to Claude directly.

## Requirements

- Windows with PowerShell (the commands below are PowerShell)
- Git, Node.js 24 LTS, Python 3.14 (3.11 also works)
- A Claude API key from the [Claude Console](https://console.anthropic.com/)
- From Phase 2: [Docker Desktop](https://docs.docker.com/desktop/setup/install/windows-install/) (WSL 2 backend), which runs PostgreSQL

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

## Database (Phase 2)

PostgreSQL 18 runs in Docker; the three apps still run as above. Start Docker Desktop first, then from the repo root:

```powershell
docker compose up -d
docker compose ps
```

It's ready when `docker compose ps` shows the `postgres` service as `Up ... (healthy)`. To open a SQL prompt inside it (`\q` quits):

```powershell
docker compose exec postgres psql -U leadmanager -d leadmanager
```

| Command | What it does |
|---|---|
| `docker compose down` | Stops it. The data stays in the `pgdata` volume. |
| `docker compose up -d` | Starts it again with the same data. |
| `docker compose down -v` | Stops it **and deletes all its data** (a full reset). |

The database user and password are in `docker-compose.yml`. They are for your PC only: the port listens on `127.0.0.1`, so nothing else on your network can reach it. The apps start using the database in steps 2.3 and 2.4.

## Troubleshooting

| What you see | Cause | Fix |
|---|---|---|
| Page: "Our assistant is unavailable right now." | The AI service or the API isn't running, or the key is missing. | Check terminals 1 and 2. If terminal 2 says `AI service returned 503`, terminal 1 will say `LLM_API_KEY is not set` or that the key was rejected: put a valid key in `services\ai\.env` (not the repo root) and restart uvicorn. |
| Page: "The assistant took too long to answer." | Claude didn't answer within `LLM_TIMEOUT_SECONDS` on any of the 3 attempts. | Try again. If it keeps happening, check `LLM_TIMEOUT_SECONDS` in `services\ai\.env` (default `20`) and your network. |
| `Activate.ps1 cannot be loaded because running scripts is disabled` | PowerShell blocks scripts by default. | Run `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` once, then activate again. |
| `uvicorn` not found, or `No module named 'app'` | Wrong folder or wrong virtualenv. | `cd services\ai` and activate **its** `.venv`. `(Get-Command python).Source` should end in `services\ai\.venv\Scripts\python.exe`. |
| API exits with `AI_SERVICE_URL must be a full URL` | `AI_SERVICE_URL` in `apps\api\.env` has no `http://`. | Use `AI_SERVICE_URL=http://localhost:8000`. |
| Port already in use | Another program, or an old copy of the service, holds 8000, 4000 or 5173. | Close the old terminal, or change the port: uvicorn `--port` + `AI_SERVICE_URL` in `apps\api\.env`, or `API_PORT` + `VITE_API_URL` in `apps\web\.env`. |
| `docker compose`: `error during connect` or `dockerDesktopLinuxEngine: The system cannot find the file specified` | Docker Desktop isn't running. | Start Docker Desktop, wait until it says the engine is running, then run the command again. |
| `docker compose up`: `ports are not available` or `port is already allocated` for 5432 | Another PostgreSQL already uses port 5432, often one installed directly on Windows. | Stop that PostgreSQL (Windows Services), or change the left-hand port in `docker-compose.yml` to `127.0.0.1:5433:5432`. |

More commands (single tests, typecheck, build) are in [CLAUDE.md](CLAUDE.md). The build plan is in [docs/Roadmap.md](docs/Roadmap.md).
