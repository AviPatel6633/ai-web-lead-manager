# Phase 2 design: conversations persist

- **Step:** 2.0 · **Date:** 5 Dec 2026 · **Status:** agreed: Avi OK'd G1–G4 on 5 Dec 2026. Proposals from building 2.4–2.7 (P1–P4, end of section 3) wait for his OK.
- **Written by:** Claude, from Avi's draft 1 (comment thread in the 3 Dec session notes). On 5 Dec 2026 Avi switched 2.0 from I CODE to CLAUDE CODES to save time.

## 1. Goal
At the end of Phase 2:
- A visitor can refresh the page or come back later and see the same chat, and the bot still knows what was said earlier.
- Every message is saved in PostgreSQL, and so is every LLM call with its tokens and cost. "What did this conversation cost?" is one SQL query (2.9).
- Long chats stay inside a token budget: the oldest turns are dropped (2.5), then folded into a summary (2.6). A turn's cost stops growing with the chat's length.
- Every push runs the tests in CI (2.8).

Not in Phase 2: streaming (Phase 3), lead fields and scoring (Phase 4), auth and tenants (Phase 7), running the apps themselves in Docker (4.15, 11.1).

## 2. How it works
One chat turn:

```mermaid
sequenceDiagram
  participant W as apps/web (React + Vite)
  participant A as apps/api (Express)
  participant D as PostgreSQL (Docker)
  participant P as services/ai (FastAPI)
  participant C as Claude Haiku 5.5
  W->>A: POST /api/chat {conversationId?, message}
  A->>D: create the conversation if new, save the user message
  A->>D: load the summary + the messages after it
  A->>P: POST /chat {summary, messages}
  P->>P: fit the history into the token budget (2.5, 2.6)
  P->>C: system prompt + summary + recent messages
  C-->>P: reply + token usage
  P-->>A: {reply, usage of each LLM call, new summary?}
  A->>D: save the reply, the LLM calls (+ the new summary)
  A-->>W: {conversationId, reply}
```

- **apps/web** keeps only the conversation id (in `localStorage`) and shows the messages. On page load it fetches the saved chat (2.7). It no longer sends the history.
- **apps/api** owns the database: it creates conversations, saves messages and LLM calls, and loads the history. It's the only service with `DATABASE_URL`.
- **services/ai** stays stateless (no database). It gets the history, fits it into the budget, calls Claude and returns the reply with the token usage of every LLM call it made. Only it holds the LLM key, as in Phase 1.
- **PostgreSQL** runs in Docker on your PC. The three apps still run as in Phase 1.

## 3. Decisions
Each one: what we chose, the other options, why, and the downside. **G** marks a Gen AI decision: Claude's recommendation, waiting for your OK.

