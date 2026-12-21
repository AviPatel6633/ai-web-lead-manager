# AI Web Lead Manager: database design

- **Engine:** PostgreSQL 18 with the `pgvector` extension
- **Owner:** only `apps/api` (and its worker) connects; `services/ai` never does
- **Migrations:** numbered SQL files in `apps/api/migrations/`, run with `npm run migrate`, each in one transaction; never edited after merge
- **Status:** the target schema at the end of the Roadmap. The "Step" column says which migration adds each table.

## 1. Conventions

| Rule | Why |
|---|---|
| `uuid` ids (`gen_random_uuid()`) for anything that reaches a browser or another system; `bigint identity` for internal rows (messages, llm_calls, chunks, jobs) | Public ids can't be guessed; internal ids are small and ordered |
| `timestamptz` for every time, stored in UTC | No time-zone bugs |
| Money in `numeric(14,10)` USD | Exact; one token on a cheap model is $0.0000001 |
| `text` + `check (... in (...))` for small enums | Easy to extend with a migration |
| `org_id` on every tenant table (from Phase 7), with row-level security | Isolation that a forgotten `where` can't break |
| Foreign keys everywhere, with an explicit `on delete` | Data stays consistent; deleting an org removes everything it owns |
| An index for every foreign key used in joins or cascades | Deletes and joins stay fast |

## 2. Entity relationship diagram

```mermaid
erDiagram
  organizations ||--o{ memberships : has
  users ||--o{ memberships : has
  users ||--o{ sessions : signs_in
  organizations ||--o{ websites : owns
  organizations ||--o{ feature_flags : has
  websites ||--o{ conversations : receives
  conversations ||--o{ messages : contains
  conversations ||--o{ llm_calls : costs
  messages |o--o{ llm_calls : produced_by
  conversations ||--o| leads : becomes
  leads ||--o{ lead_feedback : rated_by
  organizations ||--o{ documents : uploads
  documents ||--o{ chunks : split_into
  organizations ||--o{ jobs : queues
  organizations ||--o{ webhook_endpoints : configures
  webhook_endpoints ||--o{ webhook_deliveries : sends
  organizations ||--o{ integrations : connects
  leads ||--o{ crm_syncs : synced_as
  organizations ||--o{ agent_runs : runs
  agent_runs ||--o{ approvals : needs
  organizations ||--o{ experiments : tests
  organizations ||--o{ semantic_cache : caches
  organizations ||--o{ audit_log : records
  conversations ||--o{ safety_events : flags
```

## 3. Tables

### 3.1 Chat (Phase 2, tenant columns added in Phase 6/7)

**conversations** (2.2) one row per chat

| Column | Type | Notes |
|---|---|---|
| id | uuid PK | random; the browser keeps it to resume a chat |
| org_id | uuid FK → organizations, not null | 7.2 |
| website_id | uuid FK → websites, null for the internal test page | 6.2 |
| visitor_id | text null | anonymous id from the widget's localStorage |
| status | text: `open`, `ended` | 4.11: ended chats are extracted |
| summary | text not null default '' | rolling summary (2.6) |
| summary_through | bigint FK → messages, null | last message the summary covers |
| prompt_version | text null | chat prompt version in use (4.6) |
| experiment_variant | text null | A/B arm (8.7) |
| created_at, updated_at, ended_at | timestamptz | |

Indexes: `(org_id, updated_at desc)` for the dashboard list; `(website_id)`; `(status, updated_at)` for the idle-chat sweeper.

**messages** (2.2)

| Column | Type | Notes |
|---|---|---|
| id | bigint identity PK | gives the order |
| conversation_id | uuid FK → conversations on delete cascade | |
| org_id | uuid not null | 7.2, for RLS |
| role | text: `user`, `assistant` | |
| content | text | |
| tokens | int ≥ 0 | exact for replies, chars/4 for visitor text (G4) |
| citations | jsonb null | chunk ids and quotes used in the answer (5.9) |
| created_at | timestamptz | |

