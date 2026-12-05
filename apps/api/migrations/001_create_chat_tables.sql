-- Migration 001: the chat tables (Roadmap step 2.2, I CODE; design D1 to D3).
--
-- You write this file. Claude wrote only this header and the check
-- (apps/api/tests/sql/001_check.sql). Ask for hints; you won't get the answer.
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

create table conversations (
    id uuid primary key default gen_random_uuid(),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    summary text not null default '',
    summary_through bigint null
);

create table messages (
    id bigserial primary key,
    conversation_id uuid not null references conversations(id) on delete cascade,
    role text not null check (role in ('user','assistant')),
    content text not null,
    tokens integer not null check (tokens >= 0),
    created_at timestamptz not null default now()
);

create table llm_calls (
    id  bigserial primary key,
    conversation_id uuid not null references conversations(id) on delete cascade,
    message_id bigint null references messages(id) on delete set null,
    task text not null,
    model text not null,
    input_tokens integer not null check (input_tokens >= 0),
    output_tokens integer not null check (output_tokens >= 0),
    cost_usd numeric(10,6) not null check (cost_usd >=
    0),
    latency_ms integer not null check (latency_ms >= 0),
    created_at timestamptz not null default now()
);