-- Migration 003 (Phase 4): leads, the job queue, and when a conversation ends.
-- Tenant columns (org_id) arrive in Phase 7 by migration (design D3).

-- A conversation ends when the visitor goes quiet (CONVERSATION_IDLE_MINUTES) or
-- the page ends it; then its lead is extracted (4.11). A new message reopens it.
alter table conversations
    add column status text not null default 'open' check (status in ('open', 'ended')),
    add column ended_at timestamptz null;
-- The idle sweeper: open chats, oldest activity first.
create index conversations_status_updated_at_idx on conversations (status, updated_at);

-- Which prompt version made each call (4.6). Calls that belong to no single
-- conversation (batch re-scoring, the sales agent later) have no conversation_id.
alter table llm_calls
    add column prompt_version text null,
    alter column conversation_id drop not null;

create table leads (
    id uuid primary key default gen_random_uuid(),
    conversation_id uuid not null unique references conversations (id) on delete cascade,
    name text null,
    company text null,
    email text null,
    phone text null,
    need text null,
    budget text null,
    timeline text null,
    intent text not null default 'none' check (intent in ('high', 'medium', 'low', 'none')),
    confidence numeric(3, 2) not null default 0 check (confidence between 0 and 1),
    score integer not null default 0 check (score between 0 and 100),
    score_reasons jsonb not null default '[]'::jsonb,
    summary text not null default '',
    reasoning text not null default '',
    -- Each filled field with the visitor's own words that show it (4.3).
    source_quotes jsonb not null default '{}'::jsonb,
    status text not null default 'new' check (status in ('new', 'contacted', 'won', 'lost')),
    prompt_version text not null default '',
    -- The last message the extraction saw, so a reopened chat is extracted again.
    extracted_through bigint null references messages (id) on delete set null,
    extracted_at timestamptz not null default now(),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create index leads_created_at_idx on leads (created_at desc);
create index leads_status_idx on leads (status);
create index leads_score_idx on leads (score desc);
create index leads_extracted_through_idx on leads (extracted_through);

-- Background jobs (4.11), taken with FOR UPDATE SKIP LOCKED so several workers
-- never run the same job.
create table jobs (
    id bigint generated always as identity primary key,
    kind text not null check (kind in (
        'extract_lead', 'ingest_document', 'deliver_webhook', 'sync_crm',
        'rescore_batch', 'collect_batch'
    )),
    payload jsonb not null default '{}'::jsonb,
    -- Same kind + dedupe_key = the same work: queued at most once at a time.
    dedupe_key text null,
    status text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed')),
    attempts integer not null default 0,
    max_attempts integer not null default 5 check (max_attempts >= 1),
    run_after timestamptz not null default now(),
    last_error text null,
    locked_at timestamptz null,
    created_at timestamptz not null default now(),
    finished_at timestamptz null
);

create index jobs_ready_idx on jobs (run_after, id) where status = 'queued';
create unique index jobs_dedupe_idx on jobs (kind, dedupe_key)
    where dedupe_key is not null and status in ('queued', 'running');
