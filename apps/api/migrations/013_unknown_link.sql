-- 11.7: replies can now be flagged for a link to an unknown site (OWASP LLM05).
alter table safety_events drop constraint safety_events_kind_check;
alter table safety_events add constraint safety_events_kind_check check (kind in (
    'input_flagged', 'output_flagged', 'injection', 'indirect_injection',
    'invented_price', 'off_topic', 'rate_limited', 'unknown_link'
));
