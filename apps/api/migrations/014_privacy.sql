-- 11.8 Data retention and the delete path.

-- A record that personal data was erased: when, why, by whom and how much. It
-- holds no personal data itself: an erased email is kept only as a SHA-256 hash,
-- so a later request for the same person can be matched without storing them.
create table erasures (
    id uuid primary key default gen_random_uuid(),
    org_id uuid not null references organizations (id) on delete cascade,
    reason text not null check (reason in ('request', 'conversation', 'retention')),
    email_sha256 text null check (email_sha256 ~ '^[0-9a-f]{64}$'),
    conversations integer not null default 0,
    leads integer not null default 0,
    files integer not null default 0,
    erased_by uuid null references users (id) on delete set null,
    created_at timestamptz not null default now()
);
create index erasures_org_id_created_at_idx on erasures (org_id, created_at desc);
alter table erasures enable row level security;
create policy tenant_isolation on erasures using (org_id = current_org_id());

-- Once-a-day maintenance (the retention sweep) remembers its last day here.
create table maintenance_runs (
    task text not null,
    day date not null,
    detail jsonb not null default '{}',
    ran_at timestamptz not null default now(),
    primary key (task, day)
);
revoke all on maintenance_runs from lm_tenant;

-- Expired chats are found by their last activity.
create index if not exists conversations_org_updated_idx on conversations (org_id, updated_at);