Index: `(conversation_id, id)`.

**llm_calls** (2.2) every LLM call, for cost and debugging

| Column | Type | Notes |
|---|---|---|
| id | bigint identity PK | |
| conversation_id | uuid FK → conversations on delete cascade, null for non-chat work (agent, batch) | |
| org_id | uuid not null | 7.2 |
| message_id | bigint FK → messages on delete set null | the reply it produced |
| task | text: `chat`, `summary`, `extraction`, `lead_summary`, `judge`, `embedding`, `rerank`, `moderation`, `agent` | |
| provider | text: `claude`, `openai`, `ollama` | 3.7 |
| model | text | |
| prompt_version | text null | 4.6 |
| input_tokens, output_tokens, cached_input_tokens | int ≥ 0 | 10.1 adds cached |
| cost_usd | numeric(14,10) | |
| latency_ms, time_to_first_token_ms | int | 10.3 |
| trace_id | text null | 8.4 |
| created_at | timestamptz | |

Indexes: `(conversation_id)`, `(message_id)`, `(org_id, created_at)` for spend per month.

### 3.2 Leads (Phase 4, 8)

**leads** (4.1) one per conversation

| Column | Type | Notes |
|---|---|---|
| id | uuid PK | |
| org_id | uuid not null | |
| conversation_id | uuid FK unique, on delete cascade | |
| name, company, email, phone | text null | null when not said; never invented |
| need, budget, timeline | text null | |
| intent | text: `high`, `medium`, `low`, `none` | |
| confidence | numeric(3,2) 0–1 | |
| score | int 0–100 | rule-based (4.4) |
| score_reasons | jsonb | which rules added points |
| reasoning | text | LLM explanation (4.5) |
| summary | text | 10-second sales summary |
| source_quotes | jsonb | field → the visitor's own words |
| status | text: `new`, `contacted`, `won`, `lost` | 8.1 |
| prompt_version | text | |
| extracted_at, created_at, updated_at | timestamptz | |

Indexes: `(org_id, created_at desc)`, `(org_id, status)`, `(org_id, score desc)`.

**lead_feedback** (8.6) id, org_id, lead_id FK cascade, user_id FK, verdict (`good`, `bad`), note, created_at. Unique `(lead_id, user_id)`.

### 3.3 Background work (Phase 4, 5)

**jobs** (4.11) Postgres queue, taken with `for update skip locked`

| Column | Type | Notes |
|---|---|---|
| id | bigint identity PK | |
| org_id | uuid null | |
| kind | text: `extract_lead`, `ingest_document`, `deliver_webhook`, `sync_crm`, `rescore_batch` | |
| payload | jsonb | |
| status | text: `queued`, `running`, `done`, `failed` | |
| attempts, max_attempts | int | |
| run_after | timestamptz | backoff |
| last_error | text null | |
| locked_at, created_at, finished_at | timestamptz | |

Index: partial `(run_after) where status = 'queued'`; unique `(kind, payload->>'key') where status in ('queued','running')` to avoid duplicate jobs.

### 3.4 Knowledge base (Phase 5)

**documents** (5.2) id uuid, org_id, website_id null, title, source_type (`pdf`, `html`, `text`, `url`), storage_path, content_hash (dedupe), status (`pending`, `processing`, `ready`, `failed`), error, chunk_strategy, created_at, updated_at. Index `(org_id, created_at desc)`, unique `(org_id, content_hash)`.

**chunks** (5.4)

| Column | Type | Notes |
|---|---|---|
| id | bigint identity PK | |
| document_id | uuid FK cascade | |
| org_id | uuid not null | retrieval never crosses tenants (7.4) |
| ord | int | position in the document |
| heading | text null | |
| content | text | |
| tokens | int | |
| embedding | vector(1024) | |
| tsv | tsvector generated from content | full-text half of hybrid search |

