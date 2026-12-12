-- Step 2.9 practice data: six made-up chats, so the answers are known.
--
-- Load it into its own practice database, never into the real one: it starts
-- by dropping the three tables. From the repo root (cmd):
--   docker compose exec postgres createdb -U leadmanager practice
--   docker compose exec -T postgres psql -U leadmanager -d practice < practice\phase-2\2.9-sql-practice\seed.sql
-- In PowerShell, replace the `<` with a pipe:
--   Get-Content practice\phase-2\2.9-sql-practice\seed.sql | docker compose exec -T postgres psql -U leadmanager -d practice
-- It also works pasted into any online PostgreSQL playground (version 13 or newer).
--
-- The tables are copied from apps/api/migrations/001_create_chat_tables.sql
-- (comments removed), so this file works on its own. Costs use Haiku 5.5's
-- prices, $0.10 per million input tokens and $0.50 per million output tokens.

drop table if exists llm_calls, messages, conversations cascade;

create table conversations (
    id uuid primary key default gen_random_uuid(),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    summary text not null default '',
    summary_through bigint null
);

create table messages (
    id bigint generated always as identity primary key,
    conversation_id uuid not null references conversations (id) on delete cascade,
    role text not null check (role in ('user', 'assistant')),
    content text not null,
    tokens integer not null check (tokens >= 0),
    created_at timestamptz not null default now()
);

create index messages_conversation_id_id_idx on messages (conversation_id, id);

create table llm_calls (
    id bigint generated always as identity primary key,
    conversation_id uuid not null references conversations (id) on delete cascade,
    message_id bigint null references messages (id) on delete set null,
    task text not null check (task in ('chat', 'summary')),
    model text not null check (model <> ''),
    input_tokens integer not null check (input_tokens >= 0),
    output_tokens integer not null check (output_tokens >= 0),
    cost_usd numeric(14, 10) not null check (cost_usd >= 0),
    latency_ms integer not null check (latency_ms >= 0),
    created_at timestamptz not null default now()
);

create index llm_calls_conversation_id_idx on llm_calls (conversation_id);
create index llm_calls_message_id_idx on llm_calls (message_id);

alter table conversations
    add constraint conversations_summary_through_fkey
    foreign key (summary_through) references messages (id) on delete set null;
create index conversations_summary_through_idx on conversations (summary_through);


-- The chats. Times are UTC; one message every two minutes.

-- Hi, I sell handmade candles and need an online shop.
insert into conversations (id, created_at, updated_at) values ('11111111-1111-4111-8111-111111111111', '2026-12-06 09:00:00+00', '2026-12-06 09:14:00+00');
insert into messages (conversation_id, role, content, tokens, created_at) values
    ('11111111-1111-4111-8111-111111111111', 'user', 'Hi, I sell handmade candles and need an online shop.', 13, '2026-12-06 09:00:00+00'),
    ('11111111-1111-4111-8111-111111111111', 'assistant', 'Happy to help! What would you like the shop to do?', 40, '2026-12-06 09:02:00+00'),
    ('11111111-1111-4111-8111-111111111111', 'user', 'Show about 40 products and take card and UPI payments.', 14, '2026-12-06 09:04:00+00'),
    ('11111111-1111-4111-8111-111111111111', 'assistant', 'Got it. Do you have a budget range in mind?', 50, '2026-12-06 09:06:00+00'),
    ('11111111-1111-4111-8111-111111111111', 'user', 'Around 2 lakh.', 4, '2026-12-06 09:08:00+00'),
    ('11111111-1111-4111-8111-111111111111', 'assistant', 'Thanks. When would you like it to go live?', 60, '2026-12-06 09:10:00+00'),
    ('11111111-1111-4111-8111-111111111111', 'user', 'Before Diwali if possible. I am Asha, asha@example.com.', 14, '2026-12-06 09:12:00+00'),
    ('11111111-1111-4111-8111-111111111111', 'assistant', 'Thank you, Asha! A team member will email you this week.', 45, '2026-12-06 09:14:00+00');
insert into llm_calls (conversation_id, message_id, task, model, input_tokens, output_tokens, cost_usd, latency_ms, created_at) values
    ('11111111-1111-4111-8111-111111111111', (select id from messages where content = 'Happy to help! What would you like the shop to do?'), 'chat', 'claude-haiku-5-5', 300, 40, 0.0000500000, 820, '2026-12-06 09:02:00+00'),
    ('11111111-1111-4111-8111-111111111111', (select id from messages where content = 'Got it. Do you have a budget range in mind?'), 'chat', 'claude-haiku-5-5', 420, 50, 0.0000670000, 760, '2026-12-06 09:06:00+00'),
    ('11111111-1111-4111-8111-111111111111', (select id from messages where content = 'Thanks. When would you like it to go live?'), 'chat', 'claude-haiku-5-5', 560, 60, 0.0000860000, 900, '2026-12-06 09:10:00+00'),
    ('11111111-1111-4111-8111-111111111111', (select id from messages where content = 'Thank you, Asha! A team member will email you this week.'), 'chat', 'claude-haiku-5-5', 700, 45, 0.0000925000, 880, '2026-12-06 09:14:00+00');

