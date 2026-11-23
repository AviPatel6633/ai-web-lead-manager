# AIWebLeadManager — Roadmap

**Current phase:** Phase 1 — Local prototype (in progress) · **Next step:** 1.15
**Last updated:** 2026-11-12
**Repo:** github.com/AviPatel6633/ai-web-lead-manager (private) · local: `E:\projects\ai-web-lead-manager`
**Where this file lives:** `docs/Roadmap.md` in the repo (for Claude Code) and `claude/Roadmap.md` in the Claude Project (for chats). Keep both copies the same (Decision #22). Always say where we are with these step numbers (e.g. "Phase 1, step 1.9").
**Working style:** Learning mode v3 (Decision #32, from 2026-11-12): three tiers. Tier 1: Claude writes most of the code, I write the core part from hints, deep explanation, 2–3 check questions. Tier 2: Claude writes it, explains the code and lists the files changed. Tier 3: Claude writes it and gives a short summary. One weekly review; per phase a blank-file rebuild, a bug hunt and a 5-minute explain-back. Details in Learning-Path.md
**Scope (Decision #16):** every topic an AI Engineer / FDE needs is built inside this project. No separate side-demo repos. Each new technology arrives with a real feature that needs it.

Each phase ends with something working and demo-able, plus a one-page design doc (written before) and a 3–5 minute recorded demo (after). Don't start a phase until the previous one runs end to end.

**Step owner tags:** `[me]` I write it (Gen AI code) · `[cc]` Claude Code writes it (plumbing) · `[lead]` I lead it (design, docs, demos, customer work)

**Tier labels (learning mode v3):** **T1** core Gen AI path · **T2** medium · **T3** plumbing. Under v3 the tags mean: `[me]` = Gen AI step (T1 or T2), `[cc]` = T3 unless labelled otherwise, `[lead]` = mine as before. Steps are labelled phase by phase; Phase 2 is labelled, later phases get labels when the phase before them ends. Claude confirms the tier at the start of each step and I can change it.

**Milestones**
- **Interview core** = Phases 1–5 + first deploy (step 4.15). Covers most AI Engineer interview topics with a live demo link.
- **Full product** = Phases 6–11.
- **FDE proof** = Phase 12 (real pilot customer).

## Phase 0 — Setup ✅ done
- [x] Claude desktop app + VS Code extension, mobile app, memory on
- [x] Windows toolchain verified (Git 2.45, Node 24 LTS, Python 3.14, VS Code)
- [x] Private GitHub repo, local folder (on E: since 2026-11-12, first on D:), repo skeleton (d802eae)
- [x] Phase 1 LLM: Claude Haiku 5.5 (Decision #10)
- [x] API key only in `services/ai/.env` (git-ignored, verified)
- [ ] Confirm the monthly spend limit is set in the Claude Console

## Phase 1 — Local prototype (chat round trip) — in progress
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
- [ ] 1.15 `[lead]` **Now:** Phase 1 README run guide + recorded demo (README run guide done: 8ed38b9 on `main`, 2026-11-02; 3–5 min demo still to record)
- [x] Commit + push the v2 learning block in `CLAUDE.md` (6354bad)
- [x] Commit + push the 2026-10-31 docs sync: `docs/Roadmap.md`, `docs/Learning-Path.md`, `CLAUDE.md`, `docs/README.md` (dafafd6)
- [x] Open the second PR from `phase-1/ai-service` into `main` (PR #2, merged 2026-10-31 as 46003c0)
- [x] Commit + push the 2026-11-01 docs sync: `docs/Roadmap.md`, `docs/Learning-Path.md` (4bc5597)
- [x] Merge PR #3 (`phase-1/model-per-task`, step 1.9) into `main` (9364be7, 2026-11-01)
- [x] Commit + push the 2026-11-02 docs fixes, then open + merge the PR from `phase-1/retry-backoff` (step 1.10) into `main` (PR #5)
- [x] Merge the PR from `phase-1/env-handling` (steps 1.13 + 1.14) into `main` (PR #8, 48e5c7f)
- [x] `[me]` **T2** Small fix from the 1.10 review: add the `task` name to the retry WARNING in `_create_with_retries`, so Phase 4 can tell which task is retrying (keyword-only `task` param, not sent to Claude; test `test_retry_warning_names_the_task`; 2026-11-23, not yet committed)
- [ ] **T2** Learning walkthrough of `services/ai` file by file, with `prompts.py` and `llm.py` explained deeply (checklist in Learning-Path.md)

## Phase 2 — Conversations persist + dev workflow
Goal: chats are saved, the model remembers earlier messages, tests run on every push.
Learn first: context windows and memory · relational modeling + SQL · Docker basics · CI basics

- [ ] 2.0 `[lead]` Design doc: schema, history strategy, Docker setup
- [ ] 2.1 `[cc]` **T3** Docker Desktop + `docker-compose` running PostgreSQL locally
- [ ] 2.2 `[lead]` Schema for conversations + messages (role, content, tokens, cost, timestamps), room for tenant ids; migrations
- [ ] 2.3 `[cc]` **T2** Database access layer in Node (decision recorded)
- [ ] 2.4 `[cc]` **T3** Save every message with token counts
- [ ] 2.5 `[me]` **T1** Token-based history truncation (keep the newest turns that fit a budget)
- [ ] 2.6 `[me]` **T1** Rolling summarization of long chats (summary + recent turns)
- [ ] 2.7 `[cc]` **T3** Conversation list and resume in the page
- [ ] 2.8 `[cc]` **T3** GitHub Actions CI: pytest + lint on every push
- [ ] 2.9 `[me]` **T2** SQL practice: cost per conversation, average turns, longest chats
- [ ] 2.10 `[lead]` Phase 2 demo recording

## Phase 3 — Streaming, reliability & LLM theory
Goal: replies stream in word by word, and the app survives a provider outage.
Learn first: LLM theory (tokenization, transformers and attention, sampling, context limits, why hallucination happens, pre-training / fine-tuning / RLHF) · streaming and SSE · reliability patterns

- [ ] 3.0 `[lead]` Design doc: streaming path, provider fallback
- [ ] 3.1 `[me]` Sampling experiment: same prompt 10× at temperature 0 vs 1, compare consistency
- [ ] 3.2 `[me]` Token counting experiment (English, Hindi, numbers, code) and what it means for cost
- [ ] 3.3 `[me]` Streaming in the Python service (SDK streaming → SSE)
- [ ] 3.4 `[cc]` Forward the stream through Express without buffering
- [ ] 3.5 `[cc]` Streaming chat in React with a stop button (cancel)
- [ ] 3.6 `[me]` Token + cost logging for streamed replies; handle errors mid-stream
- [ ] 3.7 `[me]` Second provider behind `LLMClient` (OpenAI or Gemini)
- [ ] 3.8 `[me]` Local open model through Ollama as a third provider
- [ ] 3.9 `[me]` Fallback to another provider on timeouts/outages (simple circuit breaker)
- [ ] 3.10 `[lead]` Phase 3 demo

## Phase 4 — Lead extraction, scoring & evals
Goal: every conversation becomes a structured, scored lead, and quality is measured by evals.
Learn first: structured output, JSON schemas, tool calling · extraction vs classification vs scoring · validating against hallucination · evals (golden set, LLM-as-judge) · few-shot prompts and prompt versioning · background jobs

- [ ] 4.0 `[lead]` Design doc: lead schema, scoring rules, eval plan
- [ ] 4.1 `[me]` Lead schema (pydantic model + table): name, company, need, budget, timeline, intent, confidence, source quotes
- [ ] 4.2 `[me]` Extraction via tool schema / structured output; missing info is null, never invented
- [ ] 4.3 `[me]` Validate output against the conversation; retry on bad JSON
- [ ] 4.4 `[me]` Rule-based score (same input → same score)
- [ ] 4.5 `[me]` LLM reasoning + 10-second sales summary
- [ ] 4.6 `[me]` Prompt versioning: each prompt has a version id, logged with every call
- [ ] 4.7 `[lead]` Golden eval set: ~30 conversations with expected fields and score range
- [ ] 4.8 `[me]` Eval runner: per-field accuracy + report
- [ ] 4.9 `[me]` LLM-as-judge for summary quality, checked against my own grades
- [ ] 4.10 `[cc]` Evals run in CI when a prompt changes
- [ ] 4.11 `[cc]` Background job: extraction runs after the conversation ends (simple DB-backed queue first)
- [ ] 4.12 `[me]` Model routing by task, decided by eval numbers (Decision #7)
- [ ] 4.13 `[me]` Compare 2–3 providers on the eval set (quality + cost); re-check Decision #10
- [ ] 4.14 `[me]` Batch API for nightly re-scoring at lower cost
- [ ] 4.15 `[cc]` **First deploy** (Docker images on a simple cloud host) → live demo link for the CV (proposed as T3 with no deployment learning yet; to confirm. Deployment is learned in Phase 11, Decision #33)
- [ ] 4.16 `[lead]` Phase 4 demo

## Phase 5 — Knowledge base (RAG)
Goal: the bot answers visitor questions from the customer's own documents, with sources.
Learn first: embeddings · vector search and pgvector · chunking strategies · hybrid search · reranking · retrieval metrics · grounding and citations · document parsing

- [ ] 5.0 `[lead]` Design doc: ingestion pipeline, search strategy, eval plan
- [ ] 5.1 `[me]` Cosine similarity and top-k by hand on 20 sentences
- [ ] 5.2 `[cc]` Document upload + parsing (PDF, HTML, text)
- [ ] 5.3 `[me]` Chunking: fixed vs recursive vs heading-based, compared on evals
- [ ] 5.4 `[me]` Embeddings via API, stored in PostgreSQL with pgvector
- [ ] 5.5 `[cc]` Ingestion as a background job (Redis queue + worker)
- [ ] 5.6 `[me]` Vector search top-k
- [ ] 5.7 `[me]` Hybrid search: Postgres full-text + vector, merged with reciprocal rank fusion
- [ ] 5.8 `[me]` Reranking step
- [ ] 5.9 `[me]` Answers with citations; says "I don't know" when docs don't cover it
- [ ] 5.10 `[me]` Retrieval evals: recall@k, MRR, faithfulness
- [ ] 5.11 `[me]` Search as a tool: the bot decides when to look things up
- [ ] 5.12 `[lead]` Phase 5 demo

## Phase 6 — Embeddable widget & guardrails
Goal: any website adds the chat with one script tag, and attackers can't misuse it.
Learn first: prompt injection (direct and indirect) · OWASP Top 10 for LLM apps · moderation · PII handling · multimodal input

- [ ] 6.0 `[lead]` Design doc: widget, site keys, threat model
- [ ] 6.1 `[cc]` Widget bundle via script tag (Shadow DOM so host CSS doesn't clash)
- [ ] 6.2 `[cc]` Websites table + public site key
- [ ] 6.3 `[cc]` Public chat endpoint by site key, streaming in the widget
- [ ] 6.4 `[cc]` CORS rules per website
- [ ] 6.5 `[cc]` Rate limiting per site key and IP (Redis)
- [ ] 6.6 `[me]` System prompt hardening + injection attack test set
- [ ] 6.7 `[me]` Indirect injection: instructions hidden inside uploaded docs
- [ ] 6.8 `[me]` Input and output moderation
- [ ] 6.9 `[me]` PII redaction before logs
- [ ] 6.10 `[me]` Output checks: no invented prices, stays on topic
- [ ] 6.11 `[me]` Multimodal: visitor uploads an image or PDF of requirements → fields go into the lead
- [ ] 6.12 `[lead]` Demo on a website you didn't build the widget in

## Phase 7 — Auth & multi-tenancy
Goal: many customer organizations, each seeing only their own data.
Learn first: authentication options · multi-tenant design · row-level security

- [ ] 7.0 `[lead]` Design doc: auth choice, tenant model
- [ ] 7.1 `[lead]` Choose the auth approach (recorded in Decisions.md)
- [ ] 7.2 `[cc]` Organizations, users, websites; tenant id on every row
- [ ] 7.3 `[cc]` Tenant isolation on every query (row-level security); tests prove org A can't read org B
- [ ] 7.4 `[me]` Tenant-scoped knowledge base: retrieval never crosses tenants
- [ ] 7.5 `[me]` Per-tenant prompt settings (tone, questions to ask, products)
- [ ] 7.6 `[cc]` Per-tenant usage limits and monthly AI budget
- [ ] 7.7 `[cc]` Roles and feature flags per organization
- [ ] 7.8 `[cc]` Internal super-admin panel (onboarding, websites, features)
- [ ] 7.9 `[cc]` Customer dashboard shell
- [ ] 7.10 `[lead]` Phase 7 demo

## Phase 8 — Dashboard, analytics & observability
Goal: customers manage leads; you see what every qualified lead costs and why the AI did what it did.
Learn first: LLM observability and tracing · product analytics · A/B testing basics · pandas

- [ ] 8.0 `[lead]` Design doc: metrics, tracing
- [ ] 8.1 `[cc]` Lead list with filters and status (new, contacted, won, lost)
- [ ] 8.2 `[cc]` Conversation viewer next to the lead and its sources
- [ ] 8.3 `[cc]` Analytics per website and organization (SQL)
- [ ] 8.4 `[me]` Tracing for every LLM call, retrieval and tool step (Langfuse or OpenTelemetry)
- [ ] 8.5 `[me]` Cost per qualified lead, per website and model
- [ ] 8.6 `[me]` Sales feedback (good/bad lead) feeds new eval cases
- [ ] 8.7 `[me]` A/B test two prompt versions and read the result properly
- [ ] 8.8 `[me]` pandas notebook analysing logs and eval results
- [ ] 8.9 `[lead]` Phase 8 demo

## Phase 9 — Sales agent, MCP & integrations
Goal: sales staff ask an agent for help ("draft follow-ups for last week's hot leads"), and leads flow into their CRM.
Learn first: agent loops, step limits, failure handling · agent frameworks · MCP · human-in-the-loop · webhooks · OAuth

- [ ] 9.0 `[lead]` Design doc: agent tools, approval flow, integrations
- [ ] 9.1 `[me]` Hand-written tool-use loop with tools: search leads, get conversation, draft follow-up
- [ ] 9.2 `[me]` Step limit, tool error handling, validating tool inputs
- [ ] 9.3 `[me]` Human approval before any outward action (sending an email)
- [ ] 9.4 `[me]` Rebuild with one framework (LangGraph or Claude Agent SDK) + comparison note
- [ ] 9.5 `[me]` MCP server exposing leads and conversations
- [ ] 9.6 `[me]` Agent evals: task success rate on 10 scripted tasks
- [ ] 9.7 `[cc]` Webhooks (`lead.created`), signed, with retries
- [ ] 9.8 `[cc]` CRM integration (HubSpot sandbox) via OAuth
- [ ] 9.9 `[lead]` Phase 9 demo

## Phase 10 — Cost, performance & model lab
Goal: cheaper and faster, and you can explain when to fine-tune instead of prompting.
Learn first: prompt and semantic caching · latency (time to first token, p95) · fine-tuning vs RAG vs prompting · LoRA · distillation · serving open models

- [ ] 10.0 `[lead]` Design doc: cost targets
- [ ] 10.1 `[me]` Prompt caching for system prompt and docs; measure the drop
- [ ] 10.2 `[me]` Semantic cache for repeated FAQ questions
- [ ] 10.3 `[me]` Latency budget: time to first token, p50/p95
- [ ] 10.4 `[cc]` Load test (k6 or Locust)
- [ ] 10.5 `[me]` Intent classifier: prompt vs fine-tuned small model (LoRA, Hugging Face, Colab) on the eval set
- [ ] 10.6 `[me]` Distillation: stronger model labels train a cheaper classifier
- [ ] 10.7 `[me]` Compare embedding models on retrieval evals
- [ ] 10.8 `[lead]` Write-up: when to prompt, RAG or fine-tune

## Phase 11 — Hardening & production deployment
Goal: safe and reliable enough for a paying business. This is where I learn deployment, after the build (Decision #33), so the deploy steps here get explanations (T2), not just a summary.
Learn first: containers and cloud · CI/CD · infrastructure as code · security review · data privacy law basics (India DPDP Act, GDPR)

- [ ] 11.0 `[lead]` Design doc: architecture in production
- [ ] 11.1 `[cc]` Production Dockerfiles + compose for all services
- [ ] 11.2 `[cc]` CI/CD: test → evals → build → deploy on merge
- [ ] 11.3 `[cc]` Cloud deploy (AWS or GCP): containers, managed Postgres, secrets manager, HTTPS
- [ ] 11.4 `[cc]` Infrastructure as code basics (Terraform)
- [ ] 11.5 `[cc]` Monitoring and alerts (errors, latency, daily spend)
- [ ] 11.6 `[cc]` Backups + a tested restore
- [ ] 11.7 `[me]` Red-team pass against the OWASP LLM Top 10
- [ ] 11.8 `[lead]` Data retention, delete path, privacy policy
- [ ] 11.9 `[lead]` Incident runbook (provider down, cost spike, bad outputs)

## Phase 12 — Pilot customer & FDE practice
Goal: one real business uses it, and you've done the full forward-deployed loop.
Learn first: discovery calls · scoping and success metrics · stakeholder updates

- [ ] 12.1 `[lead]` Discovery call: their sales process, what a good lead means to them
- [ ] 12.2 `[lead]` Scoping doc with success metrics
- [ ] 12.3 `[me]` Onboard them; tailor prompt and knowledge base
- [ ] 12.4 `[me]` Integrate with their website and CRM
- [ ] 12.5 `[me]` Debug an issue in their code you didn't write
- [ ] 12.6 `[lead]` Weekly report on lead quality and AI cost
- [ ] 12.7 `[lead]` Case study + 10-minute portfolio demo

## Later (only when real usage needs it)
Kubernetes, multi-region, voice agent, SOC 2-style compliance, more CRMs.
