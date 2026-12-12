# Phase 2 practice packs

**New here? Start with [instructions.md](../../instructions.md)**: the whole of Phase 2 as small study sessions, in order.

Every Phase 2 step, set up so you can study and practise it from any browser that opens GitHub, and write your answers in any plain text editor (Notepad is fine). Nothing in this folder needs the project running.

Phase 2 goal: chats are saved, the model remembers earlier messages within a token budget, and tests run on every push.

## How to use a pack

1. Read the pack's README from top to bottom: the task, the new ideas, the worked example.
2. Write your answer in the starter file, or on paper.
3. Test it by hand with the pack's check table (inputs and the results you should get).
4. Stuck? Open hint (a). Try again. Then (b), then (c). Hints describe what to do in words; they never contain the code.
5. If you can run Python 3.10 or newer anywhere, `python starter.py` prints PASS or FAIL for every check. It needs nothing installed and no other file from this repo.
6. Want help from ChatGPT or Claude? Each pack has a prompt to copy. It asks for a hint, not the answer, so you still write the code yourself.
7. Write down what you learned, what confused you and any question for later in [MY-NOTES.md](MY-NOTES.md). You can edit it right on GitHub (the pencil icon) and commit it to this branch.

## The packs

| Step | Mode | Where to practise | State in the repo |
|---|---|---|---|
| 2.0 Design doc | CLAUDE CODES (was I CODE) | [2.0-design-doc](2.0-design-doc/README.md) | done: compare with `docs/Phase-2-Design.md` after you try |
| 2.1 PostgreSQL in Docker | REVIEW ONLY | [notes/2.1-docker.md](notes/2.1-docker.md) | done |
| 2.2 The chat tables | CLAUDE CODES (was I CODE) | [2.2-migration](2.2-migration/README.md) | done: compare with migration 001 after you try |
| 2.3 Database access layer | CLAUDE CODES | [notes/2.3-database-layer.md](notes/2.3-database-layer.md) | done |
| 2.4 Save every message | REVIEW ONLY | [notes/2.4-saving-messages.md](notes/2.4-saving-messages.md) | done |
| **2.5 Token budget** | **I CODE** | [2.5-token-budget](2.5-token-budget/README.md) | stubs, wiring and tests ready: only your three functions are missing |
| **2.6 Rolling summary** | **I CODE** | [2.6-rolling-summary](2.6-rolling-summary/README.md) | stubs, wiring and tests ready; one Gen AI decision to confirm first |
| 2.7 Reopen saved chats | REVIEW ONLY | [notes/2.7-saved-chats.md](notes/2.7-saved-chats.md) | done |
| 2.8 CI | REVIEW ONLY | [notes/2.8-ci.md](notes/2.8-ci.md) | done |
| **2.9 SQL practice** | **I CODE** | [2.9-sql-practice](2.9-sql-practice/README.md) | practice data and an empty answer file ready |
| **2.10 Demo** | **I CODE** | [2.10-demo](2.10-demo/README.md) | script outline ready |

Suggested order: read the notes for 2.1, 2.3, 2.4 and 2.7 first (they explain the code your functions plug into), then practise 2.5 → 2.6 → 2.9 → 2.10. Practise 2.0 and 2.2 whenever you like; they are already done in the repo.

## The 2-hour session on your PC

Do this once the packs feel easy. Everything except your own code is already in the repo, so the time goes on writing and checking.

| Time | What | Done when |
|---|---|---|
| 0:00–0:10 | Pull the branch (`git pull`), `docker compose up -d`, then in `apps\api`: `npm install`, `npm run migrate`. Start the AI service, the API and the page (commands in the README). Send one message. | the page answers, and a refresh brings the chat back (2.7) |
| 0:10–0:45 | **2.5.** Copy your practised functions into `services\ai\app\history.py`. Delete the `pytestmark` line in `tests\test_history.py`. Run `pytest tests/test_history.py`, then `pytest` and `ruff check .` | all pass |
| 0:45–1:20 | **2.6.** Confirm the summary prompt decision with Claude. Write `SUMMARY_PROMPT` and the two functions, delete the `pytestmark` line in `tests\test_summary.py`, run `pytest tests/test_summary.py`. Then set `HISTORY_TOKEN_BUDGET=300` in `services\ai\.env`, restart the AI service, and chat until a summary is saved. | the tests pass, a summary appears in the database, and the bot still knows your name |
| 1:20–1:45 | **2.9.** Load the practice data into a practice database, run your answers, compare with the expected results. Then run them on your real chats. | all five match |
| 1:45–2:00 | **2.10.** Record the demo with the script. | recording saved |

Then say "finish session" to Claude Code: it ticks the steps, writes the logs and rebuilds the progress page.

## If you get stuck on the PC

Tell Claude the step number and what you see. In I CODE steps Claude gives hints only, never the answer; say "review my code" when your tests pass.
