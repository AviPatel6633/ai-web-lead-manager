# Build progress (build/complete-product)

The Roadmap built straight through, with the learning parts removed. Later sessions start here.

- **Branch:** `build/complete-product`, cut from `main` at c44856d (Phase 1 done, 2.0 design doc and 2.8 CI merged)
- **Never** merge into `main` without the owner's yes. `session/2026-12-05` stays untouched (its Phase 2 code was reused here, step by step).
- **Tests:** fake LLM everywhere; no real API key is used. Database tests run against PostgreSQL.
- **Design:** [System design](design/System-Design.md) · [Database design](design/Database-Design.md)

## Learning items removed

I CODE steps are written by Claude. Practice packs, per-phase rebuilds, bug hunts, explain-backs, Python exercises, session plans, daily session files and the progress page are not part of this branch. Steps that were only learning are listed as skipped below. The learning files that came from `main` (Learning-Path.md, Progress-Log.md, Session-Plan.md, docs/sessions/ and tools/progress-page/) were removed on 21 Dec 2026; they are still on `main`.

## Steps

| Step | Status | Commit / note |
|---|---|---|
| 0.x Console spend limit | Owner's to do | Set a monthly limit in the Claude Console before using a real key |
| 2.0 Design doc | Done on main | docs/Phase-2-Design.md |
| 2.1 PostgreSQL in Docker | Done | docker-compose.yml |
| 2.2 Chat tables migration | Done | migrations/001 |
| 2.3 Database layer + migration runner | Done | apps/api/src/db |
| 2.4 Save every message and LLM call | Done | new request format (D4–D6) |
| 2.5 Token-budget truncation | Done | services/ai/app/history.py |
| 2.6 Rolling summary | Done | services/ai/app/summary.py, SUMMARY_PROMPT |
| 2.7 Conversation list and resume | Done | apps/web |
| 2.8 CI | Done on main | .github/workflows/ci.yml |
| 2.9 SQL reports | Done | apps/api/src/reports, `npm run report` |
| 2.10 Phase 2 demo recording | Skipped (owner records demos) | |
| 3.0 Design doc | Done | docs/Phase-3-Design.md |
| 3.1 Sampling experiment | Script done; run on PC | `python -m experiments.sampling` (needs a key) |
| 3.2 Token counting experiment | Script done; run on PC | `python -m experiments.token_count` (needs a key, free endpoint) |
| 3.3 Streaming in services/ai | Done | POST /chat/stream (SSE) |
| 3.4 Stream through Express | Done | POST /api/chat/stream, migration 002 |
| 3.5 Streaming page + Stop | Done | apps/web |
| 3.6 Usage for streamed replies, errors mid-stream | Done | provider + time to first token saved; partial replies saved |
| 3.7 OpenAI provider | Done | providers/openai_compat.py |
| 3.8 Ollama provider | Done | same client, local base URL |
| 3.9 Fallback + circuit breaker | Done | providers/fallback.py |
| 3.10 Phase 3 demo | Skipped (owner records demos) | |
| 4.0 Design doc | Done | docs/Phase-4-Design.md |
| 4.1 Lead schema | Done | `Lead` model, migration 003 `leads` |
| 4.2 Structured extraction | Done | forced tool call, all providers |
| 4.3 Validation + retry | Done | quotes must be in the visitor's words |
| 4.4 Rule-based score | Done | `SCORE_RULES` in app/leads.py |
| 4.5 Reasoning + 10-second summary | Done | brief call |
| 4.6 Prompt versioning | Done | `PROMPT_VERSIONS`, saved on calls and leads |
| 4.7 Golden eval set | Done | 30 chats in evals/golden/leads.jsonl |
| 4.8 Eval runner | Done; run on PC | `python -m evals.run_extraction` |
| 4.9 LLM-as-judge | Done; run on PC | starter grades by Claude: replace with your own grades |
| 4.10 Evals in CI | Done | .github/workflows/evals.yml (needs the LLM_API_KEY secret) |
| 4.11 Background extraction job | Done | `npm run worker`, Postgres job queue |
| 4.12 Model routing by evals | Done (tooling); decision waits for real numbers | `--model task=model`; all tasks stay on Haiku 5.5 |
| 4.13 Compare providers | Done (tooling); run on PC | `--providers anthropic,openai,ollama` |
| 4.14 Batch re-scoring | Done | nightly at RESCORE_HOUR_UTC |
| 4.15 First deploy | Files done; deploy is the owner's step | deploy/ (needs a server and a domain) |
| 4.16 Phase 4 demo | Skipped (owner records demos) | |
| 5.0 Design doc | Done | docs/Phase-5-Design.md |
| 5.1 Cosine + top-k | Done | app/knowledge/vectors.py |
| 5.2 Upload + parsing | Done | POST /api/documents; PDF, HTML, Markdown, text |
| 5.3 Chunking strategies | Done; compare on PC with real embeddings | fixed / recursive / heading (default) |
| 5.4 Embeddings in pgvector | Done | migration 004; Voyage, OpenAI or free fake |
| 5.5 Background ingestion + Redis queue | Done | ingest_document job; RedisQueue when REDIS_URL is set |
| 5.6 Vector search | Done | HNSW cosine |
| 5.7 Hybrid search | Done | full text + vector, reciprocal rank fusion |
| 5.8 Reranking | Done | Voyage rerank-2.5 or free lexical |
| 5.9 Citations + "I don't know" | Done | numbered excerpts, messages.citations |
| 5.10 Retrieval evals | Done; real numbers on PC | `python -m evals.run_retrieval` |
| 5.11 Search as a tool | Done | KNOWLEDGE_MODE=tool |
| 5.12 Phase 5 demo | Skipped (owner records demos) | |
| 6.0 Design doc + threat model | Done | docs/Phase-6-Design.md |
| 6.1 Embeddable widget | Done | apps/web/src/widget, `widget.js`, demo.html |
| 6.2 Websites + site keys | Done | migration 005, /api/websites |
| 6.3 Public widget API | Done | /api/public/:siteKey/... |
| 6.4 CORS per website | Done | allowed_origins |
| 6.5 Rate limits | Done | per IP and per site, Redis or memory |
| 6.6 Prompt injection tests | Done; run on PC | evals/golden/injection.jsonl, `python -m evals.run_injection` |
| 6.7 Indirect injection | Done | excerpts and attachments cleaned and flagged |
| 6.8 Moderation | Done | MODERATION=heuristic (default), llm or off |
| 6.9 PII redaction in logs | Done | Python and Node log lines |
| 6.10 Output checks | Done | invented prices and prompt leaks replaced; `replace` stream event |
| 6.11 Attachments (image or PDF) | Done | /attachments, attach button in the widget |
| 6.12 Phase 6 demo | Skipped (owner records demos) | |
| 7.0 Design doc | Done | docs/Phase-7-Design.md |
| 7.1 Sign-in approach | Done | own email + password, scrypt, server sessions (A1–A6) |
| 7.2 Organizations, users, tenant id | Done | migration 006, triggers fill org_id |
| 7.3 Row-level security | Done | lm_tenant role + withTenant; tests prove org A can't read or write org B |
| 7.4 Tenant-scoped knowledge | Done | search and uploads per organization |
| 7.5 Per-organization prompt settings | Done | business profile, chat@v3 |
| 7.6 Usage limits and monthly budget | Done | code "budget" pauses the chat |
| 7.7 Roles and feature flags | Done | owner/admin/member/viewer; FEATURES in src/orgs/features.ts |
| 7.8 Super-admin panel | Done | /admin; `npm run create-admin` |
| 7.9 Customer dashboard shell | Done | /app |
| 7.10 Phase 7 demo | Skipped (owner records demos) | |
| 8.0 Design doc | Done | docs/Phase-8-Design.md |
| 8.1 Lead list with filters and status | Done | /app/leads |
| 8.2 Conversation viewer with sources | Done | /app/leads/<conversation id> |
| 8.3 Analytics per website and organization | Done | src/analytics/queries.ts, /app/analytics |
| 8.4 Tracing | Done | OpenTelemetry in both services; Jaeger under `--profile tracing` |
| 8.5 Cost per qualified lead | Done | per website and per chat model |
| 8.6 Feedback feeds eval cases | Done | `npm run export-feedback`, `run_extraction --cases` |
| 8.7 A/B test two prompt versions | Done | experiments, z-test, CI, sample size |
| 8.8 pandas notebook | Done; run on PC with real data | services/ai/notebooks/analysis.ipynb, `npm run export-csv` |
| 8.9 Phase 8 demo | Skipped (owner records demos) | |
| 9.0 Design doc | Done | docs/Phase-9-Design.md |
| 9.1 Hand-written tool-use loop | Done | services/ai/app/agent/loop.py |
| 9.2 Step limit, tool errors, input validation | Done | 8 steps, 5 calls a step, pydantic inputs |
| 9.3 Human approval before sending | Done | drafts wait in agent_actions; Assistant page |
| 9.4 Framework rebuild + comparison | Done | app/agent/graph.py (LangGraph), docs/Agent-Framework-Comparison.md |
| 9.5 MCP server | Done | `npm run mcp` |
| 9.6 Agent evals | Done; run on PC | 10 tasks, `python -m evals.run_agent` |
| 9.7 Webhooks | Done | lead.created, signed, retried, SSRF guard |
| 9.8 HubSpot via OAuth | Done; connect on PC with a HubSpot developer account | encrypted tokens, contact sync |
| 9.9 Phase 9 demo | Skipped (owner records demos) | |
| 10.0 Design doc: cost targets | Done | docs/Phase-10-Design.md |
| (10) Fake LLM provider | Done | `LLM_PROVIDERS=fake`: the product runs with no key (PC try-outs, load test) |
| 10.1 Prompt caching, measured | Done; `--live` on PC | `python -m experiments.caching`; Usage page shows the cached share |
| 10.2 FAQ answer cache | Done | answer_cache, `answerCache` feature flag (off by default) |
| 10.3 Latency budget | Done | messages.first_token_ms / response_ms, /app/latency, Usage page |
| 10.4 Load test | Done; one open issue | loadtest/chat.js (k6); see Phase-10-Design.md |
| 10.5 Intent classifier: prompt vs LoRA | Done; LLM and Colab runs on PC | app/intent.py, evals/run_intent.py, notebooks/intent_lora.ipynb |
| 10.6 Distillation | Done; run on PC | `run_intent --distill --unlabeled` |
| 10.7 Embedding models compared | Done; needs Voyage/OpenAI keys | `run_retrieval --compare-embedders` |
| 10.8 Write-up | Done | docs/Prompt-RAG-or-Fine-tune.md |
| 11.0 Design doc: production architecture | Done | docs/Phase-11-Design.md |
| 11.1 Production Dockerfiles + Compose | Done | pinned Python lock, health checks, no capabilities, log rotation, `scripts/deploy-compose.sh` |
| 11.2 CI/CD | Done; needs AWS variables to deploy | `.github/workflows/deploy.yml`; CI builds the images |
| 11.3 Cloud deploy (AWS) | Written, not applied (owner's) | infra/terraform: ECS Fargate, RDS, ElastiCache, EFS, ALB, Secrets Manager |
| 11.4 Terraform | Written, `terraform fmt` only | provider download blocked on the build machine; first `plan` is the owner's |
| 11.5 Monitoring and alerts | Done | worker alerts (spend, budgets, failed jobs, backups); CloudWatch alarms in Terraform |
| 11.6 Backups + tested restore | Done | scripts/backup.sh, restore.sh, restore-test.sh (run here and in CI) |
| 11.7 Red-team pass (OWASP LLM Top 10) | Done | docs/Red-Team-OWASP-LLM.md; fixed unknown links, password change, Dependabot |
| 11.8 Retention, delete path, privacy | Done | docs/Privacy-and-Retention.md, docs/templates/Privacy-Policy-Template.md |
| 11.9 Incident runbook | Done | docs/Runbook.md |
| 12.1 Discovery call | Owner's | docs/pilot/Discovery-Call-Guide.md |
| 12.2 Scoping doc | Owner's | docs/pilot/Scoping-Template.md |
| 12.3 Onboard and tailor | Owner's, with the dashboard | docs/pilot/Onboarding-Checklist.md |
| 12.4 Website and CRM integration | Built; done with the business | docs/pilot/Website-and-CRM-Integration.md |
| 12.5 Debug an issue in their code | Owner's, when it happens | docs/Runbook.md for this product's side |
| 12.6 Weekly report | Built | `npm run weekly-report -- <slug>`, docs/pilot/Weekly-Report.md |
| 12.7 Case study and demo | Owner's, after the pilot | docs/pilot/Case-Study-Template.md |

## Decisions made while building

Defaults picked where the design left a choice; the owner can change any of them.

| # | Decision | Where |
|---|---|---|
| B0 | Phase 2 design's G1–G4 taken as written (4,000-token budget, summary when over budget, Haiku for summaries, chars/4 estimate) | 2.5, 2.6 |
| B0a | The summary goes into the chat call's system prompt under a "Summary of the earlier part" heading; summary calls are capped at 400 output tokens | 2.6 |
| B1 | SSE over POST for streaming; events start, delta, done, error (+ meta from the API) | 3.3–3.5 |
| B2 | Second provider OpenAI (default model gpt-5-mini, price set in LLM_PRICES_PER_MTOK), third Ollama (llama3.2) | 3.7, 3.8 |
| B2a | Fallback only before the first token of a stream; breaker opens after 3 failures for 30 s | 3.9 |
| B2b | A stopped or failed stream saves the partial reply and an estimated LLM call (input tokens from `start`, output chars / 4) | 3.4 |
| B3 | Intent levels high/medium/low/none; score = contact 30, name 10, need 20, budget 15, timeline 10, intent 15/8/3/0 | 4.4 |
| B3a | A chat ends after CONVERSATION_IDLE_MINUTES (10) without a message, or by POST /api/conversations/:id/end | 4.11 |
| B3b | Internal endpoints use an ADMIN_TOKEN bearer until sign-in (Phase 7) | 4.11 |
| B3c | Batch re-scoring only redoes extraction; the brief and the status stay | 4.14 |
| B3d | First deploy: one server, Caddy serves the pages and proxies /api | 4.15 |
| B4 | Embeddings default to a free word-hash fake so everything runs with one key; set EMBEDDING_PROVIDER=voyage for real quality | 5.4 |
| B4a | Heading chunking is the default (~800 chars); the fake-embedding eval can't tell strategies apart, so re-run 5.10 with Voyage before changing it | 5.3, 5.10 |
| B4b | KNOWLEDGE_MODE=always by default (search before every reply); tool mode uses a small structured decision call instead of a native tool loop, so it works on all providers and with streaming | 5.9, 5.11 |
| B4c | Uploads are base64 JSON (10 MB cap) behind ADMIN_TOKEN; files on disk in UPLOAD_DIR (object storage in Phase 11) | 5.2 |
| B5 | Site keys are public (`site_` + 24 hex); websites are managed with ADMIN_TOKEN until sign-in | 6.2 |
| B5a | Rate limits 20 messages a minute per visitor IP and 300 per website | 6.5 |
| B5b | Injection patterns only flag a turn; the reply still comes from the hardened prompt, and output checks decide what is shown | 6.6 |
| B5c | A reply with a price not found in the excerpts or the visitor's own (non-steering) message is replaced with a hand-over to the team | 6.10 |
| B5d | Moderation is a free word list by default; MODERATION=llm adds a small structured call per message | 6.8 |
| B5e | Attachments: PNG, JPEG, WebP, GIF or PDF up to 5 MB; text-based PDFs skip the model | 6.11 |
| B6 | Own sign-in (scrypt, cookie sessions stored hashed, CSRF header) instead of a hosted auth service | 7.1 |
| B6a | No public sign-up: the super-admin onboards organizations with invite links (copied by hand until email sending exists) | 7.8 |
| B6b | RLS is enforced for dashboard requests (role lm_tenant); widget, worker and super-admin run as the owner and scope by site key or job | 7.3 |
| B6c | Pre-Phase-7 data and the internal test chat belong to a fixed Default organization | 7.2 |
| B6d | Budget and conversation limits are per calendar month (UTC); reaching one pauses the chat with the fallback contact | 7.6 |
| B7 | A lead is qualified at score 60 or more; cost per qualified lead divides the cost of all conversations by the qualified ones | 8.3, 8.5 |
| B7a | Tracing is OpenTelemetry over OTLP, off by default; prompts and replies are not put in spans | 8.4 |
| B7b | A/B tests compare the qualified-lead rate; no verdict under 100 conversations per variant | 8.7 |
| B7c | Feedback exports go to a git-ignored file because they hold real visitor messages | 8.6 |
| B8 | The assistant keeps the hand-written loop by default; LangGraph is available with engine=graph | 9.4 |
| B8a | The assistant only proposes emails; a member approves each; EMAIL_PROVIDER=log by default | 9.3 |
| B8b | Webhooks and HubSpot fire on lead creation only (not on every re-extraction) | 9.7, 9.8 |
| B8c | The MCP server is read-only and runs over stdio per organization | 9.5 |
| B9 | Prompt caching on Claude for chat and agent calls only; document excerpts ride on the newest visitor message so the history stays cacheable (same prompt text, so the prompt version stays chat@v3) | 10.1 |
| B9a | FAQ cache: first questions only, exact or 0.92 cosine match, 7 days, cleared when documents or the profile change, off by default | 10.2 |
| B9b | Latency targets p95: 1.5 s to the first words, 4 s to the whole reply (LATENCY_BUDGET_*) | 10.3 |
| B9c | Intent set: buy, pricing, info, support, spam; the classifier is a lab, not yet used in the chat | 10.5 |
| B10 | Production in `ap-south-1`; ECS Fargate without a NAT gateway (tasks in public subnets, inbound only from the load balancer); uploads on EFS | 11.0, 11.3 |
| B10a | Migrations run as a one-off task before services update on AWS; forward-only, so rollbacks never touch the database | 11.2 |
| B10b | Alert thresholds: daily AI spend $5, a business at 80% of its budget, any job that gave up, backups older than 36 h | 11.5 |
| B10c | Backups keep privileges (CRM token column grants survive); 14 days kept; restore test weekly and in CI | 11.6 |
| B10d | Replies may only link to sites found in the excerpts, the business profile or the visitor's words | 11.7 |
| B10e | Chats are kept 365 days after the last message by default (30-3650 per business); erasure keeps cost records unlinked and only a hash of an erased email | 11.8 |
| B11 | Dashboard answers are sent only after their transaction commits (`holdUntilCommit` in src/orgs/tenantRoute.ts). Before this, a save could reach the browser before COMMIT, so the next request sometimes read old data; that was the cause of the rare test failures under full-suite load | final check |

## Open issues

- 10.4: in 2 of 10 load-test runs about 1% of chat turns failed with the AI service rejecting the history ("the last message must come from the user"); not reproduced since. apps/api now logs the full rejected request. Watch for it in the pilot.

## Fixed in the final check

- Rare dashboard test failures under load (leads-dashboard A/B test, privacy retention, webhooks list): the answer left before COMMIT. Fixed by B11, with tests/tenant-route.test.ts; the full API suite then passed 10 runs in a row.

## What's next

The roadmap is built, with the PC run guide (docs/PC-Run-Guide.md) and the logic and topics doc (docs/Logic-and-Topics.md). Left: the owner's run on a PC, review and merge, then the pilot.

## Questions for the owner

None yet.
