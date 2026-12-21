-- Migration 006 (Phase 7): organizations, users and sign-in, and the tenant id
-- (org_id) on every row of the business's data, kept apart by row-level security.
--
-- Two kinds of database access (docs/Phase-7-Design.md, A4):
-- - Dashboard requests run as the role lm_tenant with app.org_id set, so
--   PostgreSQL itself hides every other organization's rows (RLS).
-- - System code (widget by site key, worker, super-admin) runs as the owner
--   role, which RLS doesn't apply to; it scopes by website or job.

-- Organizations: one business (a customer of the product).
create table organizations (
    id uuid primary key default gen_random_uuid(),
    name text not null check (name <> ''),
    slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,48}$'),
    -- The business profile the bot uses (7.5): about, tone, questions, products.
    settings jsonb not null default '{}'::jsonb,
    -- Feature flags (7.7), like {"attachments": true, "knowledge": true}.
    features jsonb not null default '{}'::jsonb,
    -- Usage limits (7.6). Null = no limit.
    monthly_budget_usd numeric(10, 2) null check (monthly_budget_usd >= 0),
    monthly_conversation_limit integer null check (monthly_conversation_limit >= 0),
    active boolean not null default true,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

-- Rows made before Phase 7, and by paths that have no tenant (the internal
-- chat page, ADMIN_TOKEN scripts), belong to this organization.
insert into organizations (id, name, slug)
values ('00000000-0000-4000-8000-000000000001', 'Default', 'default');