-- We run two dental clinics and want online booking.
insert into conversations (id, created_at, updated_at) values ('22222222-2222-4222-8222-222222222222', '2026-12-06 11:30:00+00', '2026-12-06 11:52:00+00');
insert into messages (conversation_id, role, content, tokens, created_at) values
    ('22222222-2222-4222-8222-222222222222', 'user', 'We run two dental clinics and want online booking.', 13, '2026-12-06 11:30:00+00'),
    ('22222222-2222-4222-8222-222222222222', 'assistant', 'Nice! Should patients pick a clinic, a dentist, or both?', 50, '2026-12-06 11:32:00+00'),
    ('22222222-2222-4222-8222-222222222222', 'user', 'Both, and they should get SMS reminders.', 10, '2026-12-06 11:34:00+00'),
    ('22222222-2222-4222-8222-222222222222', 'assistant', 'Understood. How many bookings do you get per week?', 55, '2026-12-06 11:36:00+00'),
    ('22222222-2222-4222-8222-222222222222', 'user', 'About 300 across both clinics.', 8, '2026-12-06 11:38:00+00'),
    ('22222222-2222-4222-8222-222222222222', 'assistant', 'Thanks. What budget are you working with?', 60, '2026-12-06 11:40:00+00'),
    ('22222222-2222-4222-8222-222222222222', 'user', 'Up to 5 lakh, including a year of support.', 11, '2026-12-06 11:42:00+00'),
    ('22222222-2222-4222-8222-222222222222', 'assistant', 'Good to know. Any deadline we should plan around?', 40, '2026-12-06 11:44:00+00'),
    ('22222222-2222-4222-8222-222222222222', 'user', 'We open a third clinic in April, so March.', 11, '2026-12-06 11:46:00+00'),
    ('22222222-2222-4222-8222-222222222222', 'assistant', 'March works. Who should our team contact?', 70, '2026-12-06 11:48:00+00'),
    ('22222222-2222-4222-8222-222222222222', 'user', 'Dr. Rao, rao.clinics@example.com, 98765 43210.', 12, '2026-12-06 11:50:00+00'),
    ('22222222-2222-4222-8222-222222222222', 'assistant', 'Thank you, Dr. Rao. We will be in touch within two days.', 50, '2026-12-06 11:52:00+00');
insert into llm_calls (conversation_id, message_id, task, model, input_tokens, output_tokens, cost_usd, latency_ms, created_at) values
    ('22222222-2222-4222-8222-222222222222', (select id from messages where content = 'Nice! Should patients pick a clinic, a dentist, or both?'), 'chat', 'claude-haiku-5-5', 320, 50, 0.0000570000, 950, '2026-12-06 11:32:00+00'),
    ('22222222-2222-4222-8222-222222222222', (select id from messages where content = 'Understood. How many bookings do you get per week?'), 'chat', 'claude-haiku-5-5', 450, 55, 0.0000725000, 870, '2026-12-06 11:36:00+00'),
    ('22222222-2222-4222-8222-222222222222', (select id from messages where content = 'Thanks. What budget are you working with?'), 'chat', 'claude-haiku-5-5', 600, 60, 0.0000900000, 910, '2026-12-06 11:40:00+00'),
    ('22222222-2222-4222-8222-222222222222', (select id from messages where content = 'Good to know. Any deadline we should plan around?'), 'chat', 'claude-haiku-5-5', 760, 40, 0.0000960000, 840, '2026-12-06 11:44:00+00'),
    ('22222222-2222-4222-8222-222222222222', (select id from messages where content = 'March works. Who should our team contact?'), 'chat', 'claude-haiku-5-5', 900, 70, 0.0001250000, 1020, '2026-12-06 11:48:00+00'),
    ('22222222-2222-4222-8222-222222222222', (select id from messages where content = 'Thank you, Dr. Rao. We will be in touch within two days.'), 'chat', 'claude-haiku-5-5', 1050, 50, 0.0001300000, 990, '2026-12-06 11:52:00+00'),
    ('22222222-2222-4222-8222-222222222222', null, 'summary', 'claude-haiku-5-5', 800, 120, 0.0001400000, 1500, '2026-12-06 11:50:30+00');
update conversations set summary = 'Visitor: Dr. Rao, two dental clinics. Wants online booking by clinic and dentist, SMS reminders, ~300 bookings/week. Budget up to 5 lakh incl. a year of support.',
    summary_through = (select id from messages where content = 'Good to know. Any deadline we should plan around?')
    where id = '22222222-2222-4222-8222-222222222222';

