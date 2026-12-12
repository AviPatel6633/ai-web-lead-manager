-- Migration 001: the chat tables (Roadmap step 2.2; design D1 to D3).
--
-- Step 2.2 started as I CODE: Avi wrote the three tables and passed the check.
-- On 5 Dec it switched to CLAUDE CODES, and Claude finished it after the review:
-- indexes, the summary_through reference, the cost scale, identity ids and the
-- task rule. The check is apps/api/tests/sql/001_check.sql.
--
-- What it must create (docs/Phase-2-Design.md, D1 and D2):
--   conversations  id (a random UUID, D2), created_at, updated_at,
--                  summary (empty for a new chat), summary_through
--   messages       id (an increasing number, D2), conversation_id -> conversations,
--                  role ('user' or 'assistant', nothing else), content, tokens, created_at
--   llm_calls      id, conversation_id -> conversations,
--                  message_id -> messages (empty for a summary call), task, model,
--                  input_tokens, output_tokens, cost_usd, latency_ms, created_at
--
-- What the check also expects:
--   - The database fills in every id, created_at and updated_at that an INSERT leaves out.
--   - A message can't be saved without its conversation, role, content or tokens.
--   - An LLM call can't be saved without its conversation, task, model, token counts,
--     cost or latency. Only message_id may be empty.
--   - A conversation_id or message_id that doesn't exist is refused.
--
-- Yours to decide (the check doesn't test these; the review does):
--   - the column types: which type for money, which for token counts, which for times, and why
--   - what happens to a conversation's messages and LLM calls when the conversation is deleted
--   - which columns get an index, beyond the primary keys
--   - whether summary_through points at a real message, and what that would need
--   - any other rule the data needs (for example, no negative token counts)
--   - no tenant columns yet (D3)
--
-- Rules for migration files:
--   - No BEGIN or COMMIT. The check (and the migration tool from 2.3) runs the whole
--     file inside one transaction, so one mistake undoes all of it.
--   - Once a migration is merged into main, never edit it again: a change is a new file (002_...).
--
-- Run the check from the repo root, with `docker compose up -d` running:
--   docker compose exec postgres psql -U leadmanager -d leadmanager -f /checks/001_check.sql
-- It runs this file, checks the result, then rolls everything back, so the database
-- is unchanged and you can run it again after every edit.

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
