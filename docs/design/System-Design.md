# AI Web Lead Manager: system design

- **Status:** target design for the finished product (end of Roadmap Phase 11), written 21 Dec 2026 on `build/complete-product`
- **Audience:** any developer joining the project, and reviewers
- **Companion:** [Database-Design.md](Database-Design.md) (every table, key and index)

## 1. What the product does

A business adds one script tag to its website. A chat widget appears. An AI assistant talks with visitors, answers questions from the business's own documents, and asks the questions a good salesperson would ask (need, budget, timeline, contact). When the chat ends, the conversation becomes a **structured, scored lead** that the sales team sees in a dashboard, gets by webhook, or finds in their CRM. Every LLM call is measured, so the business knows what each qualified lead cost.

Main users:

| Who | What they do |
|---|---|
| Website visitor | Chats in the widget. No account |
| Customer team (owner, admin, member) | Sets up websites and the bot, reads leads and chats, gives feedback, uses the sales agent |
| Super-admin (us) | Onboards organizations, sets limits and feature flags |
| Integrations | Receive `lead.created` webhooks; HubSpot gets leads by OAuth; AI tools read leads through the MCP server |

## 2. Architecture at a glance

```mermaid
flowchart LR
  subgraph Browser
    W[Widget<br/>script tag, Shadow DOM]
    D[Dashboard<br/>React + Vite]
  end
  subgraph Edge
    CDN[CDN + HTTPS<br/>static files]
    LB[Load balancer<br/>TLS]
  end
  subgraph Core
    API[apps/api<br/>Node + Express<br/>modular monolith]
    WK[apps/api worker<br/>jobs: extraction,<br/>ingestion, webhooks, CRM]
    AI[services/ai<br/>Python + FastAPI<br/>stateless]
    MCP[MCP server<br/>leads + chats tools]
  end
  subgraph Data
    PG[(PostgreSQL 18<br/>+ pgvector<br/>row-level security)]
    R[(Redis<br/>queue, rate limits,<br/>semantic cache)]
    S3[(Object storage<br/>uploaded documents)]
  end
  subgraph Providers
    C[Claude<br/>primary]
    O[OpenAI<br/>fallback]
    L[Ollama<br/>local/open model]
    V[Embeddings API]
  end
  W --> CDN
  D --> CDN
  W -- /api/public --> LB
  D -- /api --> LB
  LB --> API
  API --> PG
  API --> R
  API -- internal HTTP --> AI
  WK --> PG
  WK --> R
  WK --> S3
  WK -- internal HTTP --> AI
  AI --> C
  AI --> O
  AI --> L
  AI --> V
  AI -- search tool callback --> API
  MCP --> API
```

### The three deployable parts and their rules

| Part | Stack | Owns | Never does |
|---|---|---|---|
| `apps/web` | React 19, Vite, TypeScript | Dashboard pages; the widget bundle (`widget.js`) | Holds secrets (only `VITE_*` reaches the browser) |
| `apps/api` | Node 24, Express 5, TypeScript, `pg` | The database, auth, tenants, rate limits, jobs, webhooks, integrations | Calls an LLM provider directly |
| `services/ai` | Python 3.14, FastAPI, pydantic | Prompts, LLM calls, history budget and summaries, extraction, scoring, embeddings, moderation, evals | Touches the database (it is stateless) |

Why this split: Gen AI logic changes fast and needs Python's ecosystem (evals, notebooks, fine-tuning); the business core needs strong typing, transactions and tenant isolation. Keeping the AI service stateless means it scales horizontally and its tests need no database (fake LLM only).

## 3. Main flows

### 3.1 A visitor chat turn (streaming)

```mermaid
sequenceDiagram
  participant V as Widget
  participant A as apps/api
  participant R as Redis
  participant D as PostgreSQL
  participant P as services/ai
  participant C as LLM provider
  V->>A: POST /api/public/chat/stream {siteKey, conversationId?, message}
  A->>A: check site key, origin (CORS), input size
  A->>R: rate limit per site key + IP
  A->>D: org budget and limits OK? save visitor message
  A->>D: load summary + messages after it, tenant settings, prompt version
  A->>P: POST /chat/stream {settings, summary, messages}
  P->>P: moderation, injection checks, fit history (budget), maybe summary call
  P->>A: tool call: search knowledge base (when the bot decides)
  A->>D: hybrid search (vector + full text) inside this tenant
  A-->>P: top chunks
  P->>C: system prompt + summary + recent turns + chunks (stream)
  C-->>P: tokens
  P-->>A: SSE: tokens..., then usage + citations + summary
  A-->>V: SSE: tokens... then done {conversationId}
  A->>D: save reply, every LLM call (tokens, cost, latency, model, prompt version, trace id)
```