-- Just looking around, thanks.
insert into conversations (id, created_at, updated_at) values ('33333333-3333-4333-8333-333333333333', '2026-12-06 15:10:00+00', '2026-12-06 15:12:00+00');
insert into messages (conversation_id, role, content, tokens, created_at) values
    ('33333333-3333-4333-8333-333333333333', 'user', 'Just looking around, thanks.', 7, '2026-12-06 15:10:00+00'),
    ('33333333-3333-4333-8333-333333333333', 'assistant', 'No problem! Ask me anything if you have questions.', 35, '2026-12-06 15:12:00+00');
insert into llm_calls (conversation_id, message_id, task, model, input_tokens, output_tokens, cost_usd, latency_ms, created_at) values
    ('33333333-3333-4333-8333-333333333333', (select id from messages where content = 'No problem! Ask me anything if you have questions.'), 'chat', 'claude-haiku-5-5', 280, 35, 0.0000455000, 700, '2026-12-06 15:12:00+00');

-- How much does a simple website cost?
insert into conversations (id, created_at, updated_at) values ('44444444-4444-4444-8444-444444444444', '2026-12-07 10:05:00+00', '2026-12-07 10:09:00+00');
insert into messages (conversation_id, role, content, tokens, created_at) values
    ('44444444-4444-4444-8444-444444444444', 'user', 'How much does a simple website cost?', 9, '2026-12-07 10:05:00+00'),
    ('44444444-4444-4444-8444-444444444444', 'assistant', 'It depends on what you need. What kind of site are you thinking of?', 45, '2026-12-07 10:07:00+00'),
    ('44444444-4444-4444-8444-444444444444', 'user', 'A 5-page site for my bakery.', 7, '2026-12-07 10:09:00+00');
insert into llm_calls (conversation_id, message_id, task, model, input_tokens, output_tokens, cost_usd, latency_ms, created_at) values
    ('44444444-4444-4444-8444-444444444444', (select id from messages where content = 'It depends on what you need. What kind of site are you thinking of?'), 'chat', 'claude-haiku-5-5', 310, 45, 0.0000535000, 780, '2026-12-07 10:07:00+00');

-- Hello?
insert into conversations (id, created_at, updated_at) values ('55555555-5555-4555-8555-555555555555', '2026-12-07 12:40:00+00', '2026-12-07 12:40:00+00');
insert into messages (conversation_id, role, content, tokens, created_at) values
    ('55555555-5555-4555-8555-555555555555', 'user', 'Hello?', 2, '2026-12-07 12:40:00+00');

-- Can you build a QR menu for my restaurant?
insert into conversations (id, created_at, updated_at) values ('66666666-6666-4666-8666-666666666666', '2026-12-07 18:20:00+00', '2026-12-07 18:30:00+00');
insert into messages (conversation_id, role, content, tokens, created_at) values
    ('66666666-6666-4666-8666-666666666666', 'user', 'Can you build a QR menu for my restaurant?', 11, '2026-12-07 18:20:00+00'),
    ('66666666-6666-4666-8666-666666666666', 'assistant', 'Yes! Should guests also be able to order from it?', 40, '2026-12-07 18:22:00+00'),
    ('66666666-6666-4666-8666-666666666666', 'user', 'Just view the menu for now. Budget is 50k.', 11, '2026-12-07 18:24:00+00'),
    ('66666666-6666-4666-8666-666666666666', 'assistant', 'Great. When do you need it?', 55, '2026-12-07 18:26:00+00'),
    ('66666666-6666-4666-8666-666666666666', 'user', 'Next month. I am Vikram, 91234 56789.', 10, '2026-12-07 18:28:00+00'),
    ('66666666-6666-4666-8666-666666666666', 'assistant', 'Thanks, Vikram! Someone will call you tomorrow.', 50, '2026-12-07 18:30:00+00');
insert into llm_calls (conversation_id, message_id, task, model, input_tokens, output_tokens, cost_usd, latency_ms, created_at) values
    ('66666666-6666-4666-8666-666666666666', (select id from messages where content = 'Yes! Should guests also be able to order from it?'), 'chat', 'claude-haiku-5-5', 330, 40, 0.0000530000, 800, '2026-12-07 18:22:00+00'),
    ('66666666-6666-4666-8666-666666666666', (select id from messages where content = 'Great. When do you need it?'), 'chat', 'claude-haiku-5-5', 470, 55, 0.0000745000, 830, '2026-12-07 18:26:00+00'),
    ('66666666-6666-4666-8666-666666666666', (select id from messages where content = 'Thanks, Vikram! Someone will call you tomorrow.'), 'chat', 'claude-haiku-5-5', 610, 50, 0.0000860000, 860, '2026-12-07 18:30:00+00');
