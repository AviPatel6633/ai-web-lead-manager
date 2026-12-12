-- Migration 002: client businesses, leads and alerts (sellable v1).
--
-- clients   one row per business that has the chat on its website. site_key is
--           public (it sits in the script tag); everything else is private.
-- leads     one per conversation, filled in by the extraction call after replies.
-- alerts    every email or Google Sheet alert we tried to send for a lead.
--
-- Existing conversations keep client_id empty: they came from the dev chat page.

create table clients (
    id uuid primary key default gen_random_uuid(),
    -- Public id in the widget's script tag: lowercase letters, digits and dashes.
    site_key text not null unique check (site_key ~ '^[a-z0-9][a-z0-9-]{2,62}$'),
    name text not null check (name <> ''),
    -- Demo clients are labelled as demos everywhere.
    is_demo boolean not null default false,
    -- An inactive client's widget shows "chat is offline" and calls no LLM.
    active boolean not null default true,
    -- Chat settings the owner edits in the admin page (assistant name, tone,
    -- questions, FAQ, colours, privacy note...). Checked by the API.
    settings jsonb not null default '{}'::jsonb,
    -- Websites allowed to embed the widget, like https://example.com. Empty = any.
    allowed_origins text[] not null default '{}',
    -- Where new-lead emails go. Empty = no email.
    alert_emails text[] not null default '{}',
    -- A Google Apps Script web app URL that appends a row per lead. Empty = none.
    sheet_webhook_url text null,
    -- Monthly AI spend cap in USD; the chat pauses for the rest of the month after it.
    monthly_budget_usd numeric(10, 2) not null default 20 check (monthly_budget_usd >= 0),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

alter table conversations
    add column client_id uuid null references clients (id) on delete cascade,
    -- The page the chat started on, so the business knows where the lead came from.
    add column page_url text null;

-- "This client's chats, newest first" (admin page).
create index conversations_client_id_updated_at_idx on conversations (client_id, updated_at desc);

-- The extraction call is the third task that writes llm_calls rows.
alter table llm_calls drop constraint llm_calls_task_check;
alter table llm_calls add constraint llm_calls_task_check check (task in ('chat', 'summary', 'extraction'));

-- Monthly spend per client is summed from llm_calls by time.
create index llm_calls_created_at_idx on llm_calls (created_at);

create table leads (
    id bigint generated always as identity primary key,
    conversation_id uuid not null unique references conversations (id) on delete cascade,
    client_id uuid null references clients (id) on delete cascade,
    name text null,
    email text null,
    phone text null,
    company text null,
    need text null,
    budget text null,
    timeline text null,
    location text null,
    intent text not null default 'cold' check (intent in ('hot', 'warm', 'cold')),
    summary text not null default '',
    score integer not null default 0 check (score between 0 and 100),
    -- Set by the business in the admin page.
    status text not null default 'new' check (status in ('new', 'contacted', 'won', 'lost')),
    -- The last message the extraction saw, so it doesn't run twice for one message.
    extracted_through bigint null references messages (id) on delete set null,
    -- When the new-lead alert went out (once per lead, when contact details arrive).
    alerted_at timestamptz null,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create index leads_client_id_created_at_idx on leads (client_id, created_at desc);
create index leads_extracted_through_idx on leads (extracted_through);

create table alerts (
    id bigint generated always as identity primary key,
    lead_id bigint not null references leads (id) on delete cascade,
    channel text not null check (channel in ('email', 'sheet')),
    status text not null check (status in ('sent', 'failed', 'skipped')),
    detail text not null default '',
    created_at timestamptz not null default now()
);

create index alerts_lead_id_idx on alerts (lead_id);
