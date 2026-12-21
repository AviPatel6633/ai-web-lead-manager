-- Migration 007 (Phase 8): feedback on leads, A/B tests of prompt versions,
-- and trace ids that link an LLM call to its trace.

-- 8.6: the team's verdict on a lead, and fixes to wrong fields. Both feed new
-- eval cases (npm run export-feedback).
alter table leads
    add column feedback text null check (feedback in ('good', 'bad')),
    -- Field -> corrected value, e.g. {"budget": "3 lakh", "email": null}.
    add column corrections jsonb not null default '{}'::jsonb,
    add column feedback_note text not null default '',
    add column feedback_by uuid null references users (id) on delete set null,
    add column feedback_at timestamptz null,
    -- Notes the team keeps on a lead (8.1).
    add column notes text not null default '';
create index leads_feedback_idx on leads (org_id, feedback) where feedback is not null;

-- 8.7: an experiment compares two chat prompt versions within one organization.
create table experiments (
    id uuid primary key default gen_random_uuid(),
    org_id uuid not null references organizations (id) on delete cascade,
    name text not null check (name <> ''),
    -- Prompt versions known to services/ai, like chat@v3 and chat@v3-contact-first.
    variant_a text not null,
    variant_b text not null,
    -- Share of new conversations that get B, 0 to 1.
    split numeric(3, 2) not null default 0.5 check (split > 0 and split < 1),
    status text not null default 'running' check (status in ('running', 'stopped')),
    started_at timestamptz not null default now(),
    stopped_at timestamptz null,
    created_at timestamptz not null default now()
);
-- One running experiment per organization keeps the reading simple.
create unique index experiments_one_running_idx on experiments (org_id) where status = 'running';

alter table conversations
    add column experiment_id uuid null references experiments (id) on delete set null,
    add column variant text null check (variant in ('A', 'B'));
create index conversations_experiment_idx on conversations (experiment_id, variant) where experiment_id is not null;

alter table experiments enable row level security;
create policy tenant_isolation on experiments using (org_id = current_org_id());
alter table experiments alter column org_id set default current_org_id();

-- 8.4: the OpenTelemetry trace a call belongs to (32 hex characters), so the
-- dashboard can link to it in Jaeger, Grafana Tempo or Langfuse.
alter table llm_calls add column trace_id text null check (trace_id ~ '^[0-9a-f]{32}$');
create index llm_calls_trace_id_idx on llm_calls (trace_id) where trace_id is not null;
