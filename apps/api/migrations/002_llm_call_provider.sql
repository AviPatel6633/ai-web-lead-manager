-- Migration 002 (Phase 3, steps 3.6-3.9): which provider answered each call,
-- how long the first streamed token took, and the task names later phases use.

alter table llm_calls
    add column provider text not null default 'anthropic'
        check (provider in ('anthropic', 'openai', 'ollama')),
    add column time_to_first_token_ms integer null check (time_to_first_token_ms >= 0);

alter table llm_calls drop constraint llm_calls_task_check;
alter table llm_calls add constraint llm_calls_task_check check (task in (
    'chat', 'summary', 'extraction', 'lead_summary', 'judge',
    'embedding', 'rerank', 'moderation', 'agent'
));
