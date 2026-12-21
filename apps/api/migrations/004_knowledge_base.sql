-- Migration 004 (Phase 5): the knowledge base. Needs the pgvector extension
-- (the pgvector/pgvector Docker image has it; on other servers install it first).

create extension if not exists vector;

create table documents (
    id uuid primary key default gen_random_uuid(),
    title text not null default '',
    filename text not null,
    source_type text not null check (source_type in ('pdf', 'html', 'markdown', 'text')),
    storage_path text not null,
    -- Same bytes uploaded twice = one document.
    content_hash text not null unique,
    status text not null default 'pending' check (status in ('pending', 'processing', 'ready', 'failed')),
    error text null,
    chunk_strategy text not null default 'heading' check (chunk_strategy in ('fixed', 'recursive', 'heading')),
    chunk_count integer not null default 0,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create index documents_created_at_idx on documents (created_at desc);

create table chunks (
    id bigint generated always as identity primary key,
    document_id uuid not null references documents (id) on delete cascade,
    ord integer not null,
    heading text null,
    content text not null,
    tokens integer not null check (tokens >= 0),
    embedding vector(1024) not null,
    -- The full-text half of hybrid search (5.7), kept in step with content.
    tsv tsvector generated always as (to_tsvector('simple', coalesce(heading, '') || ' ' || content)) stored,
    unique (document_id, ord)
);

-- Vector search (5.6): HNSW, cosine distance.
create index chunks_embedding_idx on chunks using hnsw (embedding vector_cosine_ops);
-- Keyword search (5.7).
create index chunks_tsv_idx on chunks using gin (tsv);

-- Answers cite chunks (5.9).
alter table messages add column citations jsonb null;

-- Embedding and rerank calls come from more providers.
alter table llm_calls drop constraint llm_calls_provider_check;
alter table llm_calls add constraint llm_calls_provider_check
    check (provider in ('anthropic', 'openai', 'ollama', 'voyage', 'fake'));