Key points:
- The browser sends only the new message (design D4). The database is the source of truth, so a visitor can't forge history.
- The visitor's message is saved before the LLM call (D6), so a contact detail is never lost to an outage.
- Timeouts grow at each layer: AI ~61 s < API 65 s < browser 70 s.
- If Claude times out or is down, the AI service falls back to the second provider (circuit breaker, step 3.9).

### 3.2 From conversation to lead

```mermaid
sequenceDiagram
  participant A as apps/api
  participant Q as Job queue
  participant WK as Worker
  participant P as services/ai
  participant D as PostgreSQL
  A->>Q: enqueue extract_lead(conversationId) when the chat goes idle or ends
  WK->>Q: take job (with retries + backoff)
  WK->>D: load the conversation
  WK->>P: POST /leads/extract {messages}
  P->>P: tool-schema extraction, validate quotes against chat, retry bad JSON
  P->>P: rule-based score + LLM reasoning + 10-second summary
  P-->>WK: lead fields, score, reasons, usage
  WK->>D: upsert lead, save LLM calls
  WK->>Q: enqueue webhook lead.created, CRM sync
```

- Missing facts stay `null`; every extracted field keeps the visitor's own words as a source quote, and a field whose quote isn't in the chat is dropped (anti-hallucination).
- The score is rule-based (same input, same score). The LLM only explains it.

### 3.3 Knowledge base ingestion

Upload (PDF, HTML, text) → stored in object storage → `ingest_document` job → parse → chunk (heading-aware, chosen by evals) → embeddings via `services/ai` → chunks + vectors + full-text column in Postgres. Status on the document row: `pending → processing → ready | failed`.

### 3.4 Sales agent (dashboard)

A team member asks "draft follow-ups for last week's hot leads". `services/ai` runs a tool-use loop with a step limit (search leads, get conversation, draft follow-up). Any outward action (sending an email) creates an **approval** row; nothing leaves until a human approves it in the dashboard.

## 4. Module map (apps/api, modular monolith)

| Module | Responsibility | Roadmap |
|---|---|---|
| `db/` | Pool, transactions, migration runner | 2.3 |
| `chat/` | Conversations, messages, LLM call records, streaming proxy | 2.4, 3.4 |
| `reports/` | SQL reports and analytics | 2.9, 8.3, 8.5 |
| `jobs/` | Queue (Postgres first, Redis later), worker loop, retries | 4.11, 5.5 |
| `leads/` | Lead records, status, feedback | 4.1, 8.1, 8.6 |
| `knowledge/` | Documents, chunks, hybrid search, rerank | 5.x |
| `websites/` | Websites, site keys, CORS origins, widget endpoints | 6.2 to 6.4 |
| `security/` | Rate limits, moderation hooks, PII redaction for logs | 6.5, 6.9 |
| `auth/` | Users, sessions, roles, organizations | 7.1 to 7.3 |
| `tenancy/` | Row-level security context per request, limits, budgets, flags | 7.3, 7.6, 7.7 |
| `admin/` | Super-admin endpoints | 7.8 |
| `webhooks/` | Endpoints, signed deliveries, retries | 9.7 |
| `integrations/` | HubSpot OAuth and lead sync | 9.8 |
| `observability/` | Tracing setup, request ids | 8.4, 11.5 |

`services/ai` modules: `llm` (provider protocol, Claude/OpenAI/Ollama, retries, fallback), `history` + `summary`, `prompts` (versioned), `leads` (extraction, validation, scoring, summary), `knowledge` (chunking, embeddings, rerank, citations), `guardrails` (moderation, injection, output checks), `agent` (tool loop), `evals` (golden sets, runners, judge).

## 5. Multi-tenancy and security

- **Tenant model:** organization → websites → conversations → messages, LLM calls, leads. Users belong to organizations through memberships with a role (owner, admin, member).
- **Isolation in depth:** every tenant table has `org_id`. PostgreSQL row-level security policies compare it with `current_setting('app.org_id')`, which the API sets inside each request's transaction (`set local`). The app connects as a role without `BYPASSRLS`; migrations run as the owner role. Tests prove org A can't read org B.
- **Public surface:** the widget uses a public **site key** (not a secret). The API checks the request's `Origin` against the website's allowed origins, rate-limits per site key and per IP in Redis, and enforces per-org monthly AI budgets before any LLM call.
- **Dashboard auth:** email + password (argon2id hashes), server-side sessions in an httpOnly, Secure, SameSite=Lax cookie; CSRF token on state-changing requests. Roles checked per route.
- **Secrets:** only `services/ai` holds LLM and embedding keys; HubSpot tokens are encrypted at rest (AES-256-GCM, key from the secrets manager); webhook secrets sign payloads with HMAC-SHA256.
- **LLM-specific (OWASP LLM Top 10):** hardened system prompt; injection test set in CI; documents are treated as data (indirect injection checks); input and output moderation; output checks (no invented prices, on topic); PII redacted before logs; tool calls validated and step-limited; human approval for outward actions.
- **Privacy:** retention period per org, a delete path for a visitor's data, audit log of admin actions (India DPDP Act and GDPR basics).

