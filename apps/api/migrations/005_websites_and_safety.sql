-- Migration 005 (Phase 6): websites with a public site key, the widget's
-- conversations, safety events and visitor attachments.

create table websites (
    id uuid primary key default gen_random_uuid(),
    name text not null check (name <> ''),
    -- Public: it sits in the script tag. Random, so sites can't be guessed.
    site_key text not null unique check (site_key ~ '^[a-z0-9][a-z0-9_-]{7,63}$'),
    -- Origins allowed to embed the widget, like https://example.com. Empty = any (6.4).
    allowed_origins text[] not null default '{}',
    -- Widget look and bot behaviour (assistant name, greeting, colours, tone...).
    settings jsonb not null default '{}'::jsonb,
    active boolean not null default true,
    is_demo boolean not null default false,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

alter table conversations
    add column website_id uuid null references websites (id) on delete cascade,
    -- The page the chat started on, so sales knows where the lead came from.
    add column page_url text null;
create index conversations_website_id_updated_at_idx on conversations (website_id, updated_at desc);

-- Guardrail hits (6.6-6.10): flagged input, flagged output, injection attempts,
-- invented prices, off-topic replies.
create table safety_events (
    id bigint generated always as identity primary key,
    conversation_id uuid null references conversations (id) on delete cascade,
    website_id uuid null references websites (id) on delete cascade,
    kind text not null check (kind in (
        'input_flagged', 'output_flagged', 'injection', 'indirect_injection',
        'invented_price', 'off_topic', 'rate_limited'
    )),
    detail jsonb not null default '{}'::jsonb,
    created_at timestamptz not null default now()
);
create index safety_events_conversation_id_idx on safety_events (conversation_id);
create index safety_events_created_at_idx on safety_events (created_at desc);

-- Files a visitor attached (6.11): an image or PDF of their requirements.
create table attachments (
    id uuid primary key default gen_random_uuid(),
    conversation_id uuid not null references conversations (id) on delete cascade,
    filename text not null,
    media_type text not null,
    storage_path text not null,
    -- What the AI read from it; saved as a visitor message too, so extraction sees it.
    extracted_text text not null default '',
    created_at timestamptz not null default now()
);
create index attachments_conversation_id_idx on attachments (conversation_id);

alter table llm_calls drop constraint llm_calls_task_check;
alter table llm_calls add constraint llm_calls_task_check check (task in (
    'chat', 'summary', 'extraction', 'lead_summary', 'judge',
    'embedding', 'rerank', 'moderation', 'agent', 'attachment'
));
