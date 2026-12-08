# 2.2 The chat tables (practice; done in the repo)

**Goal:** write the SQL migration that creates the three chat tables of the Phase 2 design (D1–D3): the right column types, the rules the data must follow, what happens on delete, and the indexes the queries need. You wrote the tables on 5 Dec (they passed all 8 checks), and the step then switched to CLAUDE CODES for the review fixes. This pack lets you practise the whole thing from a blank file.

**The answer in the repo:** `apps/api/migrations/001_create_chat_tables.sql`. Write yours **first**, then compare.

**Where you write:** [my-migration.sql](my-migration.sql), or paper.

## The task

Write `CREATE TABLE` statements (and any indexes) for:

- `conversations`: id (a random UUID), created_at, updated_at, summary (empty for a new chat), summary_through (the last message the summary covers)
- `messages`: id (an increasing number), conversation_id → conversations, role (`'user'` or `'assistant'`, nothing else), content, tokens, created_at
- `llm_calls`: id, conversation_id → conversations, message_id → messages (empty for a summary call), task (`'chat'` or `'summary'`), model, input_tokens, output_tokens, cost_usd, latency_ms, created_at

Rules:
- The database fills in every id, created_at and updated_at that an INSERT leaves out.
- A message can't be saved without its conversation, role, content or tokens. An LLM call can't be saved without its conversation, task, model, token counts, cost or latency. Only message_id may be empty.
- A conversation_id or message_id that doesn't exist is refused.
- No `BEGIN` or `COMMIT` in the file (#56).

Yours to decide, and to explain in a comment: the type of each column; what happens to messages and calls when a conversation is deleted, and to a call when its message is deleted; which columns get an index; whether `summary_through` points at a real message; other rules (for example, no negative token counts); no tenant columns yet (D3).

## New ideas

Already explained, one-line reminders: **#37** tables, primary and foreign keys, one-to-many; **#38** schema migrations; **#21** request validation with pydantic, the app-side twin of database constraints.

### #51 PostgreSQL column types for chat data
1. **What it is:** every column has a type that decides what it can hold, and how it compares and sorts. The families you'll choose from: `uuid` (a 128-bit id); whole numbers, `integer` (up to about 2.1 billion) and `bigint` (far larger); `text` (any length) vs `varchar(n)` (with a limit); exact decimals, `numeric(precision, scale)`, vs floating point, `real` and `double precision` (fast but approximate: 0.1 + 0.2 isn't exactly 0.3); and time, `timestamptz` (a moment in time, stored in UTC and shown in your time zone) vs `timestamp` (a date and clock time with no time zone).
2. **Why we need it here:** D1 lists the columns, not their types; 2.2 decides them. Token counts and costs get summed in 2.9 and in Phase 8 (cost per qualified lead), so the types decide whether those sums come out right. Times get compared between your PC, CI and a cloud server in another time zone (4.15).
4. **Web dev comparison:** like TypeScript types on each field, except the database enforces them on every write. JavaScript's `number` is a floating-point double, which is why `0.1 + 0.2` prints `0.30000000000000004`.

<details><summary>Parts 3 and 5 of #51: read after you've written yours</summary>

3. **How it works in our code:** `apps/api/migrations/001_create_chat_tables.sql`: `uuid` for the conversation id (line 44, D2); `bigint` identity ids for messages and calls (57, 70), because a busy service can pass 2.1 billion rows; `integer` for token counts and latency (61, 77–78, 82), since one call never gets near 2.1 billion; `text` for content, roles, task and model (59–60, 75–76): PostgreSQL stores `text` and `varchar` the same way, and a length limit belongs to the API (4,000 characters, 2.4); `numeric(14, 10)` for `cost_usd` (81), exact to one token on the cheapest model; `timestamptz` for every time (45, 48, 62, 83).
5. **Common mistake, or a question to test yourself:** Storing money as `real` or `double precision`: summing a million tiny costs drifts by fractions of a cent, and reports stop matching invoices. Another: `timestamp` without a time zone, which goes wrong as soon as the server and the PC are in different zones. *Test yourself:* "Why not store cost in `integer` cents?" (A Haiku token costs $0.0000001; cents would round every call to 0. Integer micro-dollars would work, `numeric` is simpler to read.)
</details>

