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

## Decisions made while building

Defaults picked where the design left a choice; the owner can change any of them.

| # | Decision | Where |
|---|---|---|
| B0 | Phase 2 design's G1–G4 taken as written (4,000-token budget, summary when over budget, Haiku for summaries, chars/4 estimate) | 2.5, 2.6 |
| B0a | The summary goes into the chat call's system prompt under a "Summary of the earlier part" heading; summary calls are capped at 400 output tokens | 2.6 |

## What's next

Phase 3, step 3.0 (streaming and provider fallback design), then 3.1 onward.

## Questions for the owner

None yet.
