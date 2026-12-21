-- Migration 008 (Phase 9): the team's assistant (agent runs and the actions it
-- proposes), the email outbox, webhooks, and CRM connections.

-- 9.1: one request to the assistant ("draft follow-ups for last week's hot leads").
create table agent_runs (
    id uuid primary key default gen_random_uuid(),
    org_id uuid not null default current_org_id() references organizations (id) on delete cascade,
    user_id uuid null references users (id) on delete set null,
    request text not null check (request <> ''),
    status text not null default 'running' check (status in ('running', 'done', 'failed')),
    answer text not null default '',
    -- Each step: the model's text and tool calls, then the tool results (9.2).
    steps jsonb not null default '[]'::jsonb,
    error text null,
    -- Which loop ran it: the hand-written one (9.1) or the framework one (9.4).
    engine text not null default 'loop' check (engine in ('loop', 'graph')),
    created_at timestamptz not null default now(),
    finished_at timestamptz null
);
create index agent_runs_org_id_created_at_idx on agent_runs (org_id, created_at desc);

-- 9.3: anything that leaves the product waits here for a person's approval.
create table agent_actions (
    id uuid primary key default gen_random_uuid(),
    org_id uuid not null default current_org_id() references organizations (id) on delete cascade,
    run_id uuid null references agent_runs (id) on delete cascade,
    lead_id uuid null references leads (id) on delete set null,
    kind text not null check (kind in ('send_email')),
    -- For send_email: {"to": "...", "subject": "...", "body": "..."}.
    payload jsonb not null,
    status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'sent', 'failed')),
    decided_by uuid null references users (id) on delete set null,
    decided_at timestamptz null,
    error text null,
    created_at timestamptz not null default now()
);
create index agent_actions_org_status_idx on agent_actions (org_id, status, created_at desc);

-- Every email the product sends (or would send, with EMAIL_PROVIDER=log).
create table outbox (
    id uuid primary key default gen_random_uuid(),
    org_id uuid not null references organizations (id) on delete cascade,
    action_id uuid null references agent_actions (id) on delete set null,
    to_address text not null,
    subject text not null,
    body text not null,
    provider text not null,
    provider_message_id text null,
    created_at timestamptz not null default now()
);

-- 9.7: webhooks the organization's systems receive, signed with their secret.
create table webhooks (
    id uuid primary key default gen_random_uuid(),
    org_id uuid not null default current_org_id() references organizations (id) on delete cascade,
    url text not null check (url ~ '^https://'),
    -- Shown once when created; used to sign every delivery (HMAC-SHA256).
    secret text not null,
    events text[] not null default '{lead.created}',
    active boolean not null default true,
    created_at timestamptz not null default now()
);
create index webhooks_org_id_idx on webhooks (org_id);

create table webhook_deliveries (
    id uuid primary key default gen_random_uuid(),
    org_id uuid not null references organizations (id) on delete cascade,
    webhook_id uuid not null references webhooks (id) on delete cascade,
    event text not null,
    payload jsonb not null,
    status text not null default 'pending' check (status in ('pending', 'delivered', 'failed')),
    attempts integer not null default 0,
    response_status integer null,
    last_error text null,
    created_at timestamptz not null default now(),
    delivered_at timestamptz null
);
create index webhook_deliveries_webhook_idx on webhook_deliveries (webhook_id, created_at desc);

-- 9.8: an organization's connection to its CRM (HubSpot). Tokens are encrypted
-- with INTEGRATIONS_KEY (AES-256-GCM) before they are stored.
create table integrations (
    id uuid primary key default gen_random_uuid(),
    org_id uuid not null references organizations (id) on delete cascade,
    provider text not null check (provider in ('hubspot')),
    access_token_enc text not null,
    refresh_token_enc text not null,
    expires_at timestamptz not null,
    -- The HubSpot account (portal) id, shown in the dashboard.
    account_id text null,
    connected_by uuid null references users (id) on delete set null,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (org_id, provider)
);

-- One sync per lead and CRM, so the record can be updated later.
alter table leads add column crm_id text null;

-- The OAuth "state" for a connect in progress: proves the callback belongs to a
-- request this product started, for this organization and user.
create table oauth_states (
    state_hash text primary key check (state_hash ~ '^[0-9a-f]{64}$'),
    org_id uuid not null references organizations (id) on delete cascade,
    user_id uuid not null references users (id) on delete cascade,
    provider text not null,
    expires_at timestamptz not null
);

alter table agent_runs enable row level security;
create policy tenant_isolation on agent_runs using (org_id = current_org_id());
alter table agent_actions enable row level security;
create policy tenant_isolation on agent_actions using (org_id = current_org_id());
alter table outbox enable row level security;
create policy tenant_isolation on outbox using (org_id = current_org_id());
alter table webhooks enable row level security;
create policy tenant_isolation on webhooks using (org_id = current_org_id());
alter table webhook_deliveries enable row level security;
create policy tenant_isolation on webhook_deliveries using (org_id = current_org_id());
alter table integrations enable row level security;
create policy tenant_isolation on integrations using (org_id = current_org_id());
-- Tokens stay with the owner role: the dashboard sees that a connection exists,
-- never the tokens themselves.
revoke select on integrations from lm_tenant;
grant select (id, org_id, provider, expires_at, account_id, connected_by, created_at, updated_at) on integrations to lm_tenant;
revoke all on oauth_states from lm_tenant;
