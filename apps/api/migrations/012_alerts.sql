-- 11.5 Alerts: which alert went out for which day or hour, so each is sent once.
create table alerts_sent (
    kind text not null,
    key text not null,
    detail jsonb not null default '{}',
    sent_at timestamptz not null default now(),
    primary key (kind, key)
);
