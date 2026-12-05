Date: 2026-12-03
Branch: session/2026-12-03
Steps: 2.0 (CLAUDE CODES, was I CODE), 2.8 (REVIEW ONLY)
Status: finished
Notes: https://claude.ai/artifact/4q1A4m5SkRyjsb5efr7xS7

# Session plan: 3 December 2026

## 1. Goal
Start Phase 2. Write the Phase 2 design doc, then review the CI that runs every service's tests on each push.

| Step | Mode | Why this mode |
|---|---|---|
| 2.0 Design doc: schema, history strategy, Docker setup | I CODE | Only you can write a design doc; I give hints and review, never the content |
| 2.8 GitHub Actions CI: tests + lint on every push | REVIEW ONLY | CI config is plumbing with nothing Gen AI in it. I wrote it; you review the summary and the diff |

Both steps need nothing unfinished (dependency map: 2.0 and 2.8 both have "—"). 2.1 (Docker + PostgreSQL) waits for 2.0. Phase 1 is done, so Phase 2 can start.

No fixed session length, so the plan comes in two blocks. Each ends at something complete.

## 2. Concepts for today

### Already explained: one-line reminders
| # | Concept | Why it matters today |
|---|---|---|
| 1 | The LLM is stateless: the full history goes with every call | It's why history grows each turn and Phase 2 needs a history strategy (2.0) |
| 4 | Input and output tokens, counted by the API | Phase 2 saves the token count of every message (2.2, 2.4) |
| 6 | Cost per call from tokens × price | Cost per conversation is the SQL practice in 2.9 |
| 22 | Settings from `.env` with pydantic-settings | CI has no `.env`, so the defaults in `config.py` are used (2.8) |
| 26 | Testing with a fake LLM and pytest fixtures | It's why CI needs no API key (2.8) |

Concept #30 (injecting `fetch`, Not yet) is also why the Node tests need no network in CI. It still gets its full explanation in 2.3, when we change `apps/api`.

### For 2.0 (I CODE): parts 1, 2 and 4 now
Parts 3 (in your doc, with line numbers) and 5 (common mistake or interview question) come after your doc passes review. Giving them now would give away the design.

