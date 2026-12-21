-- 10.3 Latency budget: how long the visitor waited for each reply, measured in
-- apps/api from the moment the message arrived: until the first piece of the
-- reply was sent (streamed chats) and until the whole reply was ready.
alter table messages add column first_token_ms integer null check (first_token_ms >= 0);
alter table messages add column response_ms integer null check (response_ms >= 0);
-- 10.2: the reply came from the FAQ answer cache (no LLM call).
alter table messages add column from_cache boolean not null default false;
create index messages_assistant_created_at_idx on messages (created_at) where role = 'assistant';