Indexes: HNSW on `embedding vector_cosine_ops`; GIN on `tsv`; `(document_id, ord)`.

**semantic_cache** (10.2) id, org_id, website_id, question, embedding vector(1024), answer, hits, created_at, expires_at. HNSW index; entries expire.

### 3.5 Tenancy and auth (Phase 6, 7)

**organizations** (7.2) id uuid, name, plan, monthly_budget_usd numeric, monthly_message_limit int, settings jsonb (tone, questions to ask, products: 7.5), retention_days int, created_at.

**websites** (6.2) id uuid, org_id FK cascade, name, site_key text unique (public, random), allowed_origins text[], settings jsonb (overrides), active bool, created_at.

**users** (7.2) id uuid, email citext unique, password_hash, name, is_super_admin bool, created_at.

**memberships** (7.2) org_id + user_id (PK), role (`owner`, `admin`, `member`), created_at.

**sessions** (7.1) id text PK (random 256-bit, only its SHA-256 stored), user_id FK cascade, active_org_id, csrf_token, expires_at, created_at.

**feature_flags** (7.7) org_id + flag (PK), enabled bool.

### 3.6 Integrations and agent (Phase 9)

**webhook_endpoints** id uuid, org_id, url, secret (for HMAC), events text[], active, created_at.
**webhook_deliveries** id bigint, endpoint_id FK cascade, org_id, event, payload jsonb, status (`pending`, `delivered`, `failed`), attempts, next_attempt_at, response_code, created_at.
**integrations** id uuid, org_id, provider (`hubspot`), access_token_enc, refresh_token_enc, expires_at, external_account_id, created_at. Unique `(org_id, provider)`.
**crm_syncs** lead_id + provider (PK), external_id, synced_at, last_error.
**agent_runs** id uuid, org_id, user_id, goal, status (`running`, `waiting_approval`, `done`, `failed`), steps jsonb, created_at, finished_at.
**approvals** id uuid, agent_run_id FK cascade, org_id, action (`send_email`), payload jsonb, status (`pending`, `approved`, `rejected`), decided_by, decided_at.

### 3.7 Quality, safety and compliance (Phases 6, 8, 11)

**experiments** (8.7) id uuid, org_id null (global), name, variants jsonb (prompt versions + weights), status, started_at, ended_at.
**safety_events** (6.8–6.10) id bigint, org_id, conversation_id, kind (`input_flagged`, `output_flagged`, `injection`, `off_topic`, `invented_price`), detail jsonb, created_at.
**audit_log** (11.8) id bigint, org_id, user_id, action, target, detail jsonb, created_at.

## 4. Row-level security

```sql
alter table leads enable row level security;
alter table leads force row level security;
create policy tenant_isolation on leads
  using (org_id = current_setting('app.org_id', true)::uuid)
  with check (org_id = current_setting('app.org_id', true)::uuid);
```

The same policy is on every table with `org_id`. The API runs each request in a transaction that starts with `select set_config('app.org_id', $1, true)`. Public widget requests set it from the website's org; the worker sets it from the job's org. Super-admin tools use a separate role.

## 5. Typical queries

| Question | Query shape |
|---|---|
| Cost of one conversation | `sum(cost_usd) from llm_calls where conversation_id = $1` |
| Spend this month for an org (budget check) | `sum(cost_usd) from llm_calls where org_id = $1 and created_at >= date_trunc('month', now())` |
| Cost per qualified lead | spend ÷ count of leads with `score >= 60`, per website and model |
| Hybrid search | top 20 by `embedding <=> $q` and top 20 by `ts_rank(tsv, query)`, merged by reciprocal rank fusion, filtered by `org_id` |

## 6. Growth and maintenance

- `messages` and `llm_calls` grow fastest; partition by month when they pass ~50 M rows.
- Retention job deletes conversations older than the org's `retention_days` (cascade removes messages, calls, leads).
- Backups: daily snapshots plus point-in-time recovery on the managed database; a restore is tested (11.6).