## 6. Scaling

| Part | How it scales | First limit |
|---|---|---|
| `apps/api` | Stateless HTTP; run N containers behind the load balancer | Postgres connections → pool size per container + PgBouncer later |
| Worker | Separate process type; scale by queue depth | LLM rate limits per provider |
| `services/ai` | Stateless; scale on CPU and concurrent streams | Provider rate limits → retries, fallback, per-tenant budgets |
| PostgreSQL | Managed instance, read replica for analytics | Vector search size → HNSW index; partition `llm_calls` and `messages` by month when large |
| Redis | Managed, single primary | Memory for cache → TTLs |

Cost controls: model routing by task (cheap model for easy tasks, decided by evals), history budget and rolling summary, prompt caching for long system prompts and documents, semantic cache for repeated FAQs, Batch API for nightly re-scoring.

## 7. Observability

- **Every LLM call** is a row in `llm_calls`: task, provider, model, prompt version, input/output/cached tokens, cost, latency, trace id.
- **Tracing:** OpenTelemetry spans across web → api → ai → provider, and for retrieval and agent tool steps; exported to any OTLP backend (Langfuse, Grafana Tempo, Honeycomb).
- **Logs:** structured JSON, request id on every line, PII redacted.
- **Metrics and alerts:** error rate, p50/p95 latency and time to first token, queue depth, daily spend per org vs budget, provider fallback count.
- **Quality:** evals in CI on every prompt change; sales feedback (good/bad lead) becomes new eval cases; A/B tests between prompt versions.

## 8. Deployment

```mermaid
flowchart TB
  GH[GitHub] -- push --> CI[GitHub Actions<br/>lint, tests, evals, build images]
  CI -- merge to main --> REG[Container registry]
  REG --> ECS[AWS ECS Fargate<br/>api, worker, ai, mcp]
  TF[Terraform] -.creates.-> ECS
  TF -.-> RDS[(RDS PostgreSQL + pgvector)]
  TF -.-> EC[(ElastiCache Redis)]
  TF -.-> S3B[(S3 documents)]
  TF -.-> SM[Secrets Manager]
  CF[CloudFront] --> S3W[(S3: dashboard + widget.js)]
  ALB[Application Load Balancer + ACM TLS] --> ECS
  ECS --> RDS
  ECS --> EC
  ECS --> S3B
  SM --> ECS
  ECS --> CW[CloudWatch logs + alarms]
```

- **Local:** Docker Compose runs Postgres (and Redis from Phase 5); the three apps run with hot reload.
- **First deploy (4.15):** one small VM with `deploy/docker-compose.yml` (Caddy for HTTPS, api, worker, ai, Postgres). Cheap and enough for a demo link.
- **Production (11.x):** the AWS layout above, built by Terraform; CI/CD runs tests and evals, builds images, applies migrations as a one-off task, then rolls the services. Daily backups with a tested restore.

## 9. Key decisions

| # | Decision | Why | Downside |
|---|---|---|---|
| D4 | The database is the source of truth for chat history | Visitors can't forge earlier turns | Request format changed in 2.4 |
| D5 | Only `apps/api` touches the database; `services/ai` is stateless | One owner of data; fast AI tests | AI returns usage and summaries for the API to save |
| G1–G3 | 4,000-token history budget, rolling summary with Haiku | Caps cost per turn | Old turns survive only through the summary |
| B1 | Streaming over SSE end to end | Simple, works through proxies, one direction is enough | No binary frames; reconnect logic is ours |
| B2 | OpenAI as second provider, Ollama as third (local) | Different vendor for real failover; Ollama for offline dev | Prompts must work on all three |
| B3 | Job queue behind one interface: Postgres (`SKIP LOCKED`) first, Redis (BullMQ-style lists) when `REDIS_URL` is set | No new service until Phase 5 | Two implementations to test |
| B4 | Embeddings: 1,024 dimensions, HNSW index, hybrid search with reciprocal rank fusion | Good recall with exact keyword matches too | Changing the model means re-embedding |
| B5 | Own email+password auth with server-side sessions | No external dependency, testable, cheap | We own password resets and security reviews |
| B6 | Row-level security on every tenant table | A missed `where org_id` can't leak data | Every query runs inside a transaction that sets the org |
| B7 | OpenTelemetry for tracing | Vendor neutral | More setup than a hosted SDK |
| B8 | AWS (ECS Fargate, RDS, ElastiCache, S3, Secrets Manager) + Terraform | Common in job posts; managed services | Higher fixed cost than one VM |

Decisions made while building are recorded in [docs/Build-Progress.md](../Build-Progress.md).

## 10. What's out of scope

Kubernetes, multi-region, voice agent, SOC 2-style compliance and more CRMs (Roadmap "Later").