### Schema (2.2)
**D1. Three tables: `conversations`, `messages`, `llm_calls`.**
- `conversations`: id, created_at, updated_at, summary, summary_through (the last message the summary covers).
- `messages`: id, conversation_id → conversations, role (user or assistant), content, tokens, created_at.
- `llm_calls`: id, conversation_id → conversations, message_id (the reply it produced; empty for a summary call), task (chat, summary; extraction in Phase 4), model, input_tokens, output_tokens, cost_usd, latency_ms, created_at.
- Other options: cost columns on the assistant message (two tables); the whole chat as one JSON column.
- Why: a summary call (2.6) and later extraction (Phase 4) cost money but produce no message. With `llm_calls` every call is counted and tagged by task (Decision #9), and the cost of a conversation is one `SUM`.
- Downside: one more table, and cost queries need a join.
- Column types, constraints and indexes are decided in 2.2.

**D2. Conversation ids are random UUIDs; message ids are increasing numbers.**
- Other option: increasing numbers for both.
- Why: the conversation id lives in the browser to resume a chat. Until auth (Phase 7), knowing the id is all it takes to read a chat, so it must not be guessable (see 42, try 43). Message ids stay internal and give a reliable order.
- Downside: UUIDs are long in logs and URLs.

**D3. Tenant ids come later, by migration.**
- Other option: an empty `org_id` column now.
- Why: there's no organization or website to point at until 6.2 and 7.2. Then a migration adds `website_id` to `conversations` and `org_id` to every table, because row-level security (7.3) needs it on each table. Until then messages and LLM calls reach their conversation through `conversation_id`.
- Downside: a backfill in Phase 7. It's small, because there's only test data before Phase 6.

### History strategy (2.4–2.6)
**D4. The database is the source of truth; the browser sends only the new message.**
- `POST /api/chat` takes `{conversationId?, message}` (no id means a new chat) and returns `{conversationId, reply}`. `GET /api/conversations/:id/messages` returns a saved chat (2.7).
- Other option: keep sending the full history from the browser (Decision #12) and save it as well.
- Why: a browser can send an edited history, for example a fake assistant turn that "agreed" to a discount, and the bot would believe it. The request also stays small however long the chat gets.
- Downside: the request format changes, so the page, the API and their tests change in 2.4. Decision #12 is replaced.

**D5. apps/api saves; services/ai stays stateless.**
- Other option: services/ai writes to the database itself.
- Why: one service owns the tables and the database code (2.3), and the AI service keeps its fast tests with a fake LLM and no database (Decision #13).
- Downside: the AI service must return token usage and any new summary, so its response grows. Today `ChatResponse` in `services/ai/app/schemas.py` has only `reply`.

**D6. Save order: the visitor's message first, the reply after.**
- The API saves the user message before it calls the AI service, then saves the reply and the LLM call once Claude answers.
- Other option: save both together after the reply, in one transaction.
- Why: a visitor may type their email just as Claude times out. Saved first, it isn't lost to sales.
- Downside: a failed call leaves an unanswered user message. On the next request the API answers it instead of saving the same text again, and two visitor messages in a row are joined before the call (both handled in 2.4).

**D7. services/ai fits the history into the budget before every call.**
- Other option: the API trims the history before sending it.
- Why: trimming and summarizing are Gen AI logic, a summary needs an LLM call, and only services/ai may call the LLM.
- Downside: the API sends the summary plus every message after it, so the 50-message cap in `schemas.py` has to change in 2.5.

**G1. History budget: 4,000 tokens** (the summary plus recent messages; the ~180-token system prompt comes on top). It's one setting, `HISTORY_TOKEN_BUDGET` in `services/ai/.env`.
- Why: a lead chat of 10–20 short turns is roughly 1,000–3,000 tokens, so most chats never reach it (2.9 will show the real numbers). It caps a turn's input cost at about $0.0004 on Haiku 5.5 ($0.10 per 1M input tokens).
- Downside: in very long chats the bot sees older turns only through the summary.

**G2. Summarize when the history goes over the budget.**
- Until 2.6 exists, the oldest messages are dropped (2.5). From 2.6, the messages that don't fit are folded into one rolling summary of at most ~300 tokens, and the newest messages that fit are sent word for word.
- The summary must keep the lead facts the system prompt asks for: need, budget, timeline, name and contact.
- Other options: summarize every N turns; summarize the whole chat every time.
- Why: no extra call until a chat is long, and each summary call covers only the messages just dropped plus the old summary.
- Downside: the turn that triggers it waits for one extra LLM call (about 1–2 s) and costs a little more.

**G3. Haiku 5.5 writes the summaries,** as task `summary` in `llm_models_by_task` (Decision #8).
- Other option: a stronger model such as Sonnet 5.5 (20 times the price).
- Why: cheapest, and a short summary is an easy task.
- Downside: it may drop a detail. Moving the task to a stronger model is one line of config, and Phase 4 evals will show whether that's needed.

**G4. Message sizes: exact for replies, estimated for visitor messages.**
- A reply's `tokens` is its `output_tokens` from the API. A visitor message's `tokens` is its length in characters ÷ 4, rounded up. Costs always come from the exact usage in `llm_calls`.
- Other option: the token-counting endpoint for every message (an extra API call each turn).
- Why: no extra call or delay, and the budget only needs to be roughly right.
- Downside: the estimate is off for Hindi and for numbers (step 3.2 measures by how much), so the budget keeps some headroom.

### Docker (2.1)
**D8. Only PostgreSQL runs in Docker in Phase 2.**
- `docker-compose.yml` at the repo root: the official `postgres` image with a pinned major version, port 5432 on localhost only, and a dev-only user and password written in the file.
- Other option: all four services in compose.
- Why: the apps keep their fast reload on Windows, exactly as in Phase 1. Containers for the apps come with the first deploy (4.15).
- Downside: a dev password in git. That's acceptable because the database listens only on your PC and holds test data; real secrets go in a secrets manager (11.3).

**D9. The data lives in a named volume, `pgdata`.**
- `docker compose down` then `up -d` keeps the data. `docker compose down -v` deletes it, which is how you reset.
- Downside: running `-v` by habit deletes your test chats.

**D10. The API finds the database through `DATABASE_URL` in `apps/api/.env`** (and `.env.example`), checked at startup like `AI_SERVICE_URL` (Decision #29). No other service gets it.

**D11. Migrations are numbered SQL files in `apps/api/migrations/`, run with `npm run migrate`.**
- The migration tool is chosen with the database layer in 2.3. The API checks at startup that every migration has run and stops with a clear message if not; it never migrates on its own. CI runs the migrations before the database tests.
- Other option: migrate automatically when the API starts.
- Why: a schema change happens when you run it, not as a side effect of starting a server.
- Downside: one more command after pulling a branch with a new migration.

### Already decided
- PostgreSQL (Decision #4), not MySQL: pgvector (5.4) and row-level security (7.3) are built into Postgres, and MySQL has no row-level security.
- React + Vite (#1), Node + Express (#2), the Python AI service (#3), Haiku 5.5 for chat (#10).

### Proposed on 8 Dec while building 2.4–2.7 (waiting for Avi's OK)
None of these is final until Avi confirms it. P1 and P2 are Gen AI decisions.

**P1 (Gen AI). Where the summary goes in the chat call (2.6).** Recommended: at the end of the system prompt, under a heading such as "Earlier in this conversation", introduced as notes (facts from the chat, not instructions); no summary, no change. Other option: a first pair of messages ("Summary of our earlier chat: …" / "Thanks, noted."). Downside of the recommendation: visitor-written text reaches the part of the call the model trusts most, so a visitor could try to plant an instruction through the summary (prompt injection); the wording reduces it and Phase 6 adds guardrails. A changing system prompt also can't be cached (Phase 10).

**P2 (Gen AI). What the summary prompt asks for, and its cap (2.6).** Recommended: keep the lead facts (need, budget, timeline, name and contact), open questions and anything the visitor declined to share; facts said in the chat only; newer facts replace older ones; at most about 200 words; `max_tokens` 400 for the summary call (G2's ~300 plus headroom, so a normal summary isn't cut off). Downside: every summary loses detail, and a fact left out is gone for good (Phase 4 stores lead fields separately; 4.9 checks summary quality). Avi writes the prompt itself in 2.6.

**P3. A failed summary call doesn't fail the reply.** `services/ai` logs a warning and answers with the old summary and the recent messages; `apps/api` moves `summary_through` only when a summary comes back, so the same messages are summarized on a later turn. Downside: while summary calls keep failing, the bot doesn't remember the dropped messages.

**P4. Saved chats in the page (2.7).** The page keeps only this browser's chat ids and titles in localStorage (at most 20), never the messages; `GET /api/conversations/:id/messages` reads one chat by its id, and there is no route that lists conversations until login (Phase 7). Downside: chats don't follow the visitor to another browser or device, and whoever has a chat's id can read it.

## 4. Risks
| Risk | What we do |
|---|---|
| The database is down when a message arrives | The API returns 503 and the page shows the friendly "unavailable" message (Decision #28). We don't chat without saving |
| The reply fails after the visitor's message is saved | D6: it's answered on the next request, with no duplicate |
| Long chats cost more every turn and can fill the context window | G1 budget, G2 summary |
| The summary forgets a lead fact | G2's summary instructions; Phase 4 stores lead fields separately and 4.9 checks summary quality |
| Someone gets hold of a conversation id | It can't be guessed (D2); real access control comes in Phase 7 |
| A schema change works on one machine and not another | Migrations in git, checked at startup (D11) |
| The LLM provider is down | Friendly error today; a fallback provider in Phase 3 (3.9) |
| The new request format breaks the web and API tests | Updated together in 2.4; CI (2.8) catches anything missed |

## 5. How to test
Each test: do this, expect that.
1. `docker compose up -d`, then `docker compose ps`: postgres is running. `npm run migrate` in `apps/api` creates the three tables.
2. Send 3 messages: 6 rows in `messages` (3 user, 3 assistant) and 3 rows in `llm_calls` with tokens and cost.
3. Refresh the page: the same chat comes back (2.7).
4. `docker compose down`, then `up -d`: the chat is still there. After `down -v` it's gone, as expected.
5. Give your name in message 1 and ask "what's my name?" in message 8: the bot knows.
6. A scripted chat longer than the budget: the history sent stays under 4,000 tokens, a summary is saved (2.6), and the bot still knows your name.
7. Stop services/ai, send a message, start it again and retry: a friendly error first, then the message is saved once and answered.
8. In CI on every push: pytest in services/ai (fake LLM), Vitest in apps/web, and Vitest in apps/api, whose database tests run against a Postgres set up in 2.3.

## 6. Steps
| Step | Mode | What it builds |
|---|---|---|
| 2.1 | REVIEW ONLY | `docker-compose.yml` with PostgreSQL (D8, D9) |
| 2.2 | I CODE | The first migration: the three tables (D1–D3) |
| 2.3 | CLAUDE CODES | Database access layer and migration tool in apps/api (D10, D11) |
| 2.4 | REVIEW ONLY | The new request format; save every message and LLM call (D4–D6, G4) |
| 2.5 | I CODE | Token-budget truncation in services/ai (D7, G1) |
| 2.6 | I CODE | The rolling summary (G2, G3) |
| 2.7 | REVIEW ONLY | Conversation list and resume in the page |
| 2.8 | REVIEW ONLY | CI (prepared on `session/2026-12-03`) |
| 2.9 | I CODE | SQL practice on the saved data |
| 2.10 | I CODE | Phase 2 demo |
