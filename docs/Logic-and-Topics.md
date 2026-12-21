# Logic and topics

What was built in each phase, how the logic works, and the topics each part covers. The big picture (architecture, flows, tenancy, scaling) is in [design/System-Design.md](design/System-Design.md) and the tables are in [design/Database-Design.md](design/Database-Design.md); this doc goes one level deeper, phase by phase, and does not repeat them.

Every step, with its status and commit, is in [Build-Progress.md](Build-Progress.md).

## Contents

1. [Phase 1: the first chat](#phase-1-the-first-chat)
2. [Phase 2: memory and history](#phase-2-memory-and-history)
3. [Phase 3: streaming and many providers](#phase-3-streaming-and-many-providers)
4. [Phase 4: leads, scoring and evals](#phase-4-leads-scoring-and-evals)
5. [Phase 5: knowledge from documents (RAG)](#phase-5-knowledge-from-documents-rag)
6. [Phase 6: the website widget and safety](#phase-6-the-website-widget-and-safety)
7. [Phase 7: many businesses on one system](#phase-7-many-businesses-on-one-system)
8. [Phase 8: dashboard, analytics and tracing](#phase-8-dashboard-analytics-and-tracing)
9. [Phase 9: the agent, MCP, webhooks and CRM](#phase-9-the-agent-mcp-webhooks-and-crm)
10. [Phase 10: cost, speed and model choice](#phase-10-cost-speed-and-model-choice)
11. [Phase 11: production](#phase-11-production)
12. [Phase 12: the pilot](#phase-12-the-pilot)
13. [The fake model](#the-fake-model)
14. [Topic index](#topic-index)

---

## Phase 1: the first chat

**What it does.** A visitor types a message, the API passes it to the AI service, the AI service calls the model and the reply comes back.

**Logic.**
- Three parts, each with one purpose: `apps/web` (React page), `apps/api` (Express, owns the database and sign-in), `services/ai` (FastAPI, owns every model call). The web never talks to the AI service directly.
- The AI service hides the model behind one interface, `LLMClient`, with `complete()` and `stream()`. Everything above it works the same whichever company's model is used.
- Requests and replies are checked by schemas on both sides (pydantic in Python, type guards in TypeScript), so a bad request fails with a clear 4xx instead of a crash later.

**Topics.** Service boundaries, REST, request validation, environment-based config, the chat message format (system prompt, then alternating user and assistant messages).

## Phase 2: memory and history

**What it does.** Every message and every model call is saved, chats can be resumed, and long chats still fit in the model's context window.

**Logic.**
- **Saving.** `conversations`, `messages` and `llm_calls` tables. Each model call stores its provider, model, tokens, cost and prompt version, so cost and quality can be traced back to a single call.
- **Token budget** (`services/ai/app/history.py`, `fit_history`). Walk from the newest message backwards, adding messages while they fit in the budget. Stop at the first one that does not fit, so there is never a gap in the middle. The newest message is always kept. The kept part must start with a visitor message, because the model API wants that.
- **Rolling summary** (`app/summary.py`). Messages that fall out of the budget are folded into a short summary (facts the visitor gave: name, need, budget, timeline). The summary goes into the system prompt, so the model still "remembers" the early part of a long chat.
- **Migrations.** Numbered SQL files run once each, recorded in `schema_migrations` with a checksum, so a changed old migration is caught.
- **Reports.** Plain SQL reports (`npm run report`) for chats, tokens and cost.

**Topics.** Context windows, token estimation, truncation strategies, summarisation memory, relational schema design, migrations, CI.

## Phase 3: streaming and many providers

**What it does.** Replies appear word by word, and if one model company is down the chat moves to another.

**Logic.**
- **Server-Sent Events.** The AI service streams `delta` events, then a `done` event with usage. Express reads that stream and passes it on to the browser in the same format. The page shows text as it arrives and has a Stop button that aborts the request.
- **Mid-stream errors.** If the stream breaks, the partial reply is saved and marked, and an `error` event tells the page. Time to first token is saved for every streamed reply.
- **Providers.** Anthropic (Claude) by its own API, and one OpenAI-compatible client for OpenAI and Ollama (local models). Each converts the shared message format to its API and back.
- **Fallback and circuit breaker** (`app/providers/fallback.py`). Providers are tried in order. Each has a breaker: after N failures in a row it opens and that provider is skipped for a cooldown (30 seconds by default), then one trial request is allowed (half-open). Success closes it. This stops every visitor from waiting for a timeout on a provider that is down.
- **Sampling.** An experiment script compares temperature settings on the same question, to see how much replies vary.

**Topics.** SSE, streaming APIs, backpressure and abort, provider abstraction, retries, circuit breakers, sampling parameters, token counting.

## Phase 4: leads, scoring and evals

**What it does.** After a chat ends, the system pulls out a structured lead (name, contact, need, budget, timeline, intent), scores it and writes a 10-second summary for the business.

**Logic.**
- **Structured output.** The model is forced to call one tool whose input schema is the `Lead` model. This is more reliable than asking for JSON in text.
- **Quote check.** Every field must come with quotes from the visitor's own words. If a quote is not found in what the visitor wrote, the field is rejected and the call is retried once with the error. This stops the model from inventing a budget or a phone number.
- **Rule-based score** (`SCORE_RULES` in `app/leads.py`): contact 30, need 20, budget 15, name 10, timeline 10, plus intent (high 15, medium 8, low 3). Rules are used instead of asking the model for a number, because rules are explainable ("Left an email: +30") and stable.
- **Prompt versions.** Every prompt has a version (`chat@v3`, `extract@v2` ...) saved on each call and lead, so results can be compared across versions.
- **Evals.** A golden set of 30 chats with the right answers. `run_extraction` measures field accuracy; an LLM-as-judge grades the summaries against a rubric. Evals run in CI when a key is set.
- **Background tasks.** Extraction runs in the worker from a Postgres task table (`jobs`) using `FOR UPDATE SKIP LOCKED`, so many workers can share it without taking the same task. Failed tasks retry with backoff. Leads are re-scored nightly.

**Topics.** Function calling / tool use, structured extraction, hallucination checks, validation and retry, explainable scoring, prompt versioning, golden datasets, precision and recall, LLM-as-judge, model routing, task queues.

## Phase 5: knowledge from documents (RAG)

**What it does.** A business uploads its documents (PDF, HTML, Markdown, text) and the assistant answers from them, with numbered sources, and says "I don't know" when the documents do not cover a question.

**Logic.**
- **Parsing and chunking** (`app/knowledge/chunking.py`). Three strategies: fixed size with overlap (800 characters, 100 overlap), recursive (split on paragraphs, then sentences), and by heading (default, keeps sections whole).
- **Embeddings.** Each chunk becomes a vector (Voyage, OpenAI, or a free fake embedder for tests) stored in pgvector with an HNSW index for cosine distance.
- **Hybrid search.** Two searches run: full-text (Postgres `tsvector`) for exact words like product names, and vector search for meaning. They are merged with **reciprocal rank fusion**: each result scores `1 / (60 + rank)` in each list and the scores are added. RRF needs no tuning between the two scales.
- **Reranking.** The top results are reordered by a reranker (Voyage rerank-2.5, or a free word-overlap reranker).
- **Grounded answers.** Excerpts go into the prompt numbered `[1]`, `[2]` ...; the model must cite them, and must say it does not know when nothing relevant was found. Citations are saved on the message.
- **Retrieval evals.** `run_retrieval` measures hit rate and MRR on a set of questions with known answers.
- **Search as a tool.** With `KNOWLEDGE_MODE=tool`, the model decides when to search instead of always getting excerpts.

**Topics.** RAG, chunking trade-offs, embeddings, vector databases and HNSW, cosine similarity, full-text search, hybrid search, RRF, reranking, citations, grounding, retrieval metrics.

## Phase 6: the website widget and safety

**What it does.** A business pastes one script tag on its site and visitors get the chat. The public API is protected against abuse and the model is protected against attacks.

**Logic.**
- **Widget.** `widget.js` draws the chat inside a Shadow DOM, so the host site's CSS cannot break it and its CSS cannot break the host site.
- **Site keys and CORS.** Each website has a public key and a list of allowed origins. The public API checks both, so the widget only works on the business's own domains.
- **Rate limits.** Per IP and per site, in Redis (or memory when Redis is off), with fixed one-minute windows.
- **Prompt injection.** Visitor text, document excerpts and attachments are checked for injection patterns. Excerpts and attachments are wrapped and labelled as untrusted data. 22 golden injection cases test this.
- **Moderation.** A fast heuristic check by default, or a model check.
- **PII redaction in logs.** Emails and phone numbers are masked in log lines in both services.
- **Output checks** (`app/safety/output.py`). Before a reply is shown: prices that are not in the business profile, leaked system prompt text and links to unknown sites are replaced. In streaming, a `replace` event swaps the text already shown.
- **Attachments.** Images and PDFs are size-checked and passed to the model as content blocks.

**Topics.** Embeddable widgets, Shadow DOM, CORS, rate limiting, direct and indirect prompt injection, moderation, PII handling, output filtering, threat modelling.

## Phase 7: many businesses on one system

**What it does.** Many businesses (organizations) share one database and one deployment, each with its own users, settings, documents and leads, and none can see another's data.

**Logic.**
- **Sign-in.** Email and password hashed with scrypt; server-side sessions with the session token stored only as a SHA-256 hash, in an HttpOnly cookie.
- **Tenant id everywhere.** Every business table has `org_id`; triggers fill it from the parent row so it cannot be forgotten.
- **Row-level security.** The API runs tenant queries as the role `lm_tenant` inside `withTenant(orgId)`, which sets `app.org_id` for the transaction. Postgres policies only return and accept rows with that org id. Even a query with a missing `WHERE` cannot leak another business's rows. Tests prove org A cannot read or write org B. The answer to a dashboard request is held until the transaction commits, so the next request always sees what was just saved.
- **Per-organization prompt.** The business profile (name, services, prices, tone) builds the system prompt.
- **Budgets.** Monthly spend and message limits per organization; when reached the chat pauses with code `budget`.
- **Roles and feature flags.** owner, admin, member, viewer; flags such as knowledge, attachments, agent, webhooks, crm, abTests, answerCache.
- **Super-admin panel** at `/admin` for all organizations.

**Topics.** Authentication, password hashing, sessions, multi-tenancy patterns, row-level security, database roles, RBAC, feature flags, usage limits.

## Phase 8: dashboard, analytics and tracing

**What it does.** The business sees its leads, reads any chat with its sources, and sees analytics. The owner can trace any request across services and run A/B tests on prompts.

**Logic.**
- **Leads and chats.** Filters, status changes, and a viewer that shows each answer's citations.
- **Analytics** (`src/analytics/queries.ts`). Chats, leads, qualified rate, cost per qualified lead, per website and per chat model.
- **Tracing.** OpenTelemetry spans in both services with the trace id passed in headers; Jaeger shows the whole path (API, AI service, model call, database).
- **Feedback into evals.** Thumbs up/down and corrections can be exported as new eval cases.
- **A/B tests** (`src/analytics/abtest.ts`). Chats are split between two prompt versions; a two-proportion z-test and a confidence interval show whether the difference is real, and the needed sample size is shown so a test is not stopped too early.
- **Notebook.** A pandas notebook for deeper analysis of exported CSVs.

**Topics.** Dashboards, SQL analytics, unit economics, distributed tracing, OpenTelemetry, feedback loops, A/B testing, z-tests, confidence intervals, sample size, pandas.

## Phase 9: the agent, MCP, webhooks and CRM

**What it does.** An assistant for the business that can search leads and draft follow-ups, an MCP server so other AI tools can use the data, signed webhooks, and HubSpot sync.

**Logic.**
- **Hand-written tool loop** (`app/agent/loop.py`). Call the model with tools; if it asks for tools, run them, add the results, call again; stop on a final answer. Limits: 8 steps, 5 tool calls per step. Tool inputs are validated with pydantic and tool errors go back to the model as results, so it can recover.
- **Human approval.** Anything that sends (an email draft) waits in `agent_actions` until a person approves it on the Assistant page. The agent can prepare, never send.
- **Framework comparison.** The same agent rebuilt in LangGraph; [Agent-Framework-Comparison.md](Agent-Framework-Comparison.md) explains why the hand-written loop stays.
- **MCP server** (`npm run mcp`). Exposes leads and knowledge search as MCP tools, scoped to one organization.
- **Agent evals.** 10 tasks with expected tool calls and outcomes.
- **Webhooks.** `lead.created` events signed with HMAC-SHA256, retried with backoff. An SSRF guard blocks private and internal addresses, also after DNS lookup.
- **HubSpot by OAuth.** Authorization code flow with a `state` check; tokens encrypted with AES-256-GCM and refreshed when they expire; leads synced as contacts.

**Topics.** Agents, tool-use loops, guard rails on agents, human in the loop, LangGraph, Model Context Protocol, webhooks, HMAC signatures, retries and idempotency, SSRF, OAuth 2.0, encryption at rest, CRM sync.

## Phase 10: cost, speed and model choice

**What it does.** Measures and lowers the cost and delay of each chat, load-tests the system, and compares prompting, retrieval and fine-tuning for a small task.

**Logic.**
- **Prompt caching.** The system prompt is split at a `CACHE_BREAK` marker: the stable part (instructions and business profile) is marked for caching; the changing part (chat summary) comes after it. Knowledge excerpts move onto the newest user message so they do not break the cache. Cache writes cost 1.25× input and reads 0.1×; the Usage page shows the cached share. The estimate script showed that short prompts sit under the provider's minimum cacheable size, so the saving only appears for long business profiles.
- **FAQ answer cache** (`src/chat/answerCache.ts`, flag `answerCache`, off by default). Only for the first question of a chat. An exact match, or a stored question with cosine similarity of at least 0.92, returns the saved answer with no model call. Entries expire after 7 days and database triggers clear them when the business profile or documents change, so a stale answer is never served.
- **Latency budget.** `first_token_ms` and `response_ms` saved per reply; p50 and p95 shown against budgets of 1.5 s and 4 s.
- **Load test** (`loadtest/chat.js`, k6). Ramps up visitors chatting at once and checks error rate and p95.
- **Intent classifier** (`app/intent.py`). The same task done three ways: an LLM prompt, a small Naive Bayes model in pure Python (baseline), and a LoRA fine-tune notebook for Colab. **Distillation:** the LLM labels unlabelled chats and those labels train the small model.
- **Embedding models compared** on the same retrieval eval set, with cost per million tokens.
- **Write-up** in [Prompt-RAG-or-Fine-tune.md](Prompt-RAG-or-Fine-tune.md).

**Topics.** Prompt caching, semantic caching and cache invalidation, latency percentiles, load testing, text classification, Naive Bayes, fine-tuning, LoRA, distillation, embedding model selection, cost modelling.

## Phase 11: production

**What it does.** Everything needed to run the product for real businesses: images, CI/CD, cloud infrastructure, monitoring, backups, security review, privacy and a runbook.

**Logic.**
- **Images.** Pinned Python lock file, non-root users, health checks, no extra Linux capabilities, log rotation. One Compose file runs everything on a single server behind Caddy (automatic HTTPS).
- **CI/CD.** CI runs tests, evals and image builds; the deploy workflow builds, pushes, runs migrations as a one-off task, then rolls out new task revisions. GitHub signs in to AWS with OIDC, so there is no long-lived AWS key.
- **Terraform** (`infra/terraform`). ECS Fargate for the services, RDS Postgres, ElastiCache Redis, EFS for uploads, ALB with ACM certificates, Secrets Manager, CloudWatch alarms and a budget alert.
- **Alerts** (`src/monitoring/alerts.ts`). The worker checks daily spend, organizations near budget, failed tasks and backup age, and emails each alert once (recorded in `alerts_sent`).
- **Backups.** `pg_dump` in custom format keeping grants; `restore.sh` recreates the `lm_tenant` role first so row-level security still works after a restore; `restore-test.sh` restores into a new database and checks migrations, tables, policies and column grants. A backup is only trusted once a restore has been tested.
- **Security pass** against the OWASP Top 10 for LLM apps ([Red-Team-OWASP-LLM.md](Red-Team-OWASP-LLM.md)): unknown links removed from replies, password change added, Dependabot turned on.
- **Privacy.** Retention per organization (30 to 3650 days) swept by the worker; delete one chat; erase everything for a visitor's email (files included), with only a hash of the email kept as proof; delete a whole organization. See [Privacy-and-Retention.md](Privacy-and-Retention.md).
- **Runbook** ([Runbook.md](Runbook.md)) for outages, cost spikes, abuse and data requests.

**Topics.** Containers, Docker Compose, reverse proxies and TLS, CI/CD, OIDC, infrastructure as code, Terraform, ECS, managed databases, monitoring and alerting, backup and restore testing, OWASP LLM Top 10, dependency scanning, data retention, right to erasure, incident response.

## Phase 12: the pilot

**What it does.** Guides and templates to set the product up for a first real business, and a weekly report for them.

**Logic.**
- [pilot/](pilot/README.md): discovery call guide, scoping template, onboarding checklist, website and CRM integration steps, case study template.
- **Weekly report** (`npm run weekly-report -- <slug>`). The funnel (chats, leads, qualified leads), the top leads, AI cost, cost per qualified lead, reply speed and how many answers came from the FAQ cache, for the last 7 days, as Markdown to paste into a message.

**Topics.** Scoping, onboarding, success metrics, reporting.

## The fake model

`LLM_PROVIDERS=fake` runs the whole product with no API key (`app/providers/fake.py`). It answers chats from the business profile and excerpts, fills the extraction tool from what the visitor actually wrote (name, email, phone, budget in rupees or dollars, timeline), and returns zero cost. It is used for PC try-outs, the load test and tests. Switching to a real model is one setting; see [PC-Run-Guide.md](PC-Run-Guide.md).

## Topic index

| Topic | Where |
|---|---|
| Token budgets, summaries | Phase 2 |
| SSE streaming | Phase 3 |
| Provider abstraction, fallback, circuit breaker | Phase 3 |
| Structured output, tool use | Phase 4 |
| Evals, golden sets, LLM-as-judge | Phases 4, 5, 6, 9 |
| Prompt versioning, A/B tests | Phases 4, 8 |
| Task queue, background worker | Phase 4 |
| Chunking, embeddings, pgvector, HNSW | Phase 5 |
| Hybrid search, RRF, reranking, citations | Phase 5 |
| Prompt injection, moderation, output checks | Phase 6 |
| CORS, rate limits, Shadow DOM | Phase 6 |
| Sessions, scrypt, RBAC | Phase 7 |
| Row-level security, multi-tenancy | Phase 7 |
| Analytics, cost per qualified lead | Phase 8 |
| OpenTelemetry tracing | Phase 8 |
| Agents, human approval, LangGraph | Phase 9 |
| MCP | Phase 9 |
| Webhooks, HMAC, SSRF | Phase 9 |
| OAuth 2.0, encryption at rest | Phase 9 |
| Prompt caching, semantic cache | Phase 10 |
| Latency percentiles, load testing | Phase 10 |
| Fine-tuning, LoRA, distillation | Phase 10 |
| Docker, CI/CD, Terraform, AWS | Phase 11 |
| Monitoring, backups, restore tests | Phase 11 |
| OWASP LLM Top 10, privacy, retention | Phase 11 |
