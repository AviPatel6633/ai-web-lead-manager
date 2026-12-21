# Build progress (build/complete-product)

The Roadmap built straight through, with the learning parts removed. Later sessions start here.

- **Branch:** `build/complete-product`, cut from `main` at c44856d (Phase 1 done, 2.0 design doc and 2.8 CI merged)
- **Never** merge into `main` without the owner's yes. `session/2026-12-05` stays untouched (its Phase 2 code was reused here, step by step).
- **Tests:** fake LLM everywhere; no real API key is used. Database tests run against PostgreSQL.
- **Design:** [System design](design/System-Design.md) · [Database design](design/Database-Design.md)

## Learning items removed

I CODE steps are written by Claude. Practice packs, per-phase rebuilds, bug hunts, explain-backs, Python exercises, session plans, daily session files and the progress page are not part of this branch. Steps that were only learning are listed as skipped below.

## Steps

| Step | Status | Commit / note |
|---|---|---|
| 0.x Console spend limit | Owner's to do | Set a monthly limit in the Claude Console before using a real key |
| 2.0 Design doc | Done on main | docs/Phase-2-Design.md |
| 2.1 PostgreSQL in Docker | Done | docker-compose.yml |
| 2.2 Chat tables migration | Done | migrations/001 |
| 2.3 Database layer + migration runner | Done | apps/api/src/db |
| 2.4 Save every message and LLM call | Done | new request format (D4–D6) |
| 2.5 Token-budget truncation | Done | services/ai/app/history.py |
| 2.6 Rolling summary | Done | services/ai/app/summary.py, SUMMARY_PROMPT |
| 2.7 Conversation list and resume | Done | apps/web |
| 2.8 CI | Done on main | .github/workflows/ci.yml |
| 2.9 SQL reports | Done | apps/api/src/reports, `npm run report` |
| 2.10 Phase 2 demo recording | Skipped (owner records demos) | |
| 3.0 Design doc | Done | docs/Phase-3-Design.md |
| 3.1 Sampling experiment | Script done; run on PC | `python -m experiments.sampling` (needs a key) |
| 3.2 Token counting experiment | Script done; run on PC | `python -m experiments.token_count` (needs a key, free endpoint) |
| 3.3 Streaming in services/ai | Done | POST /chat/stream (SSE) |
| 3.4 Stream through Express | Done | POST /api/chat/stream, migration 002 |
| 3.5 Streaming page + Stop | Done | apps/web |
| 3.6 Usage for streamed replies, errors mid-stream | Done | provider + time to first token saved; partial replies saved |
| 3.7 OpenAI provider | Done | providers/openai_compat.py |
| 3.8 Ollama provider | Done | same client, local base URL |
| 3.9 Fallback + circuit breaker | Done | providers/fallback.py |
| 3.10 Phase 3 demo | Skipped (owner records demos) | |

## Decisions made while building

Defaults picked where the design left a choice; the owner can change any of them.

| # | Decision | Where |
|---|---|---|
| B0 | Phase 2 design's G1–G4 taken as written (4,000-token budget, summary when over budget, Haiku for summaries, chars/4 estimate) | 2.5, 2.6 |
| B0a | The summary goes into the chat call's system prompt under a "Summary of the earlier part" heading; summary calls are capped at 400 output tokens | 2.6 |
| B1 | SSE over POST for streaming; events start, delta, done, error (+ meta from the API) | 3.3–3.5 |
| B2 | Second provider OpenAI (default model gpt-5-mini, price set in LLM_PRICES_PER_MTOK), third Ollama (llama3.2) | 3.7, 3.8 |
| B2a | Fallback only before the first token of a stream; breaker opens after 3 failures for 30 s | 3.9 |
| B2b | A stopped or failed stream saves the partial reply and an estimated LLM call (input tokens from `start`, output chars / 4) | 3.4 |

## What's next

Phase 4, step 4.0 (lead schema, scoring rules, eval plan).

## Questions for the owner

None yet.
