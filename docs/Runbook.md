# Incident runbook

- **Step:** 11.9 · **Date:** 21 Dec 2026 · branch `build/complete-product`
- **Use it when:** an alert email arrives (11.5), a business reports a problem, or the product looks wrong.
- **First, always:** note the time, what you saw, and what you change, as you go (template at the end). Fix the visitor-facing problem first, the cause second.

## Where to look

| What | One server (Compose, in `deploy/`) | AWS |
|---|---|---|
| Is it up? | `curl -s https://<domain>/api/health` | same; ECS console > cluster `lead` |
| Logs | `docker compose logs --tail 200 api worker ai` | CloudWatch > Log groups > `/ecs/lead-api`, `/ecs/lead-worker`, `/ecs/lead-ai` |
| Database | `docker compose exec postgres psql -U leadmanager` | RDS console; or a one-off task |
| Speed | Dashboard > Usage > Speed; Jaeger if tracing is on (8.4) | same; CloudWatch alarm `lead-api-latency-p95` |
| Cost | Dashboard > Usage; super-admin panel (month cost per business) | same; AWS Budgets |
| Safety | Dashboard > Analytics > safety report; conversation viewer | same |

Spend today by business and task (run in psql):

```sql
select o.name, l.task, count(*) as calls, round(sum(l.cost_usd)::numeric, 4) as usd
from llm_calls l join organizations o on o.id = l.org_id
where l.created_at >= date_trunc('day', now(), 'UTC')
group by 1, 2 order by usd desc limit 20;
```

## 1. The AI provider is down or slow

**Signs:** visitors see "the assistant is unavailable"; logs show `AI service returned 502` or `timed out`; `lead-app-errors` alarm.

1. Check the provider's status page (Anthropic: status.anthropic.com).
2. If `LLM_PROVIDERS` lists a second provider, the fallback already answers: after 3 failures in a row the first provider is skipped for 30 s at a time (3.9); the `ai` logs show "Provider anthropic failed 3 time(s) in a row; skipping it for 30 s". If not, add one: set `OPENAI_API_KEY` and `LLM_PROVIDERS=anthropic,openai`, then restart `ai` (`docker compose up -d ai`, or `aws ecs update-service --cluster lead --service lead-ai --force-new-deployment`).
3. Meanwhile visitors see "Sorry, I can't answer right now. Please try again in a minute." Their messages are saved first (D6), so the team still sees every chat, and a visitor's next message gets a normal reply once the provider is back.
4. Lead extraction jobs that failed retry by themselves (5 attempts with backoff); any that gave up show in the `failed_jobs` alert. With the PostgreSQL job queue, re-queue them when the provider is back: `update jobs set status = 'queued', attempts = 0, run_after = now() where status = 'failed' and kind = 'extract_lead';`

## 2. Cost spike

**Signs:** `daily_spend` or `org_budget_80` alert email; AWS budget email.

