# Phase 4 design: lead extraction, scoring and evals

- **Step:** 4.0 · **Date:** 21 Dec 2026 · written on `build/complete-product`
- **Goal:** every finished conversation becomes a structured, scored lead, and its quality is measured by evals.

## 1. Lead schema (4.1)

Fields: name, company, email, phone, need, budget, timeline (text or null), intent (`high`, `medium`, `low`, `none`), confidence (0–1), source_quotes (field → the visitor's words), score (0–100), score_reasons, summary, reasoning, prompt_version, status (`new`, `contacted`, `won`, `lost`). Pydantic model `Lead` in services/ai; table `leads` in migration 003 (Database design §3.2).

## 2. Pipeline (services/ai, POST /leads/extract)

| Step | What | Why |
|---|---|---|
| 4.2 Extract | One call that must fill the `save_lead` tool (Claude `tool_choice`, OpenAI function calling). Missing facts are null | Structured output, no free-text parsing |
| 4.3 Validate | Each filled field needs a quote that really appears in the visitor's messages (or the saved summary); emails and phone digits must appear too. Wrong structure or invalid JSON: one retry | Stops invented contact details and budgets |
| 4.4 Score | Fixed points: contact 30, name 10, need 20, budget 15, timeline 10, intent high 15 / medium 8 / low 3 | Same input, same score; the reasons are shown |
| 4.5 Brief | Second call writes a 10-second summary and 2–3 sentences of reasoning; it never changes the score | The salesperson reads one line |
| 4.6 Versions | Every prompt has an id (`extraction@v1`); it is saved on each LLM call and on the lead | Evals and A/B tests compare versions |

## 3. When extraction runs (4.11)

A conversation ends when the visitor has been quiet for `CONVERSATION_IDLE_MINUTES` (default 10) or the page calls `POST /api/conversations/:id/end`. The worker then runs job `extract_lead`, which upserts the lead (one per conversation). If the visitor comes back later, the chat reopens and is extracted again when it goes quiet. Jobs live in a Postgres table taken with `for update skip locked`, retried with backoff up to 5 times.

## 4. Evals (4.7–4.10)

- **Golden set (4.7):** `services/ai/evals/golden/leads.jsonl`, 30 chats in varied industries and styles (complete, partial, refusals, spam, Hindi-English mix, injection attempts), each with expected fields and a score range.
- **Runner (4.8):** `python -m evals.run_extraction` prints per-field accuracy (exact or contained match, nulls must stay null), score-in-range rate, invented-field count, cost and latency, plus the prompt versions. `--providers anthropic,openai,ollama` compares providers (4.13).
- **Judge (4.9):** `python -m evals.judge` grades the 10-second summaries 1–5 with the judge prompt and reports agreement with human grades in `evals/golden/summary_grades.jsonl`.
- **CI (4.10):** the eval harness tests always run (fake LLM). The real eval job runs only when prompts change and the `LLM_API_KEY` secret exists, and fails below the thresholds in `evals/thresholds.json`.

## 5. Routing and cost (4.12–4.14)

- Model per task stays config (`LLM_MODELS_BY_TASK`). The runner's comparison table is how a task moves to another model; until real numbers exist, every task uses Haiku 5.5.
- Nightly re-scoring (4.14) re-extracts leads made with an older extraction prompt through the Message Batches API (half price), via `POST /batch/extract` and `GET /batch/{id}` in services/ai and the `rescore_batch` / `collect_batch` jobs.

## 6. First deploy (4.15)

Dockerfiles for api (also runs the worker) and ai, a static build of web, and `deploy/docker-compose.yml` with Caddy (HTTPS), PostgreSQL, api, worker and ai on one small server.
