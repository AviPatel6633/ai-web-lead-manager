# 2.9 SQL practice (I CODE)

**Goal:** answer real business questions from the chat tables with SQL: what each conversation cost, how long chats are, which chats are the longest, and which visitors never got an answer. These are the first versions of the numbers the dashboard shows in Phase 8, and of the project's key number, cost per qualified lead.

**What you write:** the queries in [my-answers.sql](my-answers.sql), one per question.

**Practice data:** [seed.sql](seed.sql) creates the three tables (the same as migration 001) and fills them with six made-up chats, so every answer is known. The expected results are below.

## Where you can practise

- **Anywhere:** read `seed.sql` (the data is short: six chats, 32 messages, 16 LLM calls), write your queries in any editor, and work out the expected results by hand from the data. Or paste `seed.sql` and then your query into any online PostgreSQL playground.
- **On your PC:** load the practice data into its own database (never the real one: `seed.sql` drops the tables first), from the repo root in cmd:

```cmd
docker compose up -d
docker compose exec postgres createdb -U leadmanager practice
docker compose exec -T postgres psql -U leadmanager -d practice < practice\phase-2\2.9-sql-practice\seed.sql
docker compose exec -T postgres psql -U leadmanager -d practice < practice\phase-2\2.9-sql-practice\my-answers.sql
```

In PowerShell, `<` doesn't work: use `Get-Content <file> | docker compose exec -T postgres psql -U leadmanager -d practice`. `-T` lets the file flow in. To try one query at a time, open a prompt with `docker compose exec postgres psql -U leadmanager -d practice` and paste it.

When all six match, run `my-answers.sql` on your real chats too (`-d leadmanager`).

## The tables, in short

- `conversations`: `id`, `created_at`, `updated_at`, `summary`, `summary_through`
- `messages`: `id` (increasing), `conversation_id`, `role` (`'user'` = the visitor, `'assistant'` = the bot), `content`, `tokens`, `created_at`
- `llm_calls`: `id`, `conversation_id`, `message_id` (the reply it produced; empty for a summary call), `task` (`'chat'` or `'summary'`), `model`, `input_tokens`, `output_tokens`, `cost_usd`, `latency_ms`, `created_at`

## The questions and the results you should get

Column names can differ; the values must match. Times are in UTC (`my-answers.sql` starts with `set timezone = 'UTC'`). Costs are `numeric(14, 10)`, so they print with 10 decimal places.

**Q1. The cost of each conversation:** its id, how many LLM calls it made and their total cost, most expensive first. A conversation with no calls must still appear, with 0 calls and a cost of 0.

| id | calls | total_cost_usd |
|---|---|---|
| 22222222-2222-4222-8222-222222222222 | 7 | 0.0007105000 |
| 11111111-1111-4111-8111-111111111111 | 4 | 0.0002955000 |
| 66666666-6666-4666-8666-666666666666 | 3 | 0.0002135000 |
| 44444444-4444-4444-8444-444444444444 | 1 | 0.0000535000 |
| 33333333-3333-4333-8333-333333333333 | 1 | 0.0000455000 |
| 55555555-5555-4555-8555-555555555555 | 0 | 0 |

**Q2. Calls and cost per task:** for `chat` and `summary`, the number of calls, the total cost and the average input tokens (rounded to a whole number), highest total cost first.

| task | calls | total_cost_usd | avg_input_tokens |
|---|---|---|---|
| chat | 15 | 0.0011785000 | 537 |
| summary | 1 | 0.0001400000 | 800 |

**Q3. Average turns per conversation:** the average number of visitor messages per conversation, and the average number of all messages, each rounded to 2 decimals.

| avg_visitor_messages | avg_messages |
|---|---|
| 2.83 | 5.33 |

**Q4. The 3 longest chats:** conversation id, number of messages, and the chat's first visitor message as a title, longest first.

| conversation_id | messages | title |
|---|---|---|
| 22222222-… | 12 | We run two dental clinics and want online booking. |
| 11111111-… | 8 | Hi, I sell handmade candles and need an online shop. |
| 66666666-… | 6 | Can you build a QR menu for my restaurant? |

