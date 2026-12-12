# Progress log

One entry per session, newest at the bottom. The scheduled runs read it to check whether the last session is finished (Learning-Path.md, Scheduled sessions).

## Entry format (from 2026-12-01)
"Finish session" adds one dated entry per session, in this shape:

```
### <date> · session/<date>
- **Steps done:** <step> done · <step> partial (left: …)
- **Concepts learned:** the new ones, with their concept-list numbers
- **I wrote:** the files and functions I wrote myself (I CODE parts, design docs, notes)
- **Claude wrote:** the files Claude wrote or changed (CLAUDE CODES and REVIEW ONLY parts)
- **Open doubts:** what's still unclear to me, in my words, or "none"
- **Next step:** the next Roadmap step and its mode
```

A step counts as finished only when its entry marks it "done". Entries before 2026-12-01 use the earlier format.

## Entries
- **2026-10-31 · Phase 1, step 1.8 done** (token/cost/latency logging; bea142a, merged into `main` with PR #2 as 46003c0)
  1. `response.usage` gives `input_tokens`/`output_tokens`; the API counts them, not us. "Hi" cost ~208 input tokens because the ~180-token system prompt is sent on every call.
  2. The LLM is stateless: every turn re-sends the whole history, so input cost grows each turn.
  3. Cost = tokens × price per 1M; output is 5× input on Haiku 5.5 ($0.10 / $0.50). One "Hi" ≈ $0.00005.
  4. Latency with `time.perf_counter()` (not `time.time()`), seconds × 1000 = ms; it measures what the user waited (network, queue, retries), not model speed.
  5. Logging style: `%s` placeholders not f-strings, INFO not WARNING for normal events, log before anything that can `raise`; tag calls with `task` and pass it as a keyword argument.
- **2026-11-01 · Phase 1, step 1.9 done** (model by task from a config map; merged in PR #3)
  1. Callers name the task (`"chat"`), config picks the model: `llm_models_by_task` in `config.py`, looked up by `model_for_task` in `llm.py`. Changing a task's model is now one line of config (or `.env` as JSON).
  2. Unknown task → fall back to `LLM_MODEL` + WARNING (a typo can't 503 the visitor); the risk is a silent wrong model, so the warning names the task and the fallback.
  3. Mutable defaults: `={}` is created once and shared; pydantic `Field(default_factory=lambda: {...})` makes a new dict per instance.
  4. Logging uses `%s`/`%r` + args (`%r` shows quotes, so empty or odd keys are visible); exceptions use f-strings because they don't format args.
  5. Removing a constructor arg can pass startup and crash on the first request (`Depends` builds the client lazily); `monkeypatch` + `caplog` test config lookups and log lines without leaking state.
- **2026-11-02 · Phase 1, step 1.10 done** (retry + backoff + timeout; merged in PR #5)
  1. Temporary errors (connection/timeout, 408, 409, 429, 5xx) are worth a retry; permanent ones (400, 401, 403, 404) are not. `is_retryable` checks the class with `isinstance`, then the number with `status_code`.
  2. Exponential backoff doubles the wait (0.5, 1, 2 … capped at 8s); jitter (`random.uniform(0.5, 1.0)`) spreads clients out. Linear (`0.5 * attempt`) is not exponential.
  3. The SDK already retries (default 2) and waits up to 10 minutes; we set `max_retries=0` and `timeout=20` so our loop is the only one and it shows in the logs.
  4. Bare `raise` re-raises the original error so `generate` still maps it to 502/503; `await asyncio.sleep` pauses one request, `time.sleep` freezes the server.
  5. Worst case ≈ 61s per `/chat`; we ignore `retry-after`, and retries are only safe because chat has no side effects (idempotency).
- **2026-11-02 · Phase 1, steps 1.11–1.14 done (`[cc]` plumbing, light routine)**: Express API proxy (PR #6), React chat page (PR #7), per-service `.env` files (1.13) and friendly errors (1.14), merged in PR #8; README run guide on `main` (8ed38b9). Takeaways: timeouts get longer at each layer (AI ~61 s < API 65 s < browser 70 s); visitors see friendly text while the technical reason goes to logs; `except` order matters for child classes (`APITimeoutError` before `APIConnectionError`).
- **2026-11-12 · Switched to learning mode v3** (three tiers, Decision #32). v2 was too slow for 8 hours a week. Deployment learning moved to after the build (Decision #33). Phase 2 steps labelled with tiers in the Roadmap.
- **2026-11-23 · Small fix from the 1.10 review done (T2)**: the retry WARNING in `_create_with_retries` now names the task, so once Phase 4 adds more tasks the logs show which one is retrying. Phase 1 is still at step 1.15 (demo).
- **2026-12-01 · Switched to three modes** (Decision #34): I CODE, CLAUDE CODES, REVIEW ONLY, and every remaining Roadmap step has one. Timeline section removed (Decision #35). Old HTML Build Map pages, the old timeline page and the duplicate v2 Learning-Path copy deleted.
- **2026-12-01 · Concept rule** (Decision #36): every new concept gets a five-part explanation in every mode, REVIEW ONLY included. Concept list added with the 34 concepts Phase 1 already uses (17 explained in the old format, 17 not yet).
- **2026-12-01 · Prepare-ahead rule** (Decision #37): Claude may prepare a future step on its own `prep/` branch only when everything it needs is done, never the I CODE parts. Dependency map for every remaining step added to the Roadmap.
- **2026-12-01 · "Prepare session" command** (Decision #38): saying "prepare session" with my hours gives today's plan: goal and steps with modes, concepts explained in five parts, my manual tasks, Claude's code changes, definition of done and a time estimate.
- **2026-12-01 · Scheduled sessions** (Decision #39): two scheduled tasks prepare a plan before each session (weekdays 8:00 AM, weekends 2:00 AM, Asia/Kolkata) on a `session/<date>` branch; "finish session" closes a session; this progress log moved here from Learning-Path.

### 2026-12-02 · session/2026-12-02
- **Steps done:** walkthrough of `services/ai` done · 1.15 done (Phase 1 done)
- **Concepts learned:** 2 messages, roles and the system prompt · 8 the effort setting · 9 server-side fallback (not on Haiku) · 11 the provider behind a `Protocol` · 18 exception family tree and `except` order · 19 provider errors → 502/503/504 · 21 pydantic request validation · 22 settings from `.env` · 24 `Depends` and `lru_cache` · 26 testing with a fake LLM and fixtures
- **I wrote:** no code. Ran `pytest` on my PC; did experiments (a) first message from `assistant`, (b) `LLM_PROVIDER=openai`, (c) swapped `except` blocks in `llm.py`, and undid them; recorded the 3–5 min Phase 1 demo (clean start, real chat, usage log line, one hard problem). Demo link: not given at finish session yet
- **Claude wrote:** `docs/Session-Plan.md` and the readable notes doc only; no code changes
- **Open doubts:** none left. Asked in the notes doc and answered there: #9 fallback in simple terms (Haiku refusal → no retry → `LLMError` → 502; fallback only for non-Haiku models, so unused today) and #24 what `Depends` and `lru_cache` do
- **Next step:** 2.0 **I CODE** Phase 2 design doc (schema, history strategy, Docker setup). Still owed for Phase 1: blank-file rebuild, bug hunt, 5-minute explain-back (Per-phase log in Learning-Path)

### 2026-12-03 · session/2026-12-03
- **Steps done:** 2.0 done (I changed its mode from I CODE to CLAUDE CODES on 2026-12-05, to save time) · 2.8 done. Finished on 2026-12-05.
- **Concepts learned:** #28 the API proxy (now five-part) · #35 context window · #36 truncation vs rolling summarization · #37 relational modeling · #38 schema migrations · #39 Docker images and containers · #40 docker-compose and named volumes · #41 CI with a GitHub Actions workflow · #42 `npm ci`, the lockfile and caching · #43 linting with ruff
- **I wrote:** draft 1 of the design doc (goal, flow, stack choices, four risks, tests) in the 3 Dec notes comment thread; OK'd the Gen AI decisions G1–G4 (history budget 4,000 tokens; summarize only when over budget, ≤300 tokens keeping lead facts; Haiku 5.5 writes summaries; token counts exact for replies, characters ÷ 4 for visitor messages); approved the 2.8 CI diff. The ruff `F401` experiment wasn't reported.
- **Claude wrote:** `docs/Phase-2-Design.md` (from my draft 1, after the mode change), the review of draft 1, `.github/workflows/ci.yml`, ruff in `services/ai/pyproject.toml` and `requirements-dev.txt`, the `CLAUDE.md` commands, the session plan, `docs/sessions/` and the readable notes (with parts 3 and 5 of #35–#40)
- **Open doubts:** none raised. I didn't write the design decisions myself, so D1–D11 and G1–G4 go into the Phase 2 explain-back.
- **Next step:** 2.1 **REVIEW ONLY** Docker Desktop + `docker-compose` running PostgreSQL (design D8, D9). Still owed for Phase 1: blank-file rebuild, bug hunt, 5-minute explain-back

### 2026-12-05 · session/2026-12-05 (in progress; continued 2026-12-08)
- **Steps done:** 2.1 done · 2.2 done (I changed it from I CODE to CLAUDE CODES on 2026-12-05 after the first review) · 2.3 done · 2.4 partial (built 2026-12-08, CI green; left: my review and a run on my PC) · 2.7 partial (built 2026-12-08, CI green; left: my review and a run on my PC) · 2.5, 2.6, 2.9, 2.10 not started (setup and practice packs ready)
- **Concepts learned:** #44–#50 Docker for PostgreSQL (WSL 2, ports bound to localhost, pinned tags, first-start setup, healthchecks, bind mounts vs volumes, psql) · #51–#57 schema design (column types, constraints, database-made ids, `ON DELETE`, indexes, transactional DDL, testing a schema with SQLSTATE codes) · #58–#62 the database layer (pool, parameterized queries, transactions in code, the migration runner, throwaway test databases) · #63–#66 saving chats (database as source of truth, save first and no double save, token counts per message, one row per LLM call) · #67–#69 saved chats in the page (localStorage, unguessable ids, loading on page open) · #74 graceful degradation · #79 design docs with decision records · parts 1, 2, 4 only so far: #70–#73 (2.5, 2.6), #75–#78 (2.9)
- **I wrote:** the three tables in `apps/api/migrations/001_create_chat_tables.sql` (587ee6b, all 8 checks passed); Claude wrote the review fixes (51ecda9): the four indexes, the `summary_through` reference, `cost_usd numeric(14, 10)`, identity ids, the `task` and `model` rules and the comments
- **Claude wrote:** `docker-compose.yml` (2.1); `apps/api/src/db/` and `src/migrate.ts`, the startup check and `tests/db/` (2.3); `apps/api/src/chat/`, the AI service's usage reporting and the page's new request (2.4); the GET route, `apps/web/src/storage.ts` and the saved-chats UI (2.7); the 2.5 and 2.6 stubs, wiring and xfail tests; `practice/phase-2/`; the docs and progress page
- **Open doubts:** none recorded yet. To confirm: P1–P4 in `docs/Phase-2-Design.md`
- **Next step:** review 2.4 and 2.7, then 2.5 **I CODE** (token budget), on my PC with `practice/phase-2/README.md`
