-- Migration 001: the chat tables (Roadmap step 2.2; design D1 to D3).
--
--   conversations  one row per chat; random UUID id (D2); rolling summary (2.6)
--   messages       every visitor message and reply, with its token count (G4)
--   llm_calls      every LLM call with tokens, cost and latency, tagged by task
--
-- Rules for migration files:
--   - No BEGIN or COMMIT: the runner (src/db/migrations.ts) wraps each file in
--     one transaction, so a mistake undoes all of it.
--   - Once merged into main, never edit a migration: a change is a new file.
--
-- Check it against a database (rolls back, changes nothing):
--   docker compose exec postgres psql -U leadmanager -d leadmanager -f /checks/001_check.sql

-- One row per chat. A new chat has an empty summary and no summary_through.
create table conversations (
    id uuid primary key default gen_random_uuid(),
    created_at timestamptz not null default now(),
    -- The default covers only INSERT. The API sets updated_at = now() in every
    -- UPDATE of a conversation (step 2.4); there is no trigger.
    updated_at timestamptz not null default now(),
    summary text not null default '',
    -- The id of the last message the summary covers; empty until the first
    -- summary (2.6). Its reference to messages is added at the end of this file,
    -- once messages exists.
    summary_through bigint null
);

create table messages (
    id bigint generated always as identity primary key,
    conversation_id uuid not null references conversations (id) on delete cascade,
    role text not null check (role in ('user', 'assistant')),
    content text not null,
    tokens integer not null check (tokens >= 0),
    created_at timestamptz not null default now()
);

-- "The messages of conversation X, in order": filters by the first column and
-- sorts by the second, so one index serves both. The cascade delete uses it too.
create index messages_conversation_id_id_idx on messages (conversation_id, id);

create table llm_calls (
    id bigint generated always as identity primary key,
    conversation_id uuid not null references conversations (id) on delete cascade,
    -- The reply this call produced; empty for a summary call.
    message_id bigint null references messages (id) on delete set null,
    -- 'extraction' arrives in Phase 4 with its own migration.
    task text not null check (task in ('chat', 'summary')),
    model text not null check (model <> ''),
    input_tokens integer not null check (input_tokens >= 0),
    output_tokens integer not null check (output_tokens >= 0),
    -- Exact decimals. 10 places keep one token on a $0.10-per-million model
    -- ($0.0000001); 4 digits before the point allow up to $9999 for one call.
    cost_usd numeric(14, 10) not null check (cost_usd >= 0),
    latency_ms integer not null check (latency_ms >= 0),
    created_at timestamptz not null default now()
);

-- Cost per conversation (2.9, Phase 8) and the cascade delete.
create index llm_calls_conversation_id_idx on llm_calls (conversation_id);
-- Lets "on delete set null" find a deleted message's calls without reading the table.
create index llm_calls_message_id_idx on llm_calls (message_id);

-- summary_through must name a real message. If that message is deleted, the
-- conversation stays and its summary no longer says where it ends.
alter table conversations
    add constraint conversations_summary_through_fkey
    foreign key (summary_through) references messages (id) on delete set null;
-- Same reason as llm_calls_message_id_idx: deleting a message looks up this column.
create index conversations_summary_through_idx on conversations (summary_through);
