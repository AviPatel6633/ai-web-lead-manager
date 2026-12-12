# Going live (HTTPS on your own domain)

Everything runs on one small Linux server with Docker: PostgreSQL, the AI service, the API (which also serves `widget.js`, `/admin` and `/demo`) and Caddy, which gets the HTTPS certificate by itself. Files: `deploy/`.

## What you need

- A Linux server with 2 GB RAM (Hetzner CX22, DigitalOcean Basic, Lightsail; about $5-12 a month), Ubuntu 24.04.
- A domain, with a DNS **A record** like `agent.yourbrand.com` pointing at the server's IP.
- A Claude API key (console.anthropic.com), with a monthly spend limit set in the Console.
- Optional: an SMTP account for lead emails (Brevo free tier, Zoho Mail, or Gmail with an app password).

## Steps

1. On the server, install Docker: `curl -fsSL https://get.docker.com | sh`.
2. Open ports 80 and 443 in the server's firewall (and nothing else except SSH).
3. Get the code: `git clone https://github.com/AviPatel6633/ai-web-lead-manager.git && cd ai-web-lead-manager/deploy`.
   If the repo is private, use a GitHub deploy key or a fine-grained token with read access.
4. `cp .env.example .env` and fill it in (`nano .env`). Make random values with `openssl rand -hex 24`.
5. Start it: `docker compose up -d --build`. The first build takes a few minutes.
6. Add the demo clients (once): `docker compose exec api node dist/seed.js`.
7. Open `https://YOUR-DOMAIN/demo` and `https://YOUR-DOMAIN/admin` (log in with `ADMIN_TOKEN`).

## Day to day

| Task | Command (in `deploy/`) |
|---|---|
| See logs | `docker compose logs -f api ai` |
| Update to the newest code | `git pull && docker compose up -d --build` (migrations run on start) |
| Restart | `docker compose restart` |
| Database backup | `docker compose exec postgres pg_dump -U leadmanager leadmanager > backup-$(date +%F).sql` |
| Restore a backup | `cat backup.sql \| docker compose exec -T postgres psql -U leadmanager leadmanager` |

Back up at least weekly and copy the file off the server. Leads belong to your clients: delete test chats from the admin page, and don't keep data longer than the client wants.

## Before a real client goes live

- In the admin page, set the client's **allowed websites** (so nobody else can use their chat or budget), **alert emails**, **monthly AI budget** and **privacy link**.
- Run the injection checks against the real model once: `cd services/ai && python -m evals.run_injection_evals` (on your PC, with your key in `.env`).
- Make the GitHub repo private before client settings live in it.