### #52 Constraints: NOT NULL, CHECK, DEFAULT
1. **What it is:** rules the database enforces on every insert and update, whichever program writes. `NOT NULL`: the column must have a value. `CHECK (condition)`: the row is refused unless the condition is true. `DEFAULT`: the value used when an INSERT leaves the column out. `UNIQUE` and foreign keys are constraints too.
2. **Why we need it here:** the API (2.4), a background job (4.11) and the dashboard (Phase 8) will all write these tables. A rule in one program's code protects only that program; a constraint protects the table. The check tests that empty required fields, and a role of `'system'`, are refused.
4. **Web dev comparison:** like pydantic validation in `schemas.py` (#21) or zod in an API, but at the last layer: even a bug or a hand-typed INSERT can't save bad data.

<details><summary>Parts 3 and 5 of #52: read after you've written yours</summary>

3. **How it works in our code:** Line 49: `summary text not null default ''`, so a new chat has an empty summary, never NULL, and the code needs no NULL check. Line 59: `check (role in ('user', 'assistant'))`. Lines 61, 77–78, 81–82: `check (... >= 0)` on tokens, cost and latency. Line 76: `check (model <> '')`, so a model name can't be empty. Every required column has `not null`; only `summary_through` (53) and `message_id` (73) may be empty.
5. **Common mistake, or a question to test yourself:** A `CHECK` that allows NULL by accident: `check (tokens >= 0)` is true for NULL (unknown), so it doesn't stop an empty value; only `NOT NULL` does. *Test yourself:* "Validation in the app or in the database?" (Both: the app gives the visitor a friendly message, the database guarantees the data whatever writes it.)
</details>

### #53 Ids made by the database: identity columns and UUID defaults
1. **What it is:** a column can get its value from the database when an INSERT leaves it out. For increasing numbers, PostgreSQL has identity columns (`GENERATED ... AS IDENTITY`, the SQL-standard way) and the older `serial` shorthand; both use a counter called a sequence. For random UUIDs, a `DEFAULT` that calls `gen_random_uuid()`, built in since PostgreSQL 13. `INSERT ... RETURNING id` hands back the value the database made.
2. **Why we need it here:** D2 chose random UUIDs for conversations and increasing numbers for messages. The check inserts rows without ids and expects the database to fill them in, so two API requests arriving at the same moment can never pick the same id.
4. **Web dev comparison:** like MongoDB creating `_id` for you, or `crypto.randomUUID()` in Node, but done by the database at insert time.

<details><summary>Parts 3 and 5 of #53: read after you've written yours</summary>

3. **How it works in our code:** Line 44: `default gen_random_uuid()`. Lines 57 and 70: `generated always as identity`. "Always" means an INSERT that sends its own id is refused, so no code can pick an id that clashes with the counter. The repository in 2.4 inserts without ids and reads them back with `returning id`.
5. **Common mistake, or a question to test yourself:** Using `serial` and then inserting ids by hand (for example in seed data): the counter doesn't move, and the next normal insert fails with a duplicate key. `generated always` prevents that. *Test yourself:* "Why not use increasing numbers for conversation ids too?" (They appear in URLs and the browser's storage; increasing numbers can be guessed, and they reveal how many chats exist. D2.)
</details>

