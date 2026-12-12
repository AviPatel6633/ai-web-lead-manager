Date: 2026-12-05
Branch: session/2026-12-05
Steps: 2.1 (REVIEW ONLY), 2.2 (I CODE), 2.3 (CLAUDE CODES), 2.4 (REVIEW ONLY), 2.5 (I CODE), 2.6 (I CODE), 2.7 (REVIEW ONLY), 2.9 (I CODE), 2.10 (I CODE)
Status: in progress
Notes: https://claude.ai/artifact/1PT3oNNmDkN8ZPTkW7cyWs

# Session plan: 5 December 2026

## Plan change at 12:18: all of Phase 2 today
Avi decided to try all of Phase 2 today, working from the guide "Phase 2 in one go: steps, commands and what matters" (https://claude.ai/artifact/29m8tt1osqBdp45CcBHYeT, in the Sessions folder). The modes don't change. Order: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.9, 2.10. Sections 1 to 6 below still cover 2.1 and 2.2 in full; every later step opens with its start block when he gives its number. Realistic total is 6.5 to 9 hours, so finish session may well mark this plan "in progress".

Details the guide uses. Claude Code: follow these, or say so before changing one:
- 2.3, 2.4 and 2.7 are built in Claude Code on his PC (they need `npm install`, the real database and the tests).
- 2.4: the AI service receives `{summary, messages}` with `tokens` on each message and returns `{reply, usage}`; `usage` lists every LLM call it made (task, model, input and output tokens, cost, latency).
- 2.5 setup: stub `fit_history()` in `services/ai/app/history.py`, failing tests in `services/ai/tests/test_history.py`, setting `HISTORY_TOKEN_BUDGET` (default 4000), wiring in `main.py`. Never his function.
- 2.6: before the setup, give your recommendation and main downside for the summary prompt and for where the summary goes in the call, and wait for his OK. The guide's recommendation: in the system prompt, under a heading such as "Earlier in this conversation".
- 2.7: the conversation list holds only this browser's ids from `localStorage`; no endpoint that lists all conversations before login (Phase 7).
- 2.9: his queries go in `docs/sql/2.9-practice.sql`.


## 8 Dec: what was done without the PC, and what's left
On 8 Dec Avi asked for every Phase 2 step to be done first, readable on GitHub, and for the I CODE tasks to become practice packs he can study anywhere, then redo on his PC in one 2-hour session. Wording everywhere in the repo now stays about the project (Avi asked for this).

Done in a cloud session on this branch, with CI as the test runner (no package installs there):
- **2.4 (REVIEW ONLY): built** (e0a3a5c). The browser sends only the new message; `apps/api` saves every message and LLM call; the AI service returns the usage of every call. CI green.
- **2.7 (REVIEW ONLY): built.** A refresh reopens the chat; New chat; "Your chats" from localStorage; `GET /api/conversations/:id/messages`; no route that lists conversations. CI green.
- **2.5 and 2.6 (I CODE): setup only.** Stubs that keep the app working, the wiring in `main.py`, `HISTORY_TOKEN_BUDGET`, the `summary` model, `SummaryUpdate`, a per-call `max_tokens`, and `tests/test_history.py` and `tests/test_summary.py` marked xfail until Avi starts. Claude checked in its workspace that the tests fail on the stubs and pass with a reference solution, which was then deleted.
- **Practice packs** in `practice/phase-2/`: 2.5, 2.6, 2.9 and 2.10, plus 2.0 and 2.2 to practise again; read-and-understand notes for 2.1, 2.3, 2.4, 2.7 and 2.8; the 2-hour PC plan in the folder's README.

Two details changed from the plan above (said here, as the plan asks):
- 2.4 and 2.7 were built in the cloud session instead of Claude Code on the PC, because Avi asked for everything first. Running them on the PC is part of approving them.
- 2.9's answer file is `practice/phase-2/2.9-sql-practice/my-answers.sql`, next to its practice data and expected results, instead of `docs/sql/2.9-practice.sql`.

Left, in order:
1. Review the 2.4 and 2.7 diffs and run them on the PC (`npm install` in `apps/api` and `apps/web`, `npm run migrate`, chat, refresh). Approve or ask for changes.
2. **2.5 I CODE**: `fit_history()` and its two helpers (pack: `practice/phase-2/2.5-token-budget/`).
3. **2.6 I CODE**: confirm P1 and P2 in `docs/Phase-2-Design.md`, then `SUMMARY_PROMPT`, `summarize()` and `system_prompt_with_summary()`.
4. **2.9 I CODE**: the six queries.
5. **2.10 I CODE**: the demo.
6. Finish session, then merge the pull request.

## Mode change: 2.2 switched to CLAUDE CODES
On 5 Dec, after the first review, Avi switched 2.2 from I CODE to CLAUDE CODES. Avi wrote the three tables (commit 587ee6b, all 8 checks passed). Claude wrote the review fixes: the four indexes, the `summary_through` reference, `cost_usd numeric(14, 10)`, identity ids, the `task` and `model` rules and the comments. The Progress-Log entry should record that split.

## 1. Goal
Get PostgreSQL running in Docker on your PC, then write the first migration: the three chat tables from the design doc.

| Step | Mode | Why this mode |
|---|---|---|
| 2.1 Docker Desktop + `docker-compose` running PostgreSQL | REVIEW ONLY | Docker config is plumbing with nothing Gen AI in it. I wrote it; you review the summary and the diff, then run it |
| 2.2 Schema for conversations, messages and LLM calls; migrations | I CODE | A schema is a step only you can do (Learning-Path, I CODE criteria). I wrote the stub and a failing check; you write the SQL from hints |

Needs: 2.1 needs 2.0 (done 5 Dec). 2.2 needs 2.0 and 2.1, so block 2 starts once block 1 is done. Both come from `docs/Phase-2-Design.md`: D8 and D9 for 2.1, D1 to D3 for 2.2.

**Where this branch starts:** `session/2026-12-05` is made from the tip of `session/2026-12-03` (`9ec5eab`), not from `main`, because that last "finish session" commit isn't merged yet. If you merge the 3 Dec pull request first, today's pull request shows only today's commits. If you don't, today's brings that commit along. Either way works.

No fixed session length, so the plan comes in two blocks. Each ends at something complete.

## 2. Concepts for today

### Already explained: one-line reminders
| # | Concept | Why it matters today |
|---|---|---|
| 39 | Docker images and containers | 2.1 runs the official `postgres` image as one container |
| 40 | docker-compose and named volumes | `docker-compose.yml` is today's file; `pgdata` keeps your data |
| 37 | Relational modeling: tables, keys, one-to-many | 2.2 turns D1 (three tables) into SQL |
| 38 | Schema migrations | `001_create_chat_tables.sql` is the project's first migration; the tool that runs them comes in 2.3 |
| 4, 6 | Tokens, and cost from tokens × price | The `tokens`, `input_tokens`, `output_tokens` and `cost_usd` columns store them |
| 21 | Request validation with pydantic | The app-side twin of today's constraints (#52) |

### For 2.1 (REVIEW ONLY): all five parts

#### #44 Docker Desktop and the WSL 2 backend
1. **What it is:** containers are a Linux feature. On Windows, Docker Desktop runs one small Linux virtual machine through WSL 2 (Windows Subsystem for Linux). The Docker engine lives inside it, and the `docker` command you type in PowerShell talks to that engine. The engine runs only while Docker Desktop is running.
2. **Why we need it here:** the official `postgres` image is a Linux image. Docker Desktop is the one install that lets your Windows PC run it, and later the app containers (4.15).
3. **How it works in our code:** nothing in the repo installs it; `docker-compose.yml` assumes the engine is running. The README's new troubleshooting row covers the error you get when it isn't (`dockerDesktopLinuxEngine: The system cannot find the file specified`).
4. **Web dev comparison:** like installing Node once and using it in every project. And like a virtual machine, but lighter: all your containers share that one Linux VM.
5. **Common mistake, or a question to test yourself:** running `docker compose` while Docker Desktop is still starting, and getting "error during connect". Test yourself: "Container vs virtual machine?" (A VM boots its own operating system kernel; containers share the host's kernel, so they start in seconds and use less memory. On Windows and Mac, one hidden Linux VM provides that kernel.)

#### #45 Publishing a port, bound to localhost
1. **What it is:** a container has its own network. `"127.0.0.1:5432:5432"` means: listen on your PC at address 127.0.0.1, port 5432 (the left side), and forward to port 5432 inside the container (the right side). Written as `"5432:5432"`, Docker listens on every network interface of your PC, so other devices on your Wi-Fi could connect.
2. **Why we need it here:** the API (2.3) and tools on your PC reach the database at `localhost:5432`. D8 allows a dev password in git only because nothing outside your PC can reach the database.
3. **How it works in our code:** `docker-compose.yml:21-24`.
4. **Web dev comparison:** `app.listen(4000, "127.0.0.1")` vs `app.listen(4000)`. Vite listens on localhost by default, and `vite --host` opens it to your network.
5. **Common mistake, or a question to test yourself:** leaving out `127.0.0.1` with a weak password. On a Linux server it's worse: Docker's published ports skip the `ufw` firewall rules, a known cause of databases left open to the internet. Test yourself: "In `host:container`, which side is which?" (Left is your machine, right is the container.)

#### #46 Pinning an image version (tags)
1. **What it is:** the part after the colon in `postgres:18` is a tag, and it picks the version. `postgres` with no tag means `postgres:latest`, which moves to every new major release. A tag can be exact (`18.1`) or a major line (`18`), which still gets bug-fix releases.
2. **Why we need it here:** PostgreSQL major versions store data in formats that don't mix. If the tag moved from 18 to 19 on its own, the container would refuse to start on your old data. PostgreSQL 19 came out on 19 Nov 2026. I pinned 18: it has had a year of fixes, and pgvector (Phase 5) supports it. Moving to 19 later is a planned change: with only test data, it's `down -v` and up again.
3. **How it works in our code:** `docker-compose.yml:14-15`. `docker compose pull`, then `docker compose up -d`, moves you to the newest 18.x.
4. **Web dev comparison:** like `"express": "^5.3.0"` in `package.json`: fixes yes, next major no. `latest` is like `"*"`.
5. **Common mistake, or a question to test yourself:** `image: postgres` with no tag. When `latest` moved from 17 to 18, many setups broke, because 18 also moved its data folder (the comment at `docker-compose.yml:26-27`). Test yourself: "Why pin versions in infrastructure?" (Builds you can repeat, and no surprise upgrades.)

#### #47 The image's first-start setup (`POSTGRES_*` variables)
1. **What it is:** on its first start, the `postgres` image finds an empty data folder. It creates the database files, then uses `POSTGRES_USER`, `POSTGRES_PASSWORD` and `POSTGRES_DB` to create the user and the database. On every later start the folder already has data, so it ignores those variables.
2. **Why we need it here:** that's how the user and database `leadmanager` exist without you typing any SQL.
3. **How it works in our code:** `docker-compose.yml:16-20`, read once. After that the user and password live in the `pgdata` volume (line 28).
4. **Web dev comparison:** like a seed script that runs only when the database is empty.
5. **Common mistake, or a question to test yourself:** changing the password in `docker-compose.yml` and then wondering why logging in fails: the old password is still in the volume. Change it with SQL (`ALTER USER`) or reset with `down -v`, which deletes the data. Test yourself: "Where do real database passwords go?" (Not in a compose file in git: in a secrets manager, step 11.3.)

#### #48 Healthchecks: running vs ready
1. **What it is:** a command Docker runs inside the container every few seconds. Exit code 0 means healthy. `pg_isready` asks PostgreSQL whether it accepts connections yet. A container shows "running" a few seconds before PostgreSQL is ready, longer on the first start, when it creates the database.
2. **Why we need it here:** `docker compose ps` shows `(healthy)` once you can connect, so you know when psql will work. Later, CI (2.3) and the app containers (4.15) wait for "healthy" before they run migrations or tests.
3. **How it works in our code:** `docker-compose.yml:33-39`: every 5 s, 3 s to answer, unhealthy after 10 failures in a row, and failures in the first 10 s don't count (`start_period`).
4. **Web dev comparison:** the same idea as our `/health` in `services/ai` and `/api/health` in `apps/api`.
5. **Common mistake, or a question to test yourself:** a script that starts the database and runs migrations straight away gets "connection refused" some of the time, because it raced the startup. Test yourself: "Liveness vs readiness?" (Is the process alive, vs can it take traffic now.)

#### #49 Bind mounts vs named volumes
1. **What it is:** a bind mount shows a folder from your PC inside the container, at a path you choose. A named volume (#40) is storage that Docker manages. `:ro` makes a mount read-only inside the container.
2. **Why we need it here:** psql runs inside the container and can only read files the container can see. Two bind mounts let it run your migration and the 2.2 check straight from the repo: save in VS Code, run the check, and it sees your latest edit. They're read-only, so nothing in the container can change your files.
3. **How it works in our code:** `docker-compose.yml:29-32`: `./apps/api/migrations` appears as `/migrations`, and `./apps/api/tests/sql` as `/checks`. The paths are relative to the compose file (the repo root). The check includes your file with `\i /migrations/001_create_chat_tables.sql` (`apps/api/tests/sql/001_check.sql:37`).
4. **Web dev comparison:** like Vite's dev server reading your `src` folder: edit, and the next request sees it. Volume vs bind mount is like an app's own storage vs a shared folder.
5. **Common mistake, or a question to test yourself:** keeping the database's own data in a bind mount on Windows, which is slow and causes file permission errors. That's why the data uses a named volume, and only small SQL files use bind mounts.

#### #50 psql and `docker compose exec`
1. **What it is:** psql is PostgreSQL's command-line client. You type SQL, plus backslash commands: `\dt` lists tables, `\d messages` describes one, `\q` quits. `docker compose exec <service> <command>` runs a command inside that service's running container.
2. **Why we need it here:** psql already comes inside the `postgres` image, so you install nothing on Windows to look into the database. The 2.2 check is a psql script: `-f` runs a file.
3. **How it works in our code:** the commands are in the README ("Database (Phase 2)") and `CLAUDE.md`. In the check: `\set ON_ERROR_STOP on` (`001_check.sql:15`) stops at the first error, `\i` (`:37`) runs another file, and `\echo` prints a line.
4. **Web dev comparison:** psql is to the database what the browser DevTools console is to a page. `docker compose exec` is like opening a terminal on that machine for one command.
5. **Common mistake, or a question to test yourself:** `exec` needs the container running (`up -d` first); `docker compose run` starts a new container instead. Without `ON_ERROR_STOP`, psql carries on after an error, and a script can look like it passed. Test yourself: "How do you see a table's structure?" (`\d table` in psql, or `information_schema.columns` in SQL.)

### For 2.2 (I CODE): parts 1, 2 and 4 now
Parts 3 (your lines) and 5 (common mistake, or a question to test yourself) come after your migration passes the check and the review. Giving them now would give away the schema. #56 and #57 are about the check I wrote, so they get all five parts now.

#### #51 PostgreSQL column types for chat data
1. **What it is:** every column has a type that decides what it can hold, and how it compares and sorts. The families you'll choose from: `uuid` (a 128-bit id); whole numbers, `integer` (up to about 2.1 billion) and `bigint` (far larger); `text` (any length) vs `varchar(n)` (with a limit); exact decimals, `numeric(precision, scale)`, vs floating point, `real` and `double precision` (fast but approximate: 0.1 + 0.2 isn't exactly 0.3); and time, `timestamptz` (a moment in time, stored in UTC and shown in your time zone) vs `timestamp` (a date and clock time with no time zone).
2. **Why we need it here:** D1 lists the columns, not their types; 2.2 decides them. Token counts and costs get summed in 2.9 and in Phase 8 (cost per qualified lead), so the types decide whether those sums come out right. Times get compared between your PC, CI and a cloud server in another time zone (4.15).
4. **Web dev comparison:** like TypeScript types on each field, except the database enforces them on every write. JavaScript's `number` is a floating-point double, which is why `0.1 + 0.2` prints `0.30000000000000004`.

#### #52 Constraints: NOT NULL, CHECK, DEFAULT
1. **What it is:** rules the database enforces on every insert and update, whichever program writes. `NOT NULL`: the column must have a value. `CHECK (condition)`: the row is refused unless the condition is true. `DEFAULT`: the value used when an INSERT leaves the column out. `UNIQUE` and foreign keys are constraints too.
2. **Why we need it here:** the API (2.4), a background job (4.11) and the dashboard (Phase 8) will all write these tables. A rule in one program's code protects only that program; a constraint protects the table. The check tests that empty required fields, and a role of `'system'`, are refused.
4. **Web dev comparison:** like pydantic validation in `schemas.py` (#21) or zod in an API, but at the last layer: even a bug or a hand-typed INSERT can't save bad data.

#### #53 Ids made by the database: identity columns and UUID defaults
1. **What it is:** a column can get its value from the database when an INSERT leaves it out. For increasing numbers, PostgreSQL has identity columns (`GENERATED ... AS IDENTITY`, the SQL-standard way) and the older `serial` shorthand; both use a counter called a sequence. For random UUIDs, a `DEFAULT` that calls `gen_random_uuid()`, built in since PostgreSQL 13. `INSERT ... RETURNING id` hands back the value the database made.
2. **Why we need it here:** D2 chose random UUIDs for conversations and increasing numbers for messages. The check inserts rows without ids and expects the database to fill them in, so two API requests arriving at the same moment can never pick the same id.
4. **Web dev comparison:** like MongoDB creating `_id` for you, or `crypto.randomUUID()` in Node, but done by the database at insert time.

#### #54 What happens to children when a parent is deleted (`ON DELETE`)
1. **What it is:** a foreign key (#37) can say what happens to child rows when their parent row is deleted: refuse the delete while children exist (`NO ACTION` or `RESTRICT`; `NO ACTION` is the default), delete the children too (`CASCADE`), or empty the link (`SET NULL`).
2. **Why we need it here:** a conversation has messages and LLM calls, and an LLM call may point at a message. Step 11.8 adds a delete path for data privacy (a visitor asks to be forgotten), and Phase 7 deletes test organizations. Your choice decides whether one DELETE removes a whole chat, or the code must delete the children first.
4. **Web dev comparison:** like deleting a folder that still has files: Windows either refuses or deletes everything inside. MongoDB has no foreign keys at all, so orphaned documents happen silently.

#### #55 Indexes
1. **What it is:** a sorted lookup structure (a B-tree by default) that the database keeps next to a table. A query that filters or sorts by an indexed column jumps to the matching rows instead of reading every row. Primary keys and UNIQUE columns get one automatically. Each index makes every insert a little slower and takes disk space.
2. **Why we need it here:** the API's most frequent query from 2.4 on is "the messages of conversation X, in order", and 2.9 and Phase 8 sum costs per conversation. PostgreSQL doesn't index a foreign key column for you. You decide which columns get one.
4. **Web dev comparison:** a JavaScript `Map` keyed by id instead of `array.filter()` over everything; or the index at the back of a book.

#### #56 A migration inside one transaction (transactional DDL)
1. **What it is:** a transaction groups statements so that all of them succeed or none do (`BEGIN` ... `COMMIT`, or `ROLLBACK` to undo). In PostgreSQL, schema changes (DDL: `CREATE TABLE`, `ALTER TABLE`) are transactional too. That's rare: MySQL commits after each one. So a migration can run inside one transaction and fail cleanly, with nothing half-created.
2. **Why we need it here:** the check runs your migration inside a transaction and rolls back at the end, so you can run it again after every edit without dropping tables. The migration tool in 2.3 will wrap each file the same way. That's why your file must not contain its own BEGIN or COMMIT.
3. **How it works in our code:** `apps/api/tests/sql/001_check.sql:18` opens the transaction; `:34` remembers its id; `:37` runs your file; `:40-46` fail if your file ended the transaction; `:262` rolls everything back. If a check fails, `ON_ERROR_STOP` (`:15`) stops psql, the connection closes, and PostgreSQL rolls back by itself.
4. **Web dev comparison:** like a transaction around "create the order + reduce the stock" in an API handler: both or neither.
5. **Common mistake, or a question to test yourself:** a migration that fails half way on MySQL leaves the schema half-changed; on PostgreSQL it doesn't. Some statements can't run inside a transaction at all, such as `CREATE INDEX CONCURRENTLY` (used on big live tables), and migration tools let you mark those files. Test yourself: "What does ACID mean?" (This is the A, atomicity.)

#### #57 Testing a schema by its behaviour, with SQLSTATE codes
1. **What it is:** instead of reading the schema, the check does what the app will do: inserts that must work, and inserts that must be refused. Every PostgreSQL error carries a five-character SQLSTATE code that says what kind of error it is: `23502` a NOT NULL broken, `23503` a foreign key broken, `23514` a CHECK broken, `22P02` a value that isn't valid for its type (for example, an enum).
2. **Why we need it here:** there's no Node database code until 2.3, so the 2.2 failing test is a psql script. Testing behaviour leaves the choices to you: a role rule written as a CHECK, an enum type or a lookup table all pass, because each one refuses `'system'`.
3. **How it works in our code:** `001_check.sql:118-132` defines `pg_temp.must_be_refused`. It runs one statement and passes only if the database refuses it with one of the expected codes; any other error is reported with its message. Checks 6 and 8 (`:174-195`, `:223-260`) use it 15 times. Checks 4, 5 and 7 insert rows that must work.
4. **Web dev comparison:** like a supertest API test: send a bad request and expect 400, send a good one and expect 201, without reading the route's code.
5. **Common mistake, or a question to test yourself:** counting every error as "refused", so a typo in a column name looks like a passing test. The helper accepts only the expected codes. In 2.3 the same codes become HTTP answers (for example, `23503` on a message insert means the conversation doesn't exist: 404). Test yourself: "How do you test a migration?" (Run it on a real database of the same version, in CI too, then check the constraints with real inserts.)

## 3. Manual tasks for you

**Setup (once, on your PC)**
- `git fetch`, then `git checkout session/2026-12-05`.
- Optional but tidy: merge the 3 Dec pull request first (https://github.com/AviPatel6633/ai-web-lead-manager/compare/main...session/2026-12-03).

**Block 1: 2.1 PostgreSQL in Docker (REVIEW ONLY)**
1. **Docker Desktop**, if it isn't installed yet: install it from https://docs.docker.com/desktop/setup/install/windows-install/ with the WSL 2 option. If it asks, let it install WSL and restart. Start Docker Desktop and wait until it says the engine is running. Check in PowerShell: `docker version` and `docker compose version` both answer.
2. Read the summary, concepts #44-#50 and the diff (section 4).
3. From the repo root: `docker compose up -d`. The first time it downloads the image (a few hundred MB).
4. `docker compose ps`: `postgres` shows `Up ... (healthy)`. If it says `starting`, wait a few seconds and run it again.
5. `docker compose exec postgres psql -U leadmanager -d leadmanager`, then type `select version();`: you should see `PostgreSQL 18.`... Then `\q`.
6. **Volume experiment (D9):** in psql, `create table ping (x int); insert into ping values (1);` then `\q`. Run `docker compose down`, then `docker compose up -d`, then psql again: `select * from ping;` still shows 1. Now `\q`, `docker compose down -v`, `docker compose up -d`, psql: `select * from ping;` says the table doesn't exist. The volume was deleted. (This also leaves the database empty for block 2.)
7. **Localhost only:** `docker compose port postgres 5432` prints `127.0.0.1:5432`.
8. Approve, or tell me what to change.

**Block 2: 2.2 the first migration (I CODE)**
1. Read #51-#55 (parts 1, 2, 4) and #56-#57 (all five).
2. **Run the failing check first:** `docker compose exec postgres psql -U leadmanager -d leadmanager -f /checks/001_check.sql`. It stops at `FAIL 2: missing table(s): conversations, messages, llm_calls`. That's the test you'll turn green.
3. Write `apps/api/migrations/001_create_chat_tables.sql`, below the header I wrote. The header lists what the check expects and what's yours to decide. Work table by table, and run the check after each one: it stops at the first failure and says what's wrong.
4. Stuck? Ask "hint for <the thing>". Hints come one level at a time: (a) what it must do, (b) which SQL feature or docs page to use, (c) the steps in plain English, never code.
5. When all 8 checks pass: commit the file on this branch, push, and say **"review my migration"**. I point to the line and say what's wrong and why. The review covers what the check can't: column types, delete rules, indexes, and how you handled `summary_through`.
6. Once the review finds nothing more, I give parts 3 and 5 of #51-#55, pointing at your lines.

If the check ever says `FAIL 0` or `FAIL 1`, something saved your tables for good (a BEGIN/COMMIT in the file, or running the migration file directly). Reset with `docker compose down -v` and `docker compose up -d`, then run the check again.

**Optional, not planned today:** still owed for Phase 1: the blank-file rebuild (~1 h), bug hunt (30-45 min) and 5-minute explain-back. Python exercises are meant to be twice a week, and the last one was on 31 Oct: say "give me a Python exercise" on your phone any time. The Phase 0 spend-limit check is also still open (2 minutes in the Claude Console).

## 4. Code changes from Claude
All on `session/2026-12-05`.

**2.1 summary (5 lines)**
1. New `docker-compose.yml`: one service, the official `postgres:18` image (major version pinned), with the dev user, password and database `leadmanager` (D8).
2. Port 5432 is published on `127.0.0.1` only; a `pg_isready` healthcheck makes `docker compose ps` show when it's ready.
3. The data lives in the named volume `pgdata`, mounted at `/var/lib/postgresql` (the PostgreSQL 18 layout); `down` keeps it and `down -v` deletes it (D9).
4. Two read-only bind mounts, `/migrations` and `/checks`, let psql in the container run the 2.2 migration and its check.
5. README: Docker Desktop requirement, a "Database (Phase 2)" section and two troubleshooting rows. `CLAUDE.md`: the current state and the database commands.

Not in 2.1: `DATABASE_URL` in `apps/api/.env` (D10) arrives with the database layer in 2.3, when the API first connects.

**2.2 setup (not your part)**
- `apps/api/migrations/001_create_chat_tables.sql`: a header only. It says what the check expects, what's yours to decide, and the rules for migration files. No SQL.
- `apps/api/tests/sql/001_check.sql`: the failing check, 8 checks in one transaction that is rolled back at the end (#56, #57).

**Files**
- `docker-compose.yml` (new)
- `README.md`
- `CLAUDE.md`
- `apps/api/migrations/001_create_chat_tables.sql` (new, header only)
- `apps/api/tests/sql/001_check.sql` (new)
- `docs/Session-Plan.md` and `docs/sessions/2026-12-05.md` (this plan)

**What I could test here:** `docker compose config` accepts the compose file. I ran the check against PostgreSQL 16 in my workspace: on the empty stub it stops at `FAIL 2`; on a schema I wrote only to test the check (kept out of the repo and deleted), all 8 checks pass and the database is left empty. It also catches each mistake I tried: a role that accepts anything, a missing foreign key, a required field without NOT NULL, UUID message ids, a summary that can't be empty, a COMMIT inside the file, and tables left over from an earlier run. I couldn't start the `postgres:18` container here (no Docker engine or internet in my workspace), so block 1 is the first real run.

**The diff (2.1)**
````diff
--- a/CLAUDE.md
+++ b/CLAUDE.md
@@ -30,7 +30,7 @@ AI Web Lead Manager: a lead qualification SaaS. A chatbot on a website talks to
 
 ## Current state
 
-Phase 1 is done (2026-12-02); Phase 2 (saved conversations) is designed in `docs/Phase-2-Design.md`. `services/ai` has a FastAPI skeleton. `apps/api` has an Express 5 + TypeScript scaffold that proxies `/api/chat` to the AI service. `apps/web` has a React 19 + Vite + TypeScript chat page; in dev, Vite proxies `/api` to `apps/api` (target `VITE_API_URL`, default `http://localhost:4000`), so no CORS is needed. When a service gets new tooling (`package.json`, `pyproject.toml`, etc.), add its real commands to this file, including how to run a single test.
+Phase 1 is done (2026-12-02); Phase 2 (saved conversations) is designed in `docs/Phase-2-Design.md`. PostgreSQL 18 runs in Docker (`docker-compose.yml`, step 2.1); no app uses it until 2.3 and 2.4. SQL migrations go in `apps/api/migrations/` (numbered files, no BEGIN/COMMIT inside); until 2.3 adds `npm run migrate`, they are checked with the psql scripts in `apps/api/tests/sql/`. `services/ai` has a FastAPI skeleton. `apps/api` has an Express 5 + TypeScript scaffold that proxies `/api/chat` to the AI service. `apps/web` has a React 19 + Vite + TypeScript chat page; in dev, Vite proxies `/api` to `apps/api` (target `VITE_API_URL`, default `http://localhost:4000`), so no CORS is needed. When a service gets new tooling (`package.json`, `pyproject.toml`, etc.), add its real commands to this file, including how to run a single test.
 
 A copy of the roadmap is in `docs/Roadmap.md`; the decision log (Decisions.md) lives only in the Claude project. `docs/` is also for architecture notes, API contracts and decision records as they're written.
 
@@ -110,6 +110,18 @@ npm run build
 
 `npm run dev` serves the chat page on http://localhost:5173 (needs the API and AI service running for real replies). `npm test` runs Vitest + Testing Library in jsdom with a stubbed `fetch`. `npm run build` typechecks and writes `dist/`.
 
+Database (run from the repo root; needs Docker Desktop running):
+
+```cmd
+docker compose up -d
+docker compose ps
+docker compose exec postgres psql -U leadmanager -d leadmanager
+docker compose exec postgres psql -U leadmanager -d leadmanager -f /checks/001_check.sql
+docker compose down
+```
+
+`up -d` starts PostgreSQL 18 in the background on `127.0.0.1:5432`; `ps` should show it `(healthy)`. The third opens a SQL prompt. The fourth checks migration 001 (step 2.2): it runs the migration in a transaction, tests it, and rolls back. `apps/api/migrations` and `apps/api/tests/sql` are mounted read-only in the container as `/migrations` and `/checks`. `down` stops it and keeps the data; `down -v` also deletes the data.
+
 CI (`.github/workflows/ci.yml`) runs on every push, one job per service: `services/ai` runs `ruff check .` and `pytest`; `apps/api` runs `npm ci`, `npm run typecheck` and `npm test`; `apps/web` runs the same plus `npm run build`. It needs no secrets. Results are in the repo's Actions tab.
 
 ## Conventions
--- a/README.md
+++ b/README.md
@@ -26,6 +26,7 @@ Request flow: `web (5173) → api (4000) → ai (8000) → Claude`. Only `servic
 - Windows with PowerShell (the commands below are PowerShell)
 - Git, Node.js 24 LTS, Python 3.14 (3.11 also works)
 - A Claude API key from the [Claude Console](https://console.anthropic.com/)
+- From Phase 2: [Docker Desktop](https://docs.docker.com/desktop/setup/install/windows-install/) (WSL 2 backend), which runs PostgreSQL
 
 ## One-time setup
 
@@ -113,6 +114,29 @@ cd apps\api; npm test; cd ..\..
 cd apps\web; npm test; cd ..\..
 ```
 
+## Database (Phase 2)
+
+PostgreSQL 18 runs in Docker; the three apps still run as above. Start Docker Desktop first, then from the repo root:
+
+```powershell
+docker compose up -d
+docker compose ps
+```
+
+It's ready when `docker compose ps` shows the `postgres` service as `Up ... (healthy)`. To open a SQL prompt inside it (`\q` quits):
+
+```powershell
+docker compose exec postgres psql -U leadmanager -d leadmanager
+```
+
+| Command | What it does |
+|---|---|
+| `docker compose down` | Stops it. The data stays in the `pgdata` volume. |
+| `docker compose up -d` | Starts it again with the same data. |
+| `docker compose down -v` | Stops it **and deletes all its data** (a full reset). |
+
+The database user and password are in `docker-compose.yml`. They are for your PC only: the port listens on `127.0.0.1`, so nothing else on your network can reach it. The apps start using the database in steps 2.3 and 2.4.
+
 ## Troubleshooting
 
 | What you see | Cause | Fix |
@@ -123,5 +147,7 @@ cd apps\web; npm test; cd ..\..
 | `uvicorn` not found, or `No module named 'app'` | Wrong folder or wrong virtualenv. | `cd services\ai` and activate **its** `.venv`. `(Get-Command python).Source` should end in `services\ai\.venv\Scripts\python.exe`. |
 | API exits with `AI_SERVICE_URL must be a full URL` | `AI_SERVICE_URL` in `apps\api\.env` has no `http://`. | Use `AI_SERVICE_URL=http://localhost:8000`. |
 | Port already in use | Another program, or an old copy of the service, holds 8000, 4000 or 5173. | Close the old terminal, or change the port: uvicorn `--port` + `AI_SERVICE_URL` in `apps\api\.env`, or `API_PORT` + `VITE_API_URL` in `apps\web\.env`. |
+| `docker compose`: `error during connect` or `dockerDesktopLinuxEngine: The system cannot find the file specified` | Docker Desktop isn't running. | Start Docker Desktop, wait until it says the engine is running, then run the command again. |
+| `docker compose up`: `ports are not available` or `port is already allocated` for 5432 | Another PostgreSQL already uses port 5432, often one installed directly on Windows. | Stop that PostgreSQL (Windows Services), or change the left-hand port in `docker-compose.yml` to `127.0.0.1:5433:5432`. |
 
 More commands (single tests, typecheck, build) are in [CLAUDE.md](CLAUDE.md). The build plan is in [docs/Roadmap.md](docs/Roadmap.md).
--- /dev/null
+++ b/docker-compose.yml
@@ -0,0 +1,42 @@
+# Local PostgreSQL for development (Roadmap step 2.1, design D8 and D9).
+# Only the database runs in Docker in Phase 2. The three apps still run as in Phase 1.
+#
+#   docker compose up -d      start it in the background
+#   docker compose ps         is it running, and is it "healthy"?
+#   docker compose down       stop it; the data stays in the pgdata volume
+#   docker compose down -v    stop it AND delete the data (a full reset)
+#
+# The user and password below are for this PC only (D8): the port is bound to
+# 127.0.0.1, so nothing else on your network can reach it, and it holds test data.
+
+services:
+  postgres:
+    # Major version pinned. `docker compose pull` brings bug-fix releases (18.x), never 19.
+    image: postgres:18
+    environment:
+      # Read by the image only when it creates a new, empty database (first start).
+      POSTGRES_USER: leadmanager
+      POSTGRES_PASSWORD: leadmanager_dev
+      POSTGRES_DB: leadmanager
+    ports:
+      # your PC's 127.0.0.1:5432 -> the container's 5432. Without "127.0.0.1:",
+      # Docker would listen on every network interface of your PC.
+      - "127.0.0.1:5432:5432"
+    volumes:
+      # From PostgreSQL 18 the image keeps its data in /var/lib/postgresql/18/docker,
+      # so the volume goes one level up, at /var/lib/postgresql (older guides say .../data).
+      - pgdata:/var/lib/postgresql
+      # Read-only views of our SQL files, so psql inside the container can run them
+      # (step 2.2) until `npm run migrate` arrives in step 2.3.
+      - ./apps/api/migrations:/migrations:ro
+      - ./apps/api/tests/sql:/checks:ro
+    healthcheck:
+      # "healthy" once Postgres accepts connections, not just once the container runs.
+      test: ["CMD-SHELL", "pg_isready -U leadmanager -d leadmanager"]
+      interval: 5s
+      timeout: 3s
+      retries: 10
+      start_period: 10s
+
+volumes:
+  pgdata:
````

## 5. Definition of done
- **2.1:** `docker compose ps` shows `postgres` as `(healthy)`; psql shows PostgreSQL 18.x; the volume experiment showed data surviving `down` and `up` and gone after `down -v`; `docker compose port` shows `127.0.0.1:5432`; you approved the diff.
- **2.2:** all 8 checks pass; `001_create_chat_tables.sql` is committed and pushed on this branch; my review finds nothing more; I've given parts 3 and 5 of #51-#55.
- **Then say "finish session" in Claude Code on your PC.** It ticks 2.1 and 2.2 in the Roadmap, adds #44-#57 to the concept list, writes the Progress-Log entry and "How it went", sets this plan to "Status: finished", rebuilds and publishes the progress page, and pushes. Then you merge the pull request. Push nothing more to this branch after the merge (on 3 Dec a late commit missed PR #13).

Next after this: 2.3 **CLAUDE CODES**, the database access layer and migration tool in `apps/api` (D10, D11). Your 001 then runs through `npm run migrate` instead of the check script.

## 6. Time estimate
| Block | What | Time |
|---|---|---|
| 1 | 2.1: install Docker Desktop if needed (20-30 min), read the summary, seven concepts and the diff, start it, volume experiment | about 60 min (about 35 if Docker is already installed) |
| 2 | 2.2: read seven concepts, write the three tables with the check, review and fixes | about 90 min |
| | Total | about 2.5 h |

If you only have about an hour, do block 1 alone: it ends with PostgreSQL running and 2.1 approved. 2.2 then moves to the next session.