**Q5. Visitors still waiting:** conversations whose **last** message is the visitor's (the bot never answered it, for example because the AI service failed). Show the conversation id, that message and its time, oldest first.

| conversation_id | waiting_message | created_at |
|---|---|---|
| 44444444-… | A 5-page site for my bakery. | 2026-12-07 10:09:00+00 |
| 55555555-… | Hello? | 2026-12-07 12:40:00+00 |

**Q6 (extra). Cost per day (UTC):** the day, how many different conversations made calls that day, the number of calls and the total cost.

| day | chats | calls | total_cost_usd |
|---|---|---|---|
| 2026-12-06 | 3 | 12 | 0.0010515000 |
| 2026-12-07 | 2 | 4 | 0.0002670000 |

## New ideas (parts 1, 2 and 4)

Already explained, one-line reminders: **#37** tables, primary and foreign keys, one-to-many; **#51** `numeric` for money (exact sums); **#55** indexes: `llm_calls_conversation_id_idx` exists for Q1.

### #75 Grouping and aggregates: `GROUP BY`, `count`, `sum`, `avg`
1. **What it is:** `GROUP BY` puts rows with the same value in a column into one group, and an aggregate function turns each group into one value: `count(*)` rows, `sum(x)`, `avg(x)`, `min`, `max`. Every column you select is either in the `GROUP BY` or inside an aggregate. `count(*) filter (where ...)` counts only some of the group's rows. `HAVING` filters groups after they are made, as `WHERE` filters rows before.
2. **Why we need it here:** every question is "per conversation", "per task" or "per day", which is exactly a group. Phase 8's dashboard and cost per qualified lead are built from these.
4. **Web dev comparison:** like `array.reduce()` into an object keyed by id, or lodash `groupBy` followed by a sum. The difference: the database does it next to the data, without sending every row to your code.

### #76 `LEFT JOIN`, and turning NULL into 0 with `coalesce`
1. **What it is:** a `JOIN` (inner join) keeps only rows that have a match on both sides. A `LEFT JOIN` keeps every row of the left table, and fills the right side with NULL where there is no match. `coalesce(a, b)` returns the first value that isn't NULL. `count(column)` skips NULLs, while `count(*)` counts rows.
2. **Why we need it here:** a chat where the AI service failed has no LLM calls. An inner join makes it disappear from Q1, which hides exactly the chats you most need to see.
4. **Web dev comparison:** like rendering a list of users with their orders: users with no orders must still show "0 orders", not vanish from the list. In JavaScript, `sum ?? 0` does what `coalesce(sum, 0)` does.

### #77 One row per group: the first or last message of each chat
1. **What it is:** "the first visitor message of each chat" or "the last message of each chat" needs one particular row per group, not an aggregate. PostgreSQL has three common ways: `DISTINCT ON (column)` with an `ORDER BY`, which keeps the first row of each group; a subquery that looks up one row for each group; and window functions such as `row_number() over (partition by ... order by ...)`.
2. **Why we need it here:** Q4 needs a title (the first visitor message) and Q5 needs the last message of each chat. Message ids increase (D2), so "first" and "last" can be ordered by `id`.
4. **Web dev comparison:** like taking `messages.at(-1)` for each conversation in a chat list, the line shown under each chat's name in WhatsApp.

### #78 Times with a time zone, and grouping by day
1. **What it is:** `timestamptz` stores a moment in UTC and shows it in the session's time zone. A day boundary depends on the time zone: 18:30 UTC on 7 Dec is already 8 Dec in India. `created_at at time zone 'UTC'` turns a moment into a UTC clock time, and `::date` keeps the date.
2. **Why we need it here:** Q6 groups by day. Without fixing the time zone, the same query gives different days on your PC, in CI and on a cloud server.
4. **Web dev comparison:** JavaScript's `new Date().toISOString()` (UTC) vs `toLocaleDateString()` (your time zone): the same moment can print as different dates.

## Hints

<details><summary>Q1 hints</summary>

