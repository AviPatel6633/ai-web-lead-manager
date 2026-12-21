-- 10.2 FAQ answer cache: a chat that opens with a question asked before (same
-- words, or close in meaning) gets the earlier answer without an LLM call.
create table answer_cache (
    id uuid primary key default gen_random_uuid(),
    org_id uuid not null references organizations (id) on delete cascade,
    website_id uuid null references websites (id) on delete cascade,
    -- A/B variants (8.7) never share answers.
    prompt_version text null,
    question text not null,
    -- lower case, single spaces, no punctuation at the ends: the exact-match key
    question_norm text not null,
    embedding vector(1024) null,
    reply text not null,
    citations jsonb not null default '[]',
    hits integer not null default 0,
    created_at timestamptz not null default now(),
    last_hit_at timestamptz null,
    expires_at timestamptz not null
);
create index answer_cache_lookup_idx on answer_cache (org_id, question_norm);
create index answer_cache_embedding_idx on answer_cache using hnsw (embedding vector_cosine_ops);

alter table answer_cache enable row level security;
create policy tenant_isolation on answer_cache using (org_id = current_org_id());

-- An answer is only as good as what it was built from: when the business's
-- documents or profile change, its cached answers go.
create function clear_answer_cache() returns trigger language plpgsql as $$
begin
    if tg_table_name = 'organizations' then
        delete from answer_cache where org_id = new.id;
    else
        delete from answer_cache where org_id = coalesce(new.org_id, old.org_id);
    end if;
    return null;
end $$;

create trigger answer_cache_documents after insert or update or delete on documents
    for each row execute function clear_answer_cache();
create trigger answer_cache_organizations after update of settings on organizations
    for each row when (old.settings is distinct from new.settings) execute function clear_answer_cache();
create trigger answer_cache_websites after update of settings on websites
    for each row when (old.settings is distinct from new.settings) execute function clear_answer_cache();
