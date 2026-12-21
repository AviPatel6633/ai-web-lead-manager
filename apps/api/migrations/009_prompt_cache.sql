-- 10.1 Prompt caching: input tokens written to and read from the provider's
-- prompt cache. input_tokens keeps counting only the uncached input, so the
-- three columns together are the whole prompt.
alter table llm_calls add column cache_write_tokens integer not null default 0 check (cache_write_tokens >= 0);
alter table llm_calls add column cache_read_tokens integer not null default 0 check (cache_read_tokens >= 0);