- (a) Start from the table that has every conversation, so none can go missing.
- (b) Join the calls to it so that conversations without calls stay. Group by the conversation. Count something that is NULL when there's no call, not `*`.
- (c) `conversations` left-joined to `llm_calls` on the conversation id; group by the conversation's id; the count of the call's id; the sum of the cost wrapped so NULL becomes 0; order by that total, descending.
</details>

<details><summary>Q2 hints</summary>

- (a) Only one table is needed.
- (b) One group per task. `round()` with one argument rounds to a whole number.
- (c) From `llm_calls`, group by `task`; select the task, `count(*)`, the sum of the cost and the rounded average of the input tokens; order by the sum, descending.
</details>

<details><summary>Q3 hints</summary>

- (a) It's an average of per-chat counts, so it needs two steps.
- (b) First make one row per conversation with its two counts (a subquery in `FROM`, which needs a name). Then average those counts. `filter (where role = 'user')` counts only the visitor's messages.
- (c) Inner query: from `messages`, group by `conversation_id`, select the count of visitor messages and `count(*)`. Outer query: `round(avg(...), 2)` of each column.
</details>

<details><summary>Q4 hints</summary>

- (a) The count is a normal group; the title is "one row per group" (#77).
- (b) For the title, a subquery in the `SELECT` list can look up, for this group's conversation, the visitor's message with the smallest id. `LIMIT 3` keeps three rows.
- (c) From `messages`, group by `conversation_id`, select the count; for the title, select `content` from `messages` again (with another alias) where it's the same conversation and the role is `'user'`, ordered by id, `limit 1`. Order the outer query by the count, descending, `limit 3`.
</details>

<details><summary>Q5 hints</summary>

- (a) First find the last message of every chat, then keep the ones written by the visitor.
- (b) `DISTINCT ON (conversation_id)` keeps the first row of each conversation in the order you give, so order each conversation's messages newest first. Then filter in an outer query: you can't put the role filter in the same query, or you'd get the last *visitor* message of every chat instead.
- (c) Inner query: from `messages`, `DISTINCT ON` the conversation id, selecting the conversation id, role, content and time, ordered by the conversation id and then the message id from newest to oldest. Outer query: from the inner one (give it a name), keep the rows whose role is `'user'`, ordered by the time.
</details>

<details><summary>Q6 hints</summary>

- (a) Turn each call's time into a UTC date, then group by it.
- (b) `count(distinct conversation_id)` counts different chats; `count(*)` counts calls.
- (c) Select `(created_at at time zone 'UTC')::date` with a name, the two counts and the sum of the cost, from `llm_calls`; group by and order by the day.
</details>

## Ask ChatGPT or Claude for a hint (copy this)

> I'm practising PostgreSQL and want to write the queries myself. Here are the tables: [paste "The tables, in short"]. The question: [paste one question]. My query: [paste]. The expected result: [paste]. Don't write the query for me. Tell me why my result differs, and give me one hint.

## After your queries match

Claude points to your queries for part 3. Then read part 5:

<details><summary>Part 5: common mistakes, and questions to test yourself</summary>

- **#75:** selecting a column that's neither grouped nor aggregated (PostgreSQL refuses it, MySQL used to return a random value). And filtering an aggregate with `WHERE` instead of `HAVING`. *Test yourself:* "What's the difference between `WHERE` and `HAVING`?"
- **#76:** an inner join that silently drops the rows with no match; `count(*)` after a `LEFT JOIN`, which counts 1 for a conversation with no calls instead of 0; and `sum()` returning NULL, not 0, for an empty group. *Test yourself:* "Why did conversation 555… show 1 call when you used `count(*)`?"
- **#77:** putting the role filter in the same query as `DISTINCT ON` (Q5's trap), and forgetting that `DISTINCT ON` needs its column first in `ORDER BY`. *Test yourself:* "Name two other ways to get the last message of each chat." (A window function with `row_number()`, or a correlated subquery that finds the max id.)
- **#78:** grouping `created_at::date` without a time zone, so the days depend on the server's settings. *Test yourself:* "A visitor in India chats at 2 am on 8 Dec, India time. Which day does Q6 count it under?" (7 Dec: India is 5 hours 30 minutes ahead of UTC, so 2 am on 8 Dec there is 8:30 pm on 7 Dec in UTC.)
</details>