1. Run the spend query above: which business, which task?
2. **One business:** in the super-admin panel set its monthly budget (the chat pauses at 100%) or untick Active to pause it now.
3. **A single website flooded** (many chats from few IPs): lower `RATE_LIMIT_PER_IP` / `RATE_LIMIT_PER_SITE` and restart `api`; check `safety_events` for `rate_limited`.
4. **A task gone wild** (for example extraction in a loop): look for jobs retrying: `select kind, status, count(*) from jobs group by 1, 2;`. Stop the worker while you look (`docker compose stop worker`); chats still work without it.
5. **A key may have leaked** (spend you can't explain from `llm_calls`): rotate it now (section 6).
6. Keep the provider-side spend limit (Claude Console) as the last line of defence.

## 3. Bad or harmful answers

**Signs:** a business reports a wrong price, a promise, an unsafe reply; `invented_price`, `unknown_link` or `output_flagged` rows in the safety report.

1. Open the conversation in the dashboard: the sources show which document the answer came from.
2. Stop it repeating, quickest first:
   - wrong fact in a document: fix or delete the document (Knowledge page); the FAQ cache clears by itself;
   - wrong behaviour: add a line under "Things the assistant must never say or do" (Settings);
   - one website: switch it off (Websites > Active) while you fix it;
   - a prompt version in an A/B test: stop the experiment;
   - harmful content getting through: set `MODERATION=llm` on `ai`.
3. Add the case to the evals (`services/ai/evals/golden/`) so it can't come back unnoticed, and run them.
4. If the business acted on the wrong answer (a price quoted to a customer), tell them plainly what the bot said and when.

## 4. Database trouble

**Signs:** `Database unavailable` in logs, `lead-db-cpu` or `lead-db-storage` alarms, the api health check failing.

- **Full disk (one server):** `df -h`; old Docker images: `docker image prune -a --filter until=168h`; backups folder size.
- **Slow:** check slow queries in the logs (over 1 s are logged on RDS); `select pid, now() - query_start, query from pg_stat_activity where state <> 'idle' order by 2 desc;`
- **Data lost or damaged, restore:**
  - one server: stop `api` and `worker`, restore the newest good backup into a new database, point `DATABASE_URL` at it, start again:

    ```
    DATABASE_URL=postgres://leadmanager:<password>@localhost:5432/leadmanager scripts/restore.sh deploy/backups/leadmanager-<time>.dump leadmanager_restored
    ```

    (from inside the server; the database port isn't published, so run it with `docker compose exec` into the `backup` container, where the scripts are mounted at `/scripts`.) Restore uploads with `tar -xzf deploy/backups/uploads-<time>.tar.gz -C <uploads volume path>`.
  - AWS: RDS console > the database > Actions > Restore to point in time (just before the damage), as a new instance; update the `lead/DATABASE_URL` secret to its address; force a new deployment of `lead-api` and `lead-worker`.
- Migrations only go forward. Never undo one by hand on a live database; fix forward with a new migration.

## 5. Slow replies

**Signs:** `lead-api-latency-p95` alarm; Speed table "Slower than target".

1. Usage > Speed: is it the first words (the model) or the whole reply?
2. A trace in Jaeger shows which step: knowledge search, the AI service, or the model.
3. Model slow: check the provider status; consider the smaller chat model for that task (`LLM_MODELS_BY_TASK`).
4. Our side slow: CPU of `api`/`ai` (scale up on AWS: autoscaling at 60%; one server: a bigger VM), database (section 4).

## 6. Security incident

**Leaked secret, rotate it:**

| Secret | Rotate | Side effects |
|---|---|---|
| `LLM_API_KEY`, `OPENAI_API_KEY`, `VOYAGE_API_KEY` | new key at the provider, revoke the old, update `.env` or the `lead/...` secret, restart `ai` | none |
| `ADMIN_TOKEN`, `INTERNAL_TOKEN` | new random value, restart `api`, `worker`, `ai` together | none |
| `INTEGRATIONS_KEY` | new value; stored CRM tokens can't be read any more | every business reconnects HubSpot |
| Database password | change in PostgreSQL / RDS, update `DATABASE_URL`, restart | short outage |
| A team member's password | they change it (Settings > Your password), which signs out their other sessions; or remove them from the team | none |

**Suspected access to another business's data, or a breach:** pause the affected businesses (super-admin panel), keep the logs (don't delete containers), find what was read (`llm_calls`, `messages`, access logs), and fix the hole before reopening. A personal data breach has to be reported: under India's DPDP Act to the Data Protection Board and to each affected person; get legal advice the same day.

## 7. A deploy went wrong

- **One server:** `scripts/deploy-compose.sh <previous commit>` (the commit is in `git log`; images are tagged by commit).
- **AWS:** ECS rolls back by itself when the new tasks fail health checks (circuit breaker). To go back by hand: `aws ecs update-service --cluster lead --service lead-api --task-definition lead-api:<previous revision>` for each service.
- The database stays on the newer schema: migrations only add, so the previous version keeps working with it.

## After any incident

Write a short note in `docs/incidents/YYYY-MM-DD-<topic>.md`:

```
What happened (visitor and business view):
When it started, when it was noticed, when it was fixed:
What we changed during the incident:
Cause:
What stops it happening again (a test, an eval case, an alert, a limit):
```
