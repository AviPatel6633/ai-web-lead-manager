# Phase 8 design: dashboard, analytics and tracing

- **Step:** 8.0 · **Date:** 21 Dec 2026 · written on `build/complete-product`
- **Goal:** each business manages its leads; the product owner sees what every qualified lead costs and why the AI did what it did.

## Metrics

| Metric | Definition | Where |
|---|---|---|
| Qualified lead | a lead with score ≥ 60 (`QUALIFIED_SCORE`) | analytics, A/B tests, notebook |
| Conversion rate | qualified leads ÷ conversations started in the period | per website |
| Cost of a conversation | every LLM call tied to it: replies, summaries, extraction, brief, moderation, search decisions, attachments | viewer, analytics |
| Cost per qualified lead | the cost of all conversations ÷ the qualified leads they made (not only the qualified ones' cost: the others are what it took to find them) | per website, per chat model |
| Chat model of a conversation | the model that wrote most of its replies | per model |
| Reply time | average `latency_ms` of chat calls; percentiles in the notebook | per website |
| Funnel | chats → 2+ visitor messages → lead → qualified → contacted → won | analytics |

All dashboard queries run under row-level security (Phase 7), so they need no organization filter of their own.

## Pages

- **Leads** (8.1): search (name, company, email, need), status, feedback and "qualified only" filters; status changes in place (member role and up).
- **Conversation viewer** (8.2): the transcript with citations, the lead with each field editable, the cited document excerpts, attached files, safety flags, and every AI call with model, cost, prompt version and trace id.
- **Analytics** (8.3, 8.5): chats per day (with the qualified share), the funnel, tables per website and per chat model with cost per qualified lead.
- **A/B tests** (8.7): only when the organization has the `abTests` feature.

## Tracing (8.4)

| Decision | Choice | Why |
|---|---|---|
| T1 Standard | OpenTelemetry, exported over OTLP/HTTP | Works with Jaeger (free, local), Grafana Tempo, Honeycomb, and Langfuse's OTLP endpoint. No vendor SDK in the code |
| T2 Off by default | Nothing is set up unless `OTEL_EXPORTER_OTLP_ENDPOINT` is set | No cost and no data leaving the server unless asked |
| T3 One trace per turn | The API starts the span and sends `traceparent` to services/ai, which joins it | The whole turn in one view: search, each LLM call, guardrails |
| T4 What an LLM span holds | GenAI conventions: `gen_ai.system`, `gen_ai.request.model`, `gen_ai.usage.input_tokens/output_tokens`, plus `llm.cost_usd`, `llm.latency_ms`, `llm.time_to_first_token_ms` | Filter and sum by model and cost in any backend |
| T5 Prompts and replies in spans | Not recorded | They hold visitor data; the conversation viewer already shows them to the right people |
| T6 Link from the dashboard | `llm_calls.trace_id` | Find the trace for a call in one search |

Spans: `chat turn`, `chat turn (streamed)`, `visitor attachment`, `knowledge search`, `job <kind>` in the API and worker; `POST /chat` (etc.), `llm <task>`, `llm chat (stream)`, `knowledge search (tool)` in services/ai.

## Feedback to evals (8.6)

On the conversation viewer, "Lead is right" marks it good; editing fields and "Save corrections" marks it wrong with the fixes. `npm run export-feedback` turns both into cases in the golden-set format (good: its own fields, intent and score ±10 expected; wrong: the corrected fields, any intent and score). The file is git-ignored because it holds real messages; `--redact` masks emails and phone numbers (and then expects none). Run them with `python -m evals.run_extraction --cases evals/golden/feedback.jsonl`.

## A/B tests (8.7)

- One running test per organization, two chat prompt versions services/ai knows (`chat@v3`, `chat@v3-contact-first`), a split (default 50/50).
- A new conversation gets a variant from a hash of its id, so every turn of that chat uses the same prompt. The version is recorded on each chat call.
- The outcome is the qualified-lead rate. The result shows each rate, B − A with a 95% confidence interval, a two-sided two-proportion z-test p-value, and the conversations per variant needed to detect that difference with 80% power.
- The verdict refuses to read a test with fewer than 100 conversations per variant, and reminds to run to the planned size before switching (checking every day and stopping at the first p < 0.05 finds "winners" that are noise).

## Analysis notebook (8.8)

`npm run export-csv` writes `llm_calls.csv`, `leads.csv` (scores and outcomes, no contact details) and `conversations.csv` to `services/ai/notebooks/data/` (git-ignored). `services/ai/notebooks/analysis.ipynb` uses `analysis/metrics.py`: cost by task and model, latency percentiles, cost per qualified lead, score bands, A/B shares, eval history from `evals/results/`.