create table users (
    id uuid primary key default gen_random_uuid(),
    email text not null check (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
    name text not null default '',
    -- scrypt, with its parameters and salt in the string (src/auth/password.ts).
    password_hash text not null,
    -- Runs the product: the super-admin panel (7.8). Not tied to an organization.
    is_super_admin boolean not null default false,
    created_at timestamptz not null default now(),
    last_login_at timestamptz null
);
create unique index users_email_idx on users (lower(email));

-- Who belongs to which organization, and their role (7.7).
create table memberships (
    org_id uuid not null references organizations (id) on delete cascade,
    user_id uuid not null references users (id) on delete cascade,
    role text not null check (role in ('owner', 'admin', 'member', 'viewer')),
    created_at timestamptz not null default now(),
    primary key (org_id, user_id)
);
create index memberships_user_id_idx on memberships (user_id);

-- Sign-in sessions. The cookie holds a random token; only its SHA-256 is stored,
-- so a database leak doesn't hand out live sessions.
create table sessions (
    id text primary key check (id ~ '^[0-9a-f]{64}$'),
    user_id uuid not null references users (id) on delete cascade,
    -- The organization the dashboard shows (a user can belong to several).
    org_id uuid null references organizations (id) on delete set null,
    expires_at timestamptz not null,
    created_at timestamptz not null default now(),
    last_seen_at timestamptz not null default now()
);
create index sessions_user_id_idx on sessions (user_id);
create index sessions_expires_at_idx on sessions (expires_at);

-- Invitations (7.8): an email gets a link with a one-time token (stored hashed)
-- to set a password and join an organization with a role.
create table invites (
    id uuid primary key default gen_random_uuid(),
    org_id uuid not null references organizations (id) on delete cascade,
    email text not null,
    role text not null check (role in ('owner', 'admin', 'member', 'viewer')),
    token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
    invited_by uuid null references users (id) on delete set null,
    expires_at timestamptz not null,
    accepted_at timestamptz null,
    created_at timestamptz not null default now()
);
create index invites_org_id_idx on invites (org_id);

-- The tenant id on every row (7.2). Existing rows go to the Default organization.
alter table websites add column org_id uuid not null
    default '00000000-0000-4000-8000-000000000001' references organizations (id) on delete cascade;
alter table conversations add column org_id uuid not null
    default '00000000-0000-4000-8000-000000000001' references organizations (id) on delete cascade;
alter table documents add column org_id uuid not null
    default '00000000-0000-4000-8000-000000000001' references organizations (id) on delete cascade;
alter table messages add column org_id uuid null references organizations (id) on delete cascade;
alter table leads add column org_id uuid null references organizations (id) on delete cascade;
alter table attachments add column org_id uuid null references organizations (id) on delete cascade;
alter table chunks add column org_id uuid null references organizations (id) on delete cascade;
-- Calls and events without a conversation (embedding a document, a rate limit
-- hit) may still have no organization.
alter table llm_calls add column org_id uuid null references organizations (id) on delete cascade;
alter table safety_events add column org_id uuid null references organizations (id) on delete cascade;

update conversations c set org_id = w.org_id from websites w where c.website_id = w.id;
update messages m set org_id = c.org_id from conversations c where m.conversation_id = c.id;
update leads l set org_id = c.org_id from conversations c where l.conversation_id = c.id;
update attachments a set org_id = c.org_id from conversations c where a.conversation_id = c.id;
update chunks k set org_id = d.org_id from documents d where k.document_id = d.id;
update llm_calls l set org_id = c.org_id from conversations c where l.conversation_id = c.id;
update safety_events s set org_id = coalesce(c.org_id, w.org_id)
    from safety_events s2
    left join conversations c on c.id = s2.conversation_id
    left join websites w on w.id = s2.website_id
    where s.id = s2.id;

alter table messages alter column org_id set not null;
alter table leads alter column org_id set not null;
alter table attachments alter column org_id set not null;
alter table chunks alter column org_id set not null;

-- The same file can be in two organizations' knowledge bases.
alter table documents drop constraint documents_content_hash_key;
create unique index documents_org_id_content_hash_idx on documents (org_id, content_hash);

create index websites_org_id_idx on websites (org_id);
create index conversations_org_id_updated_at_idx on conversations (org_id, updated_at desc);
create index messages_org_id_idx on messages (org_id);
create index leads_org_id_created_at_idx on leads (org_id, created_at desc);
create index attachments_org_id_idx on attachments (org_id);
create index chunks_org_id_idx on chunks (org_id);
create index llm_calls_org_id_created_at_idx on llm_calls (org_id, created_at);
create index safety_events_org_id_created_at_idx on safety_events (org_id, created_at desc);
create index documents_org_id_idx on documents (org_id);

-- New rows take their organization from their parent, so code that only knows
-- the conversation (or website, or document) can't put a row in the wrong one.
create function set_org_id_from_parent() returns trigger language plpgsql as $$
begin
    if tg_table_name = 'conversations' then
        if new.website_id is not null then
            new.org_id := (select org_id from websites where id = new.website_id);
        end if;
    elsif tg_table_name = 'chunks' then
        new.org_id := (select org_id from documents where id = new.document_id);
    elsif tg_table_name = 'safety_events' then
        if new.conversation_id is not null then
            new.org_id := (select org_id from conversations where id = new.conversation_id);
        elsif new.website_id is not null then
            new.org_id := (select org_id from websites where id = new.website_id);
        end if;
    elsif new.conversation_id is not null then
        new.org_id := (select org_id from conversations where id = new.conversation_id);
    end if;
    return new;
end
$$;

create trigger conversations_org_id before insert on conversations
    for each row execute function set_org_id_from_parent();
create trigger messages_org_id before insert on messages
    for each row execute function set_org_id_from_parent();
create trigger leads_org_id before insert on leads
    for each row execute function set_org_id_from_parent();
create trigger attachments_org_id before insert on attachments
    for each row execute function set_org_id_from_parent();
create trigger chunks_org_id before insert on chunks
    for each row execute function set_org_id_from_parent();
create trigger llm_calls_org_id before insert on llm_calls
    for each row execute function set_org_id_from_parent();
create trigger safety_events_org_id before insert on safety_events
    for each row execute function set_org_id_from_parent();

-- Tenant isolation (7.3). The role is shared by every database on the server,
-- so it is created once (parallel test databases may race to create it).
do $$
begin
    create role lm_tenant nologin;
exception when duplicate_object or unique_violation then
    null;
end
$$;
-- The app's own login role switches to lm_tenant with SET LOCAL ROLE.
do $$
begin
    execute format('grant lm_tenant to %I', current_user);
exception when others then
    null; -- already granted, or current_user is a superuser that needs no grant
end
$$;

grant usage on schema public to lm_tenant;
grant select, insert, update, delete on
    organizations, websites, conversations, messages, llm_calls, leads,
    documents, chunks, safety_events, attachments, memberships, users, invites
    to lm_tenant;
grant usage, select on all sequences in schema public to lm_tenant;
-- A tenant may rename its organization and edit its business profile, but its
-- limits, features and active flag are the super-admin's (owner role) to set.
revoke update on organizations from lm_tenant;
grant update (name, settings, updated_at) on organizations to lm_tenant;
-- Tenants never create or delete organizations or users directly.
revoke insert, delete on organizations from lm_tenant;
revoke insert, update, delete on users from lm_tenant;
-- Tables made by later migrations are open to lm_tenant too (each still needs
-- its own policy before tenants see any row).
alter default privileges in schema public grant select, insert, update, delete on tables to lm_tenant;
alter default privileges in schema public grant usage, select on sequences to lm_tenant;

-- The organization of the current dashboard request, or null outside one.
create function current_org_id() returns uuid language sql stable as $$
    select nullif(current_setting('app.org_id', true), '')::uuid
$$;

alter table organizations enable row level security;
create policy tenant_isolation on organizations using (id = current_org_id());

alter table memberships enable row level security;
create policy tenant_isolation on memberships using (org_id = current_org_id());

-- A tenant sees only the users of its own organization (for the team page).
alter table users enable row level security;
create policy tenant_isolation on users
    using (id in (select user_id from memberships where org_id = current_org_id()));

alter table invites enable row level security;
create policy tenant_isolation on invites using (org_id = current_org_id());

alter table websites enable row level security;
create policy tenant_isolation on websites using (org_id = current_org_id());
alter table conversations enable row level security;
create policy tenant_isolation on conversations using (org_id = current_org_id());
alter table messages enable row level security;
create policy tenant_isolation on messages using (org_id = current_org_id());
alter table llm_calls enable row level security;
create policy tenant_isolation on llm_calls using (org_id = current_org_id());
alter table leads enable row level security;
create policy tenant_isolation on leads using (org_id = current_org_id());
alter table documents enable row level security;
create policy tenant_isolation on documents using (org_id = current_org_id());
alter table chunks enable row level security;
create policy tenant_isolation on chunks using (org_id = current_org_id());
alter table safety_events enable row level security;
create policy tenant_isolation on safety_events using (org_id = current_org_id());
alter table attachments enable row level security;
create policy tenant_isolation on attachments using (org_id = current_org_id());