### #54 What happens to children when a parent is deleted (`ON DELETE`)
1. **What it is:** a foreign key (#37) can say what happens to child rows when their parent row is deleted: refuse the delete while children exist (`NO ACTION` or `RESTRICT`; `NO ACTION` is the default), delete the children too (`CASCADE`), or empty the link (`SET NULL`).
2. **Why we need it here:** a conversation has messages and LLM calls, and an LLM call may point at a message. Step 11.8 adds a delete path for data privacy (a visitor asks to be forgotten), and Phase 7 deletes test organizations. Your choice decides whether one DELETE removes a whole chat, or the code must delete the children first.
4. **Web dev comparison:** like deleting a folder that still has files: Windows either refuses or deletes everything inside. MongoDB has no foreign keys at all, so orphaned documents happen silently.

<details><summary>Parts 3 and 5 of #54: read after you've written yours</summary>

3. **How it works in our code:** Lines 58 and 71: messages and calls are deleted with their conversation (`on delete cascade`). Line 73: deleting a message empties `llm_calls.message_id` (`on delete set null`), so the call and its cost stay counted. Lines 93–95: deleting the message that `summary_through` points at empties it too, and the conversation stays.
5. **Common mistake, or a question to test yourself:** `cascade` everywhere without thinking: deleting one message would then delete the cost records that reference it, and the money spent disappears from reports. *Test yourself:* "What happens to a conversation's calls when the conversation is deleted, and when one of its messages is?" (Deleted with the conversation; kept, with an empty `message_id`, when only the message goes.)
</details>

### #55 Indexes
1. **What it is:** a sorted lookup structure (a B-tree by default) that the database keeps next to a table. A query that filters or sorts by an indexed column jumps to the matching rows instead of reading every row. Primary keys and UNIQUE columns get one automatically. Each index makes every insert a little slower and takes disk space.
2. **Why we need it here:** the API's most frequent query from 2.4 on is "the messages of conversation X, in order", and 2.9 and Phase 8 sum costs per conversation. PostgreSQL doesn't index a foreign key column for you. You decide which columns get one.
4. **Web dev comparison:** a JavaScript `Map` keyed by id instead of `array.filter()` over everything; or the index at the back of a book.

<details><summary>Parts 3 and 5 of #55: read after you've written yours</summary>

3. **How it works in our code:** Line 67: one index on `messages (conversation_id, id)` serves "the messages of conversation X, in order", the API's most frequent query, and the cascade delete. Line 87: `llm_calls (conversation_id)` for cost per conversation (2.9) and the cascade. Lines 89 and 97: `llm_calls (message_id)` and `conversations (summary_through)`, so deleting a message can find the rows that point at it without reading whole tables.
5. **Common mistake, or a question to test yourself:** Assuming a foreign key is indexed. PostgreSQL indexes the referenced primary key, not the referencing column, so a delete or a join can read the whole child table. The opposite mistake: indexing every column, which slows every insert. *Test yourself:* "Why is the index on `(conversation_id, id)` and not just `conversation_id`?" (It also returns the rows already sorted by id, so "in order" costs nothing extra.)
</details>

### #56 A migration inside one transaction (transactional DDL)
1. **What it is:** a transaction groups statements so that all of them succeed or none do (`BEGIN` ... `COMMIT`, or `ROLLBACK` to undo). In PostgreSQL, schema changes (DDL: `CREATE TABLE`, `ALTER TABLE`) are transactional too. That's rare: MySQL commits after each one. So a migration can run inside one transaction and fail cleanly, with nothing half-created.
2. **Why we need it here:** the check runs your migration inside a transaction and rolls back at the end, so you can run it again after every edit without dropping tables. The migration tool in 2.3 will wrap each file the same way. That's why your file must not contain its own BEGIN or COMMIT.
3. **How it works in our code:** `apps/api/tests/sql/001_check.sql:18` opens the transaction; `:34` remembers its id; `:37` runs your file; `:40-46` fail if your file ended the transaction; `:262` rolls everything back. If a check fails, `ON_ERROR_STOP` (`:15`) stops psql, the connection closes, and PostgreSQL rolls back by itself.
4. **Web dev comparison:** like a transaction around "create the order + reduce the stock" in an API handler: both or neither.
5. **Common mistake, or a question to test yourself:** a migration that fails half way on MySQL leaves the schema half-changed; on PostgreSQL it doesn't. Some statements can't run inside a transaction at all, such as `CREATE INDEX CONCURRENTLY` (used on big live tables), and migration tools let you mark those files. *Test yourself:* "What does ACID mean?" (This is the A, atomicity.)

### #57 Testing a schema by its behaviour, with SQLSTATE codes
1. **What it is:** instead of reading the schema, the check does what the app will do: inserts that must work, and inserts that must be refused. Every PostgreSQL error carries a five-character SQLSTATE code that says what kind of error it is: `23502` a NOT NULL broken, `23503` a foreign key broken, `23514` a CHECK broken, `22P02` a value that isn't valid for its type (for example, an enum).
2. **Why we need it here:** there's no Node database code until 2.3, so the 2.2 failing test is a psql script. Testing behaviour leaves the choices to you: a role rule written as a CHECK, an enum type or a lookup table all pass, because each one refuses `'system'`.
3. **How it works in our code:** `001_check.sql:118-132` defines `pg_temp.must_be_refused`. It runs one statement and passes only if the database refuses it with one of the expected codes; any other error is reported with its message. Checks 6 and 8 (`:174-195`, `:223-260`) use it 15 times. Checks 4, 5 and 7 insert rows that must work.
4. **Web dev comparison:** like a supertest API test: send a bad request and expect 400, send a good one and expect 201, without reading the route's code.
5. **Common mistake, or a question to test yourself:** counting every error as "refused", so a typo in a column name looks like a passing test. The helper accepts only the expected codes. In 2.3 the same codes become HTTP answers (for example, `23503` on a message insert means the conversation doesn't exist: 404). *Test yourself:* "How do you test a migration?" (Run it on a real database of the same version, in CI too, then check the constraints with real inserts.)

## Worked example: a different table

The 👍/👎 ratings table from the [2.0 worked example](../2.0-design-doc/README.md), written out. It uses the same building blocks you need, for a different problem:

```sql
create table ratings (
    id bigint generated always as identity primary key,
    -- A rating belongs to one message and goes when the message goes.
    message_id bigint not null references messages (id) on delete cascade,
    value smallint not null check (value in (-1, 1)),
    created_at timestamptz not null default now(),
    -- One rating per message (decision R1): a second click updates this row.
    unique (message_id)
);
-- No extra index on message_id: UNIQUE already creates one.
```

## Check table: what should happen?

Work out each answer from your own file, then test it on your PC (below). The SQLSTATE codes are explained in #57.

| Statement (after your migration ran) | Should |
|---|---|
| `insert into conversations default values returning *;` | work: id, both times and an empty summary filled in |
| a message for that conversation with role `'user'`, content `'Hi'`, tokens 1 | work: id and created_at filled in |
| the same with role `'system'` | be refused (`23514`, or `22P02` for an enum) |
| the same with no tokens | be refused (`23502`) |
| the same with tokens −1 | be refused, if you added that rule (`23514`) |
| a message for a conversation id that doesn't exist | be refused (`23503`) |
| a message with your own id, `insert into messages (id, ...)` | be refused, if you used `generated always` |
| an LLM call with no message_id and task `'summary'` | work |
| an LLM call with task `'extraction'` | be refused for now (Phase 4 adds it) |
| delete the conversation | remove its messages and calls, or be refused: whatever you decided |
| delete a message that an LLM call points at | whatever you decided: is the call's cost still counted afterwards? |

## Hints

<details><summary>Hint (a): order and types</summary>

Create the tables in the order their references need: a table can only reference a table that already exists. `summary_through` and `messages` point at each other, so one of the two links has to be added after both tables exist. For each column, ask "what will we do with it?": sum it (tokens, cost), compare it across time zones (times), show it in a URL (conversation id).
</details>

<details><summary>Hint (b): the rules</summary>

"Can't be saved without" is `NOT NULL`. "Only these values" is `CHECK (... IN (...))`. "Filled in by the database" is a `DEFAULT` (for UUIDs and times) or an identity column (for increasing ids). For delete behaviour, think about each link separately: should a chat's messages outlive the chat? Should a call's cost disappear when its message is deleted?
</details>

<details><summary>Hint (c): the pieces in words</summary>

1. `conversations`: a UUID primary key with a random default; two `timestamptz` columns defaulting to now; `summary` as `text`, required, defaulting to the empty string; `summary_through` as a `bigint` that may be empty.
2. `messages`: an identity `bigint` primary key; a required `conversation_id` referencing conversations, deleted with it; a required role with a check on its two values; required content; required non-negative integer tokens; a created time.
3. An index on messages by conversation and id.
4. `llm_calls`: like messages for the id and the conversation link; an optional `message_id` that's emptied when its message is deleted; required task (with its two values), model, token counts, cost as an exact decimal, latency; a created time.
5. Indexes on the calls' conversation and message columns.
6. An `ALTER TABLE` that makes `summary_through` reference messages, emptied when that message is deleted, and an index on it.
</details>

## On your PC

Try your file in a throwaway database, so the real one is untouched (from the repo root, cmd):

```cmd
docker compose exec postgres createdb -U leadmanager practice22
docker compose exec -T postgres psql -U leadmanager -d practice22 -v ON_ERROR_STOP=1 < practice\phase-2\2.2-migration\my-migration.sql
docker compose exec postgres psql -U leadmanager -d practice22
```

At the prompt, `\d messages` shows your table; paste the statements from the check table one by one. To start again: `docker compose exec postgres dropdb -U leadmanager practice22`. Then compare your file with `apps/api/migrations/001_create_chat_tables.sql` line by line and write the differences, and why, in [MY-NOTES.md](../MY-NOTES.md).

## Ask ChatGPT or Claude for a review (copy this)

> Review my PostgreSQL migration like a senior engineer. Don't rewrite it. Point to the lines where a column type, a rule, a delete behaviour or an index could cause a problem, and say what the problem is. Requirements: [paste "The task" section]. My file: [paste].