#### #35 Context window
1. **What it is:** the most tokens one LLM call can hold: the system prompt, every message in the history, and the reply (`max_tokens`). A request over the limit is refused with an error. The limit differs per model; it's in each model's docs.
2. **Why we need it here:** Phase 2 saves chats and lets a visitor come back to one, so chats get longer. The LLM is stateless (#1), so every turn re-sends the whole history: input tokens and cost (#6) grow every turn, long before the hard limit is reached. Today the only guard is `schemas.py` (at most 50 messages of 4,000 characters), which is a request limit, not a strategy. Your design doc decides what gets sent once a chat is long.
4. **Web dev comparison:** like a request body limit (`express.json({ limit: "1mb" })` in `apps/api/src/app.ts:12`): too big and the request is refused. And like bundle size: every byte is paid again on every load.

#### #36 Conversation memory: truncation vs rolling summarization
1. **What it is:** two ways to keep a long chat inside a token budget. **Truncation** keeps only the newest turns whose tokens fit the budget and drops the oldest. **Rolling summarization** replaces older turns with a short summary written by an LLM, then sends the summary plus the recent turns.
2. **Why we need it here:** 2.5 builds truncation and 2.6 builds summarization; the design doc says how they fit together: the budget, which service applies it, and when summarization starts. In a sales chat, what the bot must never forget is a question your doc has to answer.
4. **Web dev comparison:** truncation is like a feed that shows only the latest N items, or log rotation. Summarization is like a rollup table: old raw rows replaced by a daily aggregate, recent rows kept as they are.

#### #37 Relational modeling: tables, keys, one-to-many
1. **What it is:** data lives in tables of rows and columns. Each row has a **primary key** (a unique id). A **foreign key** column in one table holds the primary key of a row in another table, which links them. **One-to-many**: one row in table A has many rows in table B that point back at it.
2. **Why we need it here:** 2.2 creates the tables for conversations and their messages (role, content, tokens, cost, timestamps, with room for tenant ids later). The design doc decides the tables and how they link. 2.9 (SQL practice) and Phase 8 (cost per qualified lead) query them.
4. **Web dev comparison:** like nested REST resources, `/conversations/:id/messages`, or a TypeScript type `Conversation { id; messages: Message[] }`. The difference is that in the database the child row stores its parent's id; the parent holds no array.

#### #38 Schema migrations
1. **What it is:** numbered files, kept in git, that each change the database schema by one step (create a table, add a column). A tool applies the ones that haven't run yet, in order, and records which ran in a table of its own.
2. **Why we need it here:** 2.2 says "migrations". The schema will change many times: leads in Phase 4, embeddings in Phase 5, tenant ids in Phase 7. Your PC, CI and the cloud host (4.15) must all reach the same schema by running the same files. The design doc says where migrations live and how they run; the library itself is chosen with the database layer in 2.3.
4. **Web dev comparison:** git commits for the database: a history of small changes that everyone replays in the same order. If you've used Prisma Migrate, knex or Sequelize migrations, it's the same idea.

#### #39 Docker images and containers
1. **What it is:** an **image** is a packaged, read-only snapshot of a program and everything it needs to run, for example the official `postgres` image. A **container** is a running copy of an image, isolated from your PC, with its own filesystem and ports. Many containers can run from one image.
2. **Why we need it here:** 2.1 runs PostgreSQL in Docker instead of installing it on Windows, so every machine gets the same version, and you can throw it away and start again without uninstalling anything. The design doc says what runs in Docker in Phase 2.
4. **Web dev comparison:** an image is like a published npm package version (fixed, reusable); a container is like a running `node` process started from it. Or a class and its objects.

#### #40 docker-compose and named volumes
1. **What it is:** docker-compose reads one YAML file that lists services (image, ports, environment variables, volumes) and starts them together with `docker compose up`. A **named volume** is storage managed by Docker outside the container, so the data survives when the container is removed and created again.
2. **Why we need it here:** 2.1 writes that file. The design doc says how saved chats survive a restart, and how a service finds the database (which variable, in which service's `.env`, given the rule that each service has its own).
4. **Web dev comparison:** compose is like `package.json` scripts plus a `.env`, but for whole programs: one command starts the stack with its config. A volume is like keeping uploads in a mounted folder or S3, not in the app's build folder that each deploy wipes.

#### #28 The API proxy: the browser never talks to the AI service or the LLM (owed, five parts)
This was "Not yet". Your design's flow starts from this hop, so it's explained now. It's existing code, so all five parts give nothing away.
1. **What it is:** `apps/api` receives the browser's chat request, forwards it to the AI service, and passes the answer back. The browser only ever talks to `apps/api`.
2. **Why we need it here:** Phase 2 puts the Node backend between the browser and the AI service in more ways than proxying. Only `services/ai` holds the LLM key (CLAUDE.md), and the browser never learns the AI service's address.
3. **How it works in our code:** `apps/api/src/app.ts:20-53` handles `POST /api/chat`. Line 26 forwards only `messages` from the body. Line 23 posts to `${config.aiServiceUrl}/chat` with a timeout (line 27, #29). Lines 29-38 turn a timeout into 504 and an unreachable service into 502. Line 52 passes the AI service's status and JSON back unchanged. In development, `apps/web/vite.config.ts:17-19` sends the browser's `/api` calls to it (#32).
4. **Web dev comparison:** a backend-for-frontend: the same pattern as hiding a third-party API key behind your own Express route.
5. **Common mistake or interview question:** forwarding the whole `req.body` passes on anything the browser invents; line 26 forwards only `messages`. Interview question: "Why not call the LLM from the browser?" (The key would be exposed, and you couldn't rate-limit, validate, log or control cost.)

### For 2.8 (REVIEW ONLY): all five parts

#### #41 CI with a GitHub Actions workflow
1. **What it is:** continuous integration means every push is checked automatically on a clean machine. GitHub Actions runs workflow files from `.github/workflows/`. An event (`on:`) starts a run. A run has **jobs** that run in parallel, each on a fresh virtual machine (a **runner**). Each job runs **steps** in order: a ready-made action (`uses:`) or a shell command (`run:`). Any failing step turns the run red.
2. **Why we need it here:** Phase 2 changes three services at once. CI proves the tests pass on a clean machine, not only on your PC, where a value in your local `.env` or a package installed by hand can hide a problem. It's also the base for 4.10 (evals in CI when a prompt changes) and 11.2 (CI/CD).
3. **How it works in our code:** `.github/workflows/ci.yml:6-8` runs on every push to any branch, and by hand from the Actions tab (`workflow_dispatch`). Lines 11-12 give the run's GitHub token read-only access. Three jobs: `ai` (15-31), `api` (33-49) and `web` (51-68), each on `ubuntu-latest` with a 10-minute limit and `working-directory` set to its service. In `ai`: check out (23), Python 3.14 (24-28), install (29), lint (30), test (31). In `api` and `web`: Node 24 (42-46, 60-64), `npm ci` (47, 65), typecheck (48, 66), tests (49, 67), and for `web` the production build (68). No secrets are needed: the fake LLM (#26) and the fake `fetch` (#30) replace the network, and the `config.py` defaults (#22) cover the missing `.env`.
4. **Web dev comparison:** like running `npm test && npm run build` before every deploy, except GitHub does it on a clean machine for every push, so "works on my machine" doesn't count.
5. **Common mistake or interview question:** "`push` or `pull_request` trigger?" `push` tests the branch as it is. `pull_request` tests the result of merging it into `main`, and is the one that runs for pull requests from forks. Here every branch is in our repo and a push run's result also shows on its pull request, so `push` is enough. A common mistake is giving workflows write access or secrets they don't need; lines 11-12 keep this one read-only.

#### #42 `npm ci`, the lockfile and dependency caching
1. **What it is:** `package-lock.json` records the exact version of every package, including sub-dependencies. `npm ci` deletes `node_modules` and installs exactly what the lockfile says, and it fails if the lockfile and `package.json` disagree; `npm install` may change the lockfile. A dependency cache keeps downloaded packages between runs, keyed by a hash of the lockfile, so unchanged dependencies are downloaded once.
2. **Why we need it here:** CI has to test the same versions you run. I checked that both lockfiles match their `package.json` today, so `npm ci` works. The cache makes later runs faster.
3. **How it works in our code:** `ci.yml:47` and `:65` run `npm ci`. `ci.yml:45-46` and `:63-64` cache npm downloads keyed by each app's lockfile. `ci.yml:27-28` caches pip downloads keyed by `services/ai/requirements*.txt`. Python has no lockfile here: the requirements use `>=`, so CI can install a newer FastAPI or `anthropic` than your PC has. That's a known gap; a lock tool can come later if it ever bites.
4. **Web dev comparison:** you know lockfiles from front-end work; the CI habit is `npm ci` instead of `npm install`.
5. **Common mistake or interview question:** using `npm install` in CI, so versions drift and a build that passed yesterday breaks today. Or editing `package.json` by hand without running `npm install`, so `npm ci` fails on the out-of-date lockfile. Interview question: "Why commit the lockfile?"

#### #43 Linting with ruff
1. **What it is:** a linter reads code without running it and reports likely bugs: an unused import, a name that doesn't exist, a variable used before it is set. ruff is a fast Python linter and formatter. Its rules come in families: `F` (pyflakes) for real errors, `E` for pycodestyle, `I` for import order, and many more.
2. **Why we need it here:** 2.8 asks for tests and lint. Lint catches mistakes that tests never reach, for example a mistyped name inside an error branch that no test runs, which would only fail in production.
3. **How it works in our code:** `services/ai/pyproject.toml:10-17` sets ruff's default rules (`E4`, `E7`, `E9`, `F`) and a line length of 120, written out so your PC and CI check the same things. `requirements-dev.txt:4` adds `ruff>=0.16`. `ci.yml:30` runs `ruff check .`. Today's code passes with no findings. I left out the format check (`ruff format --check`), which would reformat 5 files including the code you wrote in 1.8–1.10, and import sorting (`I`), which flags 3 files. Both are style, not bugs, and can be switched on later in a change of their own if you want them.
4. **Web dev comparison:** ESLint for Python. On the TypeScript side, `npm run typecheck` (`tsc --noEmit`) covers part of what a linter does; there's no ESLint in this repo yet.
5. **Common mistake or interview question:** switching on every rule at once on existing code, so the first run shows hundreds of style findings and people learn to ignore the linter. Start with error rules and add more on purpose. Interview question: "Linter, formatter, type checker: what's the difference?" (Linter: likely bugs and bad patterns. Formatter: layout only. Type checker: types fit together.)

## 3. Manual tasks for you

**Setup (once, on your PC)**
- `git checkout main`, `git pull`, then `git fetch` and `git checkout session/2026-12-03`.
- In `services\ai`, activate the venv and run `pip install -r requirements-dev.txt` (it adds ruff).

**Block 1: 2.0 Phase 2 design doc (I CODE)**
1. Read concepts #35-#40 and #28 above.
2. Write `docs/Phase-2-Design.md` on this branch: one page with the five parts of a design doc (Learning-Path, "Design doc + demo"): goal; how it works, with a diagram (a ```` ```mermaid ```` block renders on GitHub); main decisions and the alternatives you rejected; risks; how you'll test it.
3. It must answer these questions (hint level (a): what to cover, not the answers):
   - **Schema:** which tables; what one message row holds (2.2 lists role, content, tokens, cost, timestamps); how a message links to its conversation; what id the page uses to resume a chat; where tenant ids will fit later (Phase 7).
   - **History strategy:** after Phase 2, which copy of a chat is the source of truth, the browser's or the database's; which service saves messages; which service trims the history before Claude is called; the token budget idea; what happens when a chat outgrows it (2.5, then 2.6).
   - **Docker setup:** what runs in Docker in Phase 2; how saved data survives a restart; how the API finds the database (which variable, in which `.env`); how the schema gets created and changed (#38).
4. Mark the Gen AI decisions in your doc (the budget, when summarization starts, which model writes summaries). For each one, in the review I'll give my recommendation and its main downside and wait for your OK.
5. Commit it, then say "review my design doc". I point to the line and say what's missing or risky; I don't rewrite it. Once it passes, I give parts 3 and 5 of #35-#40.

**Block 2: 2.8 CI (REVIEW ONLY)**
1. Read the summary and concepts #41-#43, then the diff in section 4.
2. On GitHub, open the **Actions** tab and the **CI** run for `session/2026-12-03` (my push started it). All three jobs should be green.
3. In `services\ai`: run `ruff check .`. You should see "All checks passed!". Then add `import os` as the first line of `app/main.py` and run it again: you should get `F401` (unused import). Undo with `git checkout -- app/main.py`.
4. Optional: push that same change on a scratch branch to watch the `ai` job go red, then delete the scratch branch yourself.
5. Approve the change or tell me what to change.

**Optional, not planned today:** the Phase 1 extras are still owed (blank-file rebuild ~1 h, bug hunt 30-45 min, 5-minute explain-back). Say "explain-back" or "bug hunt" when you want one. The Phase 0 spend-limit check is also still open (2 minutes in the Claude Console).

## 4. Code changes from Claude
All on `session/2026-12-03`. Nothing for 2.0: design docs are never prepared, so there's no file waiting for you.

**2.8 summary (5 lines)**
1. New `.github/workflows/ci.yml`: on every push, three jobs run in parallel, one per service.
2. `services/ai`: `ruff check .` and `pytest` on Python 3.14.
3. `apps/api`: `npm ci`, typecheck and tests on Node 24; `apps/web`: the same plus `npm run build`.
4. ruff added to `requirements-dev.txt`, with ruff's default error rules in `pyproject.toml`; today's code passes.
5. `CLAUDE.md`: the `ruff check .` command and a CI paragraph. No secrets; the token is read-only.

**Files**
- `.github/workflows/ci.yml` (new)
- `services/ai/pyproject.toml`
- `services/ai/requirements-dev.txt`
- `CLAUDE.md`
- `docs/Session-Plan.md` (this plan)

**What I could test here:** `ruff check .` passes; the workflow YAML parses into the three jobs above; both lockfiles match their `package.json`. I couldn't run `pytest` or the npm tests in my workspace, because package installs are blocked there. The CI run on GitHub runs them all; I report its result in my message.

**The diff**
```diff
--- /dev/null
+++ b/.github/workflows/ci.yml
+# CI: lint, typecheck and test all three services on every push (Roadmap step 2.8).
+# The three jobs run in parallel, each on a fresh Ubuntu machine. No secrets are
+# needed: the tests use a fake LLM (services/ai) and a fake fetch (apps/api, apps/web).
+name: CI
+
+on:
+  push:
+  workflow_dispatch:
+
+# The workflow only reads the code, so its GitHub token gets read access only.
+permissions:
+  contents: read
+
+jobs:
+  ai:
+    name: services/ai (ruff + pytest)
+    runs-on: ubuntu-latest
+    timeout-minutes: 10
+    defaults:
+      run:
+        working-directory: services/ai
+    steps:
+      - uses: actions/checkout@v6
+      - uses: actions/setup-python@v6
+        with:
+          python-version: "3.14"
+          cache: pip
+          cache-dependency-path: services/ai/requirements*.txt
+      - run: pip install -r requirements-dev.txt
+      - run: ruff check .
+      - run: pytest
+
+  api:
+    name: apps/api (typecheck + tests)
+    runs-on: ubuntu-latest
+    timeout-minutes: 10
+    defaults:
+      run:
+        working-directory: apps/api
+    steps:
+      - uses: actions/checkout@v6
+      - uses: actions/setup-node@v6
+        with:
+          node-version: 24
+          cache: npm
+          cache-dependency-path: apps/api/package-lock.json
+      - run: npm ci
+      - run: npm run typecheck
+      - run: npm test
+
+  web:
+    name: apps/web (typecheck + tests + build)
+    runs-on: ubuntu-latest
+    timeout-minutes: 10
+    defaults:
+      run:
+        working-directory: apps/web
+    steps:
+      - uses: actions/checkout@v6
+      - uses: actions/setup-node@v6
+        with:
+          node-version: 24
+          cache: npm
+          cache-dependency-path: apps/web/package-lock.json
+      - run: npm ci
+      - run: npm run typecheck
+      - run: npm test
+      - run: npm run build
--- a/services/ai/pyproject.toml
+++ b/services/ai/pyproject.toml
@@ -6,3 +6,12 @@ requires-python = ">=3.11"
 [tool.pytest.ini_options]
 pythonpath = ["."]
 testpaths = ["tests"]
+
+[tool.ruff]
+line-length = 120
+
+[tool.ruff.lint]
+# Ruff's default rules, written out so your PC and CI check the same things:
+# F = pyflakes (unused imports and variables, undefined names), E4/E7/E9 = pycodestyle
+# errors (bad imports, statements, syntax). Style-only rules are left off.
+select = ["E4", "E7", "E9", "F"]
--- a/services/ai/requirements-dev.txt
+++ b/services/ai/requirements-dev.txt
@@ -1,3 +1,4 @@
 -r requirements.txt
 pytest>=8.3
 httpx>=0.28
+ruff>=0.16
--- a/CLAUDE.md
+++ b/CLAUDE.md
@@ -81,9 +81,10 @@ AI service (run from `services\ai` with the venv active):
 uvicorn app.main:app --reload --port 8000
 pytest
 pytest tests/test_health.py::test_health_returns_ok
+ruff check .
 ```
 
-The first runs the dev server, the second runs all tests, the third runs a single test.
+The first runs the dev server, the second runs all tests, the third runs a single test, the fourth lints (rules in `pyproject.toml`; `ruff check . --fix` fixes what it can).
@@ -109,6 +110,8 @@ npm run build
 `npm run dev` serves the chat page on http://localhost:5173 (...). `npm test` runs Vitest + Testing Library in jsdom with a stubbed `fetch`. `npm run build` typechecks and writes `dist/`.
 
+CI (`.github/workflows/ci.yml`) runs on every push, one job per service: `services/ai` runs `ruff check .` and `pytest`; `apps/api` runs `npm ci`, `npm run typecheck` and `npm test`; `apps/web` runs the same plus `npm run build`. It needs no secrets. Results are in the repo's Actions tab.
+
 ## Conventions
```

## 5. Definition of done
- **2.0:** `docs/Phase-2-Design.md` is committed on this branch. It has the five parts and answers the schema, history and Docker questions. My review finds nothing more, every Gen AI decision in it has my recommendation and your OK, and I've given parts 3 and 5 of #35-#40.
- **2.8:** the CI run on GitHub is green for all three jobs, you did the `F401` experiment, and you approved the diff.
- **Then say "finish session" in Claude Code on your PC.** It ticks 2.0 and 2.8 in the Roadmap, adds #35-#43 to the concept list and marks #28 as five-part, writes the Progress-Log entry, sets this plan to "Status: finished", rebuilds and publishes the progress page, and pushes. Then you merge the pull request. Push nothing more to this branch after the merge; on 3 Dec a late commit needed a second pull request (#12).

Next after this: 2.1 **REVIEW ONLY**, Docker Desktop + `docker-compose` running PostgreSQL, built from your design doc.

## 6. Time estimate
| Block | What | Time |
|---|---|---|
| 1 | 2.0: read seven concepts, write the design doc, review | about 80 min |
| 2 | 2.8: read the summary, concepts and diff; check the CI run; ruff experiment | about 35 min |
| | Total | about 2 h |

If you only have about 40 minutes, do block 2 alone: it ends with CI green and approved. Block 1 then moves to the next session, and finish session marks 2.0 as not started.
