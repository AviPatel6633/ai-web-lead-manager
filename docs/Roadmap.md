# AIWebLeadManager — Roadmap

**Current phase:** Phase 2 — Conversations persist + dev workflow (Phase 1 done 2026-12-02) · **Next step:** 2.5 (I CODE), after reviewing 2.4 and 2.7
**Last updated:** 2026-12-08
**Repo:** github.com/AviPatel6633/ai-web-lead-manager (private) · local: `E:\projects\ai-web-lead-manager`
**Where this file lives:** `docs/Roadmap.md` in the repo (for Claude Code) and `claude/Roadmap.md` in the Claude Project (for chats). Keep both copies the same (Decision #22). Always say where we are with these step numbers (e.g. "Phase 1, step 1.9").
**Working style:** learning mode v4, three modes (Decision #34, from 2026-12-01). Every remaining step has one mode, and Claude names it at the start of the step: **I CODE** (I write it from hints, never the answer) · **CLAUDE CODES** (Claude writes it, explains it properly and lists the files changed) · **REVIEW ONLY** (Claude writes it; I review a short summary and the diff). Every new concept gets a five-part explanation in every mode, tracked in the concept list (Decision #36). Criteria, examples and the concept list are in Learning-Path.md. Future steps may be prepared ahead only when everything they need is done (Decision #37, see Preparing work ahead)
**Scope (Decision #16):** every Gen AI engineering topic is built inside this project. No separate side-demo repos. Each new technology arrives with a real feature that needs it.

Each phase ends with something working and demo-able, plus a one-page design doc (written before) and a 3–5 minute recorded demo (after). Don't start a phase until the previous one runs end to end.

**Old tags:** finished steps keep the tags they were built under: `[me]` I wrote it · `[cc]` Claude Code wrote it · `[lead]` I led it.

**Milestones**
- **Core skills** = Phases 1–5 + first deploy (step 4.15). Covers the core Gen AI topics, with a live demo link.
- **Full product** = Phases 6–11.
- **Real customer** = Phase 12 (a pilot business uses it).

## Sellable v1 (built 2026-12-12, branch `project-demo-ready`)
Built in one go in build mode (Claude writes everything; learning mode paused), taking only what a paying client needs from Phases 2, 4, 6, 7, 8 and 11:
- Phase 2: 2.5 history budget and 2.6 rolling summary done (Claude wrote them). 2.9 SQL practice and 2.10 demo stay open.
- Phase 4 core: lead schema, extraction by forced tool call, validation against the visitor's text, rule-based score, 10-second summary, background extraction after replies (4.1–4.5, 4.11 in simple form).
- Phase 6 core: widget by script tag in a Shadow DOM, site keys, public chat endpoint, CORS per website, rate limits (in memory, not Redis), system prompt hardening + injection test set (6.1–6.6).
- Phase 7/8 light: one admin token instead of logins; per-client prompt settings and monthly budget (7.5, 7.6); lead list with status, conversation viewer, cost per chat (8.1, 8.2).
- New: email (SMTP) and Google Sheet alerts, CSV export, three labelled demo businesses, Docker + Caddy HTTPS deploy files.
Not in v1: streaming, RAG over documents, per-user logins and roles, CRM integrations, evals in CI, observability.

## Preparing work ahead (Decision #37)
Claude may prepare a future step ahead of time only if every step it needs is done. A step is done when it is ticked here and its code is merged into `main`.
1. Check the dependency map (end of this file) before preparing anything.
2. Put prepared code on its own branch, named `prep/<step>-<short-name>` (for example `prep/2.8-ci`), and record it under Prepared ahead below. Never merge it before its dependencies are done. Scheduled session prep uses its own `session/<date>` branches instead (Learning-Path.md, Scheduled sessions).
3. Never write the I CODE parts ahead of time. For an I CODE step, only the setup around my part (wiring, an empty stub and a failing test) may be prepared. Design docs, eval sets, demos and other steps only I can do are never prepared.
4. When the step comes up, prepared work still goes through its mode: start block, five-part concept explanations, then my review.
5. If a later change breaks something prepared, Claude tells me and redoes it.

**Prepared ahead**

| Step | Branch | Built on `main` at | Waiting for | Status |
|---|---|---|---|---|
| — | — | — | — | Nothing prepared yet |

## Phase 0 — Setup ✅ done
- [x] Claude desktop app + VS Code extension, mobile app, memory on
- [x] Windows toolchain verified (Git 2.45, Node 24 LTS, Python 3.14, VS Code)
- [x] Private GitHub repo, local folder (on E: since 2026-11-12, first on D:), repo skeleton (d802eae)
- [x] Phase 1 LLM: Claude Haiku 5.5 (Decision #10)
- [x] API key only in `services/ai/.env` (git-ignored, verified)
- [ ] Confirm the monthly spend limit is set in the Claude Console

## Phase 1 — Local prototype (chat round trip) ✅ done (2026-12-02)
Goal: type a message in a React page → Node → Python → LLM → reply shown.
Learn first: how LLM APIs work · tokens and pricing · prompt basics · keys server-side · Python for AI (typing, pydantic, async/await)

- [x] 1.1 `[cc]` Python venv for `services/ai`
- [x] 1.2 `[cc]` FastAPI `/health` + `/chat` (full history in, reply out), settings from `.env`, `LLMClient` interface
- [x] 1.3 `[me]` Lead-qualifying system prompt (`app/prompts.py`)
- [x] 1.4 `[cc]` Validation (1–50 msgs, 4,000 chars, user turn first/last) and error mapping (503/502)
- [x] 1.5 `[cc]` pytest suite with a fake LLM
- [x] 1.6 `[cc]` AI service merged into `main` via PR #1 (fa82990) and PR #2 (46003c0, 2026-10-31); `llm.py` reads `settings.llm_max_tokens` (b2c67b1)
- [x] 1.7 `[me]` Warn when a reply is cut off at `max_tokens` (0ede8c6, merged in PR #2)
- [x] 1.8 `[me]` Log input/output tokens + cost + latency per call, tagged by task (Decision #9): `estimate_cost` + `PRICES_PER_MTOK` in `llm.py`, `task="chat"` from `main.py` (bea142a, merged in PR #2, 2026-10-31)
- [x] 1.9 `[me]` Request model by task name from a config map (Decision #8): `llm_models_by_task` in `config.py`, `model_for_task` in `llm.py` (falls back to `LLM_MODEL` with a warning), model in the usage log, 2 tests (b085297, merged in PR #3 as 9364be7, 2026-11-01)
- [x] 1.10 `[me]` Retry with exponential backoff + timeout on the LLM call (rate limits, 5xx): `is_retryable`, `backoff_delay`, `ClaudeClient._create_with_retries` in `llm.py`; SDK `max_retries=0`; `LLM_TIMEOUT_SECONDS` / `LLM_MAX_ATTEMPTS` in `config.py`; `tests/test_retry.py` (46da4e3, merged in PR #5, 2026-11-02; 7 check questions moved to the next review; Decisions #25–26)
- [x] 1.11 `[cc]` Scaffold `apps/api` (Express + TS): `/api/chat` proxies to `AI_SERVICE_URL`, timeout 65 s (longer than the AI service's ~61 s worst case, Decision #26) (36c5e04, merged in PR #6, 2026-11-02)
- [x] 1.12 `[cc]` Scaffold `apps/web` (React + Vite + TS): simple chat page, Vite proxies `/api` to `apps/api` (896838a, merged in PR #7, 2026-11-02; Decision #30)
- [x] 1.13 `[cc]` `.env` handling across the three apps: one `.env.example` per service, each `.env` found from the service's own folder, config validated at startup (145b568, merged in PR #8, 2026-11-02; Decision #29)
- [x] 1.14 `[cc]` Friendly errors when the Python service is down or slow: visitor messages by status, "Still thinking…" after 10 s, browser timeout 70 s, Claude timeouts → 504 (5ecf641, merged in PR #8, 2026-11-02; Decisions #27–28)
- [x] 1.15 **I CODE** Phase 1 README run guide + recorded demo (README run guide: 8ed38b9 on `main`, 2026-11-02; 3–5 min demo recorded 2026-12-02 on `session/2026-12-02`: clean start, real chat, usage log line, one hard problem explained)
- [x] Commit + push the v2 learning block in `CLAUDE.md` (6354bad)
- [x] Commit + push the 2026-10-31 docs sync: `docs/Roadmap.md`, `docs/Learning-Path.md`, `CLAUDE.md`, `docs/README.md` (dafafd6)
- [x] Open the second PR from `phase-1/ai-service` into `main` (PR #2, merged 2026-10-31 as 46003c0)
- [x] Commit + push the 2026-11-01 docs sync: `docs/Roadmap.md`, `docs/Learning-Path.md` (4bc5597)
- [x] Merge PR #3 (`phase-1/model-per-task`, step 1.9) into `main` (9364be7, 2026-11-01)
- [x] Commit + push the 2026-11-02 docs fixes, then open + merge the PR from `phase-1/retry-backoff` (step 1.10) into `main` (PR #5)
- [x] Merge the PR from `phase-1/env-handling` (steps 1.13 + 1.14) into `main` (PR #8, 48e5c7f)
- [x] `[me]` **T2** Small fix from the 1.10 review: add the `task` name to the retry WARNING in `_create_with_retries`, so Phase 4 can tell which task is retrying (e5cc7f4 on `phase-1/retry-task-log`, 2026-11-23; merged in PR #9 as 452a3d9)
- [x] **CLAUDE CODES** Learning walkthrough of `services/ai` file by file, with `prompts.py` and `llm.py` explained deeply (checklist in Learning-Path.md) (2026-12-02 on `session/2026-12-02`: the `/chat` request flow, concepts 2, 8, 9, 11, 18, 19, 21, 22, 24, 26 in five parts, experiments (a)–(c); no code changes)

## Phase 2 — Conversations persist + dev workflow
Goal: chats are saved, the model remembers earlier messages, tests run on every push.
Learn first: context windows and memory · relational modeling + SQL · Docker basics · CI basics

- [x] 2.0 **CLAUDE CODES** (was I CODE; I changed the mode on 2026-12-05 to save time) Design doc: schema, history strategy, Docker setup (`docs/Phase-2-Design.md`, 8107b2b on `session/2026-12-03`, built from my draft 1; Gen AI decisions G1–G4 OK'd 2026-12-05)
- [x] 2.1 **REVIEW ONLY** Docker Desktop + `docker-compose` running PostgreSQL locally (`docker-compose.yml`, 30e4091 on `session/2026-12-05`; verified in use on 2026-12-05: the 2.2 check and the 2.3 migrations ran on it)
- [x] 2.2 **CLAUDE CODES** (was I CODE; I changed the mode on 2026-12-05 after the first review) Schema for conversations + messages (role, content, tokens, cost, timestamps), room for tenant ids; migrations (`apps/api/migrations/001_create_chat_tables.sql`: I wrote the three tables, 587ee6b, all 8 checks passed; Claude wrote the review fixes, 51ecda9; 2026-12-05)
- [x] 2.3 **CLAUDE CODES** Database access layer in Node (decision recorded) (`pg` pool, `withTransaction`, our own migration runner `npm run migrate`, startup check, database tests; D10, D11; efe8bdd on `session/2026-12-05`, 2026-12-05)
- [ ] 2.4 **REVIEW ONLY** Save every message with token counts (built 2026-12-08, e0a3a5c on `session/2026-12-05`, CI green; left: my review of the diff and a run on my PC)
- [ ] 2.5 **I CODE** Token-based history truncation (keep the newest turns that fit a budget) (setup ready 2026-12-08: stubs, wiring and `tests/test_history.py`; practice pack in `practice/phase-2/2.5-token-budget/`)
- [ ] 2.6 **I CODE** Rolling summarization of long chats (summary + recent turns) (setup ready 2026-12-08: stubs, wiring and `tests/test_summary.py`; the summary prompt and its place in the call are a Gen AI decision to confirm first; practice pack in `practice/phase-2/2.6-rolling-summary/`)
- [ ] 2.7 **REVIEW ONLY** Conversation list and resume in the page (built 2026-12-08 on `session/2026-12-05`, CI green; left: my review of the diff and a run on my PC)
- [x] 2.8 **REVIEW ONLY** GitHub Actions CI: pytest + lint on every push (`.github/workflows/ci.yml`: ruff + pytest, typecheck + Vitest for both Node apps, web build; 539fa1a on `session/2026-12-03`, green on every push; approved 2026-12-05)
- [ ] 2.9 **I CODE** SQL practice: cost per conversation, average turns, longest chats (practice data, expected results and an empty answer file ready 2026-12-08 in `practice/phase-2/2.9-sql-practice/`)
- [ ] 2.10 **I CODE** Phase 2 demo recording (script outline and explain-back questions in `practice/phase-2/2.10-demo/`)

## Phase 3 — Streaming, reliability & LLM theory
Goal: replies stream in word by word, and the app survives a provider outage.
Learn first: LLM theory (tokenization, transformers and attention, sampling, context limits, why hallucination happens, pre-training / fine-tuning / RLHF) · streaming and SSE · reliability patterns

- [ ] 3.0 **I CODE** Design doc: streaming path, provider fallback
- [ ] 3.1 **I CODE** Sampling experiment: same prompt 10× at temperature 0 vs 1, compare consistency
- [ ] 3.2 **CLAUDE CODES** Token counting experiment (English, Hindi, numbers, code) and what it means for cost
- [ ] 3.3 **I CODE** Streaming in the Python service (SDK streaming → SSE)
- [ ] 3.4 **CLAUDE CODES** Forward the stream through Express without buffering
- [ ] 3.5 **CLAUDE CODES** Streaming chat in React with a stop button (cancel)
- [ ] 3.6 **CLAUDE CODES** Token + cost logging for streamed replies; handle errors mid-stream
- [ ] 3.7 **CLAUDE CODES** Second provider behind `LLMClient` (OpenAI or Gemini)
- [ ] 3.8 **REVIEW ONLY** Local open model through Ollama as a third provider
- [ ] 3.9 **I CODE** Fallback to another provider on timeouts/outages (simple circuit breaker)
- [ ] 3.10 **I CODE** Phase 3 demo

## Phase 4 — Lead extraction, scoring & evals
Goal: every conversation becomes a structured, scored lead, and quality is measured by evals.
Learn first: structured output, JSON schemas, tool calling · extraction vs classification vs scoring · validating against hallucination · evals (golden set, LLM-as-judge) · few-shot prompts and prompt versioning · background jobs

- [ ] 4.0 **I CODE** Design doc: lead schema, scoring rules, eval plan
- [ ] 4.1 **CLAUDE CODES** Lead schema (pydantic model + table): name, company, need, budget, timeline, intent, confidence, source quotes
- [ ] 4.2 **I CODE** Extraction via tool schema / structured output; missing info is null, never invented
- [ ] 4.3 **I CODE** Validate output against the conversation; retry on bad JSON
- [ ] 4.4 **I CODE** Rule-based score (same input → same score)
- [ ] 4.5 **I CODE** LLM reasoning + 10-second sales summary
- [ ] 4.6 **CLAUDE CODES** Prompt versioning: each prompt has a version id, logged with every call
- [ ] 4.7 **I CODE** Golden eval set: ~30 conversations with expected fields and score range
- [ ] 4.8 **I CODE** Eval runner: per-field accuracy + report
- [ ] 4.9 **I CODE** LLM-as-judge for summary quality, checked against my own grades
- [ ] 4.10 **REVIEW ONLY** Evals run in CI when a prompt changes
- [ ] 4.11 **CLAUDE CODES** Background job: extraction runs after the conversation ends (simple DB-backed queue first)
- [ ] 4.12 **CLAUDE CODES** Model routing by task, decided by eval numbers (Decision #7)
- [ ] 4.13 **CLAUDE CODES** Compare 2–3 providers on the eval set (quality + cost); re-check Decision #10
- [ ] 4.14 **CLAUDE CODES** Batch API for nightly re-scoring at lower cost
- [ ] 4.15 **REVIEW ONLY** **First deploy** (Docker images on a simple cloud host) → a live demo link (no deployment learning here; deployment is learned in Phase 11, Decision #33)
- [ ] 4.16 **I CODE** Phase 4 demo

## Phase 5 — Knowledge base (RAG)
Goal: the bot answers visitor questions from the customer's own documents, with sources.
Learn first: embeddings · vector search and pgvector · chunking strategies · hybrid search · reranking · retrieval metrics · grounding and citations · document parsing

- [ ] 5.0 **I CODE** Design doc: ingestion pipeline, search strategy, eval plan
- [ ] 5.1 **I CODE** Cosine similarity and top-k by hand on 20 sentences
- [ ] 5.2 **CLAUDE CODES** Document upload + parsing (PDF, HTML, text)
- [ ] 5.3 **I CODE** Chunking: fixed vs recursive vs heading-based, compared on evals
- [ ] 5.4 **CLAUDE CODES** Embeddings via API, stored in PostgreSQL with pgvector
- [ ] 5.5 **REVIEW ONLY** Ingestion as a background job (Redis queue + worker)
- [ ] 5.6 **CLAUDE CODES** Vector search top-k
- [ ] 5.7 **I CODE** Hybrid search: Postgres full-text + vector, merged with reciprocal rank fusion
- [ ] 5.8 **CLAUDE CODES** Reranking step
- [ ] 5.9 **I CODE** Answers with citations; says "I don't know" when docs don't cover it
- [ ] 5.10 **I CODE** Retrieval evals: recall@k, MRR, faithfulness
- [ ] 5.11 **I CODE** Search as a tool: the bot decides when to look things up
- [ ] 5.12 **I CODE** Phase 5 demo

## Phase 6 — Embeddable widget & guardrails
Goal: any website adds the chat with one script tag, and attackers can't misuse it.
Learn first: prompt injection (direct and indirect) · OWASP Top 10 for LLM apps · moderation · PII handling · multimodal input

- [ ] 6.0 **I CODE** Design doc: widget, site keys, threat model
- [ ] 6.1 **REVIEW ONLY** Widget bundle via script tag (Shadow DOM so host CSS doesn't clash)
- [ ] 6.2 **REVIEW ONLY** Websites table + public site key
- [ ] 6.3 **REVIEW ONLY** Public chat endpoint by site key, streaming in the widget
- [ ] 6.4 **REVIEW ONLY** CORS rules per website
- [ ] 6.5 **CLAUDE CODES** Rate limiting per site key and IP (Redis)
- [ ] 6.6 **I CODE** System prompt hardening + injection attack test set
- [ ] 6.7 **CLAUDE CODES** Indirect injection: instructions hidden inside uploaded docs
- [ ] 6.8 **CLAUDE CODES** Input and output moderation
- [ ] 6.9 **I CODE** PII redaction before logs
- [ ] 6.10 **CLAUDE CODES** Output checks: no invented prices, stays on topic
- [ ] 6.11 **CLAUDE CODES** Multimodal: visitor uploads an image or PDF of requirements → fields go into the lead
- [ ] 6.12 **I CODE** Demo on a website you didn't build the widget in

## Phase 7 — Auth & multi-tenancy
Goal: many customer organizations, each seeing only their own data.
Learn first: authentication options · multi-tenant design · row-level security

- [ ] 7.0 **I CODE** Design doc: auth choice, tenant model
- [ ] 7.1 **I CODE** Choose the auth approach (recorded in Decisions.md)
- [ ] 7.2 **CLAUDE CODES** Organizations, users, websites; tenant id on every row
- [ ] 7.3 **CLAUDE CODES** Tenant isolation on every query (row-level security); tests prove org A can't read org B
- [ ] 7.4 **I CODE** Tenant-scoped knowledge base: retrieval never crosses tenants
- [ ] 7.5 **CLAUDE CODES** Per-tenant prompt settings (tone, questions to ask, products)
- [ ] 7.6 **CLAUDE CODES** Per-tenant usage limits and monthly AI budget
- [ ] 7.7 **REVIEW ONLY** Roles and feature flags per organization
- [ ] 7.8 **REVIEW ONLY** Internal super-admin panel (onboarding, websites, features)
- [ ] 7.9 **REVIEW ONLY** Customer dashboard shell
- [ ] 7.10 **I CODE** Phase 7 demo

## Phase 8 — Dashboard, analytics & observability
Goal: customers manage leads; you see what every qualified lead costs and why the AI did what it did.
Learn first: LLM observability and tracing · product analytics · A/B testing basics · pandas

- [ ] 8.0 **I CODE** Design doc: metrics, tracing
- [ ] 8.1 **REVIEW ONLY** Lead list with filters and status (new, contacted, won, lost)
- [ ] 8.2 **REVIEW ONLY** Conversation viewer next to the lead and its sources
- [ ] 8.3 **CLAUDE CODES** Analytics per website and organization (SQL)
- [ ] 8.4 **CLAUDE CODES** Tracing for every LLM call, retrieval and tool step (Langfuse or OpenTelemetry)
- [ ] 8.5 **I CODE** Cost per qualified lead, per website and model
- [ ] 8.6 **CLAUDE CODES** Sales feedback (good/bad lead) feeds new eval cases
- [ ] 8.7 **CLAUDE CODES** A/B test two prompt versions and read the result properly
- [ ] 8.8 **I CODE** pandas notebook analysing logs and eval results
- [ ] 8.9 **I CODE** Phase 8 demo

## Phase 9 — Sales agent, MCP & integrations
Goal: sales staff ask an agent for help ("draft follow-ups for last week's hot leads"), and leads flow into their CRM.
Learn first: agent loops, step limits, failure handling · agent frameworks · MCP · human-in-the-loop · webhooks · OAuth

- [ ] 9.0 **I CODE** Design doc: agent tools, approval flow, integrations
- [ ] 9.1 **I CODE** Hand-written tool-use loop with tools: search leads, get conversation, draft follow-up
- [ ] 9.2 **I CODE** Step limit, tool error handling, validating tool inputs
- [ ] 9.3 **I CODE** Human approval before any outward action (sending an email)
- [ ] 9.4 **CLAUDE CODES** Rebuild with one framework (LangGraph or Claude Agent SDK) + comparison note
- [ ] 9.5 **I CODE** MCP server exposing leads and conversations
- [ ] 9.6 **CLAUDE CODES** Agent evals: task success rate on 10 scripted tasks
- [ ] 9.7 **REVIEW ONLY** Webhooks (`lead.created`), signed, with retries
- [ ] 9.8 **CLAUDE CODES** CRM integration (HubSpot sandbox) via OAuth
- [ ] 9.9 **I CODE** Phase 9 demo

## Phase 10 — Cost, performance & model lab
Goal: cheaper and faster, and you can explain when to fine-tune instead of prompting.
Learn first: prompt and semantic caching · latency (time to first token, p95) · fine-tuning vs RAG vs prompting · LoRA · distillation · serving open models

- [ ] 10.0 **I CODE** Design doc: cost targets
- [ ] 10.1 **CLAUDE CODES** Prompt caching for system prompt and docs; measure the drop
- [ ] 10.2 **I CODE** Semantic cache for repeated FAQ questions
- [ ] 10.3 **CLAUDE CODES** Latency budget: time to first token, p50/p95
- [ ] 10.4 **REVIEW ONLY** Load test (k6 or Locust)
- [ ] 10.5 **CLAUDE CODES** Intent classifier: prompt vs fine-tuned small model (LoRA, Hugging Face, Colab) on the eval set
- [ ] 10.6 **CLAUDE CODES** Distillation: stronger model labels train a cheaper classifier
- [ ] 10.7 **CLAUDE CODES** Compare embedding models on retrieval evals
- [ ] 10.8 **I CODE** Write-up: when to prompt, RAG or fine-tune

## Phase 11 — Hardening & production deployment
Goal: safe and reliable enough for a paying business. This is where I learn deployment, after the build (Decision #33), so the deploy steps here are CLAUDE CODES (explained), not just a summary.
Learn first: containers and cloud · CI/CD · infrastructure as code · security review · data privacy law basics (India DPDP Act, GDPR)

- [ ] 11.0 **I CODE** Design doc: architecture in production
- [ ] 11.1 **CLAUDE CODES** Production Dockerfiles + compose for all services
- [ ] 11.2 **CLAUDE CODES** CI/CD: test → evals → build → deploy on merge
- [ ] 11.3 **CLAUDE CODES** Cloud deploy (AWS or GCP): containers, managed Postgres, secrets manager, HTTPS
- [ ] 11.4 **CLAUDE CODES** Infrastructure as code basics (Terraform)
- [ ] 11.5 **CLAUDE CODES** Monitoring and alerts (errors, latency, daily spend)
- [ ] 11.6 **CLAUDE CODES** Backups + a tested restore
- [ ] 11.7 **I CODE** Red-team pass against the OWASP LLM Top 10
- [ ] 11.8 **I CODE** Data retention, delete path, privacy policy
- [ ] 11.9 **I CODE** Incident runbook (provider down, cost spike, bad outputs)

## Phase 12 — Pilot customer
Goal: one real business uses it, and you've done the full loop with a customer: discovery, scoping, onboarding, integration and reporting.
Learn first: discovery calls · scoping and success metrics · stakeholder updates

- [ ] 12.1 **I CODE** Discovery call: their sales process, what a good lead means to them
- [ ] 12.2 **I CODE** Scoping doc with success metrics
- [ ] 12.3 **I CODE** Onboard them; tailor prompt and knowledge base
- [ ] 12.4 **CLAUDE CODES** Integrate with their website and CRM
- [ ] 12.5 **I CODE** Debug an issue in their code you didn't write
- [ ] 12.6 **I CODE** Weekly report on lead quality and AI cost
- [ ] 12.7 **I CODE** Case study + 10-minute demo

## Dependency map
**Needs** = the steps whose code, schema or decision a step uses (direct ones only; their own needs come with them). — means nothing unfinished: Phase 1 is done (2026-12-02). Each phase's demo needs the whole phase, and a phase still starts only when the previous one runs end to end.

### Phase 1
| Step | Mode | Needs | Note |
|---|---|---|---|
| 1.15 | I CODE | — | done 2026-12-02 |
| Walkthrough of `services/ai` | CLAUDE CODES | — | done 2026-12-02 |

### Phase 2
| Step | Mode | Needs | Note |
|---|---|---|---|
| 2.0 | CLAUDE CODES | — | done 2026-12-05 (was I CODE) |
| 2.1 | REVIEW ONLY | 2.0 | done 2026-12-05 |
| 2.2 | CLAUDE CODES | 2.0, 2.1 | done 2026-12-05 (was I CODE) |
| 2.3 | CLAUDE CODES | 2.2 | done 2026-12-05 |
| 2.4 | REVIEW ONLY | 2.3 | built 2026-12-08, waiting for my review |
| 2.5 | I CODE | 2.0, 2.4 | needs the per-message token counts saved in 2.4; setup ready |
| 2.6 | I CODE | 2.5 | setup ready |
| 2.7 | REVIEW ONLY | 2.4 | built 2026-12-08, waiting for my review |
| 2.8 | REVIEW ONLY | — | done 2026-12-05 |
| 2.9 | I CODE | 2.4 | practice data ready |
| 2.10 | I CODE | all of Phase 2 |  |

### Phase 3
| Step | Mode | Needs | Note |
|---|---|---|---|
| 3.0 | I CODE | 2.4, 2.6 |  |
| 3.1 | I CODE | — |  |
| 3.2 | CLAUDE CODES | — | standalone experiment |
| 3.3 | I CODE | 3.0 |  |
| 3.4 | CLAUDE CODES | 3.3, 2.4 |  |
| 3.5 | CLAUDE CODES | 3.4, 2.7 |  |
| 3.6 | CLAUDE CODES | 3.3 |  |
| 3.7 | CLAUDE CODES | 3.0, 3.3 |  |
| 3.8 | REVIEW ONLY | 3.7 |  |
| 3.9 | I CODE | 3.7 |  |
| 3.10 | I CODE | all of Phase 3 |  |

### Phase 4
| Step | Mode | Needs | Note |
|---|---|---|---|
| 4.0 | I CODE | 2.4 |  |
| 4.1 | CLAUDE CODES | 4.0, 2.2 |  |
| 4.2 | I CODE | 4.1 |  |
| 4.3 | I CODE | 4.2 |  |
| 4.4 | I CODE | 4.0, 4.1 |  |
| 4.5 | I CODE | 4.2 |  |
| 4.6 | CLAUDE CODES | — | applies to the existing chat prompt first |
| 4.7 | I CODE | 4.0, 4.1 |  |
| 4.8 | I CODE | 4.2, 4.7 |  |
| 4.9 | I CODE | 4.5, 4.7 |  |
| 4.10 | REVIEW ONLY | 4.8, 2.8 |  |
| 4.11 | CLAUDE CODES | 4.2, 2.4 |  |
| 4.12 | CLAUDE CODES | 4.8, 4.9 |  |
| 4.13 | CLAUDE CODES | 4.8, 3.7 |  |
| 4.14 | CLAUDE CODES | 4.4, 4.11 |  |
| 4.15 | REVIEW ONLY | 4.11, 2.1 | the app must work end to end, leads included |
| 4.16 | I CODE | all of Phase 4 |  |

### Phase 5
| Step | Mode | Needs | Note |
|---|---|---|---|
| 5.0 | I CODE | 2.2 |  |
| 5.1 | I CODE | — | standalone, no database |
| 5.2 | CLAUDE CODES | 5.0 |  |
| 5.3 | I CODE | 5.2 |  |
| 5.4 | CLAUDE CODES | 5.3, 2.1 | pgvector runs in the Postgres from 2.1 |
| 5.5 | REVIEW ONLY | 5.4, 4.11 |  |
| 5.6 | CLAUDE CODES | 5.4 |  |
| 5.7 | I CODE | 5.6 |  |
| 5.8 | CLAUDE CODES | 5.7 |  |
| 5.9 | I CODE | 5.6 |  |
| 5.10 | I CODE | 5.9 |  |
| 5.11 | I CODE | 5.9 |  |
| 5.12 | I CODE | all of Phase 5 |  |

### Phase 6
| Step | Mode | Needs | Note |
|---|---|---|---|
| 6.0 | I CODE | 3.5 |  |
| 6.1 | REVIEW ONLY | 6.0, 3.5 |  |
| 6.2 | REVIEW ONLY | 6.0, 2.3 |  |
| 6.3 | REVIEW ONLY | 6.1, 6.2, 3.4 |  |
| 6.4 | REVIEW ONLY | 6.3 |  |
| 6.5 | CLAUDE CODES | 6.3, 5.5 | Redis arrives in 5.5 |
| 6.6 | I CODE | 6.0, 4.8 |  |
| 6.7 | CLAUDE CODES | 6.6, 5.2 |  |
| 6.8 | CLAUDE CODES | 6.0 |  |
| 6.9 | I CODE | 6.0 |  |
| 6.10 | CLAUDE CODES | 6.0, 5.9 |  |
| 6.11 | CLAUDE CODES | 6.1, 4.2 |  |
| 6.12 | I CODE | all of Phase 6 |  |

### Phase 7
| Step | Mode | Needs | Note |
|---|---|---|---|
| 7.0 | I CODE | 6.2 |  |
| 7.1 | I CODE | 7.0 |  |
| 7.2 | CLAUDE CODES | 7.1, 6.2 |  |
| 7.3 | CLAUDE CODES | 7.2 |  |
| 7.4 | I CODE | 7.3, 5.6 |  |
| 7.5 | CLAUDE CODES | 7.2 |  |
| 7.6 | CLAUDE CODES | 7.2, 2.4 |  |
| 7.7 | REVIEW ONLY | 7.2 |  |
| 7.8 | REVIEW ONLY | 7.7 |  |
| 7.9 | REVIEW ONLY | 7.1, 7.3 |  |
| 7.10 | I CODE | all of Phase 7 |  |

### Phase 8
| Step | Mode | Needs | Note |
|---|---|---|---|
| 8.0 | I CODE | 7.9 |  |
| 8.1 | REVIEW ONLY | 7.9, 4.1 |  |
| 8.2 | REVIEW ONLY | 8.1, 5.9 |  |
| 8.3 | CLAUDE CODES | 8.0, 7.3, 2.9 |  |
| 8.4 | CLAUDE CODES | 8.0 |  |
| 8.5 | I CODE | 8.3, 4.4 |  |
| 8.6 | CLAUDE CODES | 8.1, 4.7 |  |
| 8.7 | CLAUDE CODES | 8.3, 4.6 |  |
| 8.8 | I CODE | 8.4, 4.8 |  |
| 8.9 | I CODE | all of Phase 8 |  |

### Phase 9
| Step | Mode | Needs | Note |
|---|---|---|---|
| 9.0 | I CODE | 8.1 |  |
| 9.1 | I CODE | 9.0, 8.1 |  |
| 9.2 | I CODE | 9.1 |  |
| 9.3 | I CODE | 9.2 |  |
| 9.4 | CLAUDE CODES | 9.3 |  |
| 9.5 | I CODE | 9.0, 7.3 |  |
| 9.6 | CLAUDE CODES | 9.3 |  |
| 9.7 | REVIEW ONLY | 9.0, 4.11, 7.2 |  |
| 9.8 | CLAUDE CODES | 9.7 |  |
| 9.9 | I CODE | all of Phase 9 |  |

### Phase 10
| Step | Mode | Needs | Note |
|---|---|---|---|
| 10.0 | I CODE | 8.5 |  |
| 10.1 | CLAUDE CODES | 10.0, 5.9 | the 180-token chat prompt is too short to cache; RAG context is what makes caching pay |
| 10.2 | I CODE | 10.0, 5.4, 5.9 |  |
| 10.3 | CLAUDE CODES | 10.0, 3.6, 8.4 |  |
| 10.4 | REVIEW ONLY | 6.5 |  |
| 10.5 | CLAUDE CODES | 4.8 |  |
| 10.6 | CLAUDE CODES | 10.5 |  |
| 10.7 | CLAUDE CODES | 5.10 |  |
| 10.8 | I CODE | 10.5, 10.6, 10.7 |  |

### Phase 11
| Step | Mode | Needs | Note |
|---|---|---|---|
| 11.0 | I CODE | 4.15, and Phases 9–10 done |  |
| 11.1 | CLAUDE CODES | 11.0, 4.15 |  |
| 11.2 | CLAUDE CODES | 11.1, 4.10 |  |
| 11.3 | CLAUDE CODES | 11.1 |  |
| 11.4 | CLAUDE CODES | 11.3 |  |
| 11.5 | CLAUDE CODES | 11.3, 8.4 |  |
| 11.6 | CLAUDE CODES | 11.3 |  |
| 11.7 | I CODE | 11.3 |  |
| 11.8 | I CODE | 11.0, 7.3 |  |
| 11.9 | I CODE | 11.5 |  |

### Phase 12
| Step | Mode | Needs | Note |
|---|---|---|---|
| 12.1 | I CODE | 11.3 |  |
| 12.2 | I CODE | 12.1 |  |
| 12.3 | I CODE | 12.2, 7.5 |  |
| 12.4 | CLAUDE CODES | 12.3, 6.1, 9.8 |  |
| 12.5 | I CODE | 12.4 |  |
| 12.6 | I CODE | 12.3, 8.5 |  |
| 12.7 | I CODE | 12.6 |  |

## Later (only when real usage needs it)
Kubernetes, multi-region, voice agent, SOC 2-style compliance, more CRMs.
