# How to study Phase 2

Follow this page from top to bottom. Do one session at a time, and tick it in "Your progress" below when it's done (edit this file on GitHub with the pencil icon, change `[ ]` to `[x]`, commit).

You don't need to understand everything at once. Each session is small, says exactly what to open, and says when you're done.

## Your progress

Tick each line when it's done.

- [ ] Session 1 📖 The plan (20 min)
- [ ] Session 2 📖 2.1 PostgreSQL in Docker (25 min)
- [ ] Session 3 📖 2.2 The chat tables (30 min)
- [ ] Session 4 ✏️ 2.2 Write the tables yourself (40 min)
- [ ] Session 5 📖 2.3 How the API talks to the database (30 min)
- [ ] Session 6 📖 2.4 Saving every message (30 min)
- [ ] Session 7 📖 2.7 Reopening saved chats (20 min)
- [ ] Session 8 📖 2.8 Tests on every push (15 min)
- [ ] Session 9 📖 2.5 Token budget: understand it (30 min)
- [ ] Session 10 ✏️ 2.5 Token budget: write it (45 min)
- [ ] Session 11 📖 2.6 Rolling summary: understand it (30 min)
- [ ] Session 12 ✏️ 2.6 Rolling summary: write it (45 min)
- [ ] Session 13 📖 2.9 SQL: understand it (25 min)
- [ ] Session 14 ✏️ 2.9 SQL: write it (45 min)
- [ ] Session 15 ✏️ 2.0 Design doc practice (40 min, optional)
- [ ] Session 16 📖 2.10 Prepare the demo (30 min)
- [ ] PC 1 Set up and check 2.4 and 2.7 (10 min)
- [ ] PC 2 2.5 into the repo (35 min)
- [ ] PC 3 2.6 into the repo (35 min)
- [ ] PC 4 2.9 for real (25 min)
- [ ] PC 5 2.10 record the demo (15 min)
- [ ] PC 6 Finish

## The rules (read once)

1. **One session at a time.** Don't jump ahead.
2. **Read, then close the page and say it out loud.** If you can explain it in your own words, you've got it. If not, read it once more.
3. **Write one or two lines** in [MY-NOTES.md](practice/phase-2/MY-NOTES.md) after each session: what you learned, or what confused you.
4. **Stuck on a coding task?** Open hint (a). Try again. Then (b), then (c). Never jump straight to (c).
5. **Asking ChatGPT or Claude?** Use the prompt in each pack. It asks for a hint, not the answer.
6. **Tired?** Do a reading session (marked 📖). Save the coding sessions (marked ✏️) for when you're fresh.

## The big picture in one minute

Phase 2 makes the chatbot remember. Before, the browser sent the whole chat every time, and a refresh lost it. Now:
- every message is saved in a database (PostgreSQL, running in Docker)
- a refresh brings the chat back
- long chats are cut down to a token budget, and the old part is squeezed into a short summary
- every LLM call's cost is saved, so you can ask "what did this chat cost?"
- tests run on GitHub on every push

Steps 2.1, 2.2, 2.3 and 2.8 are done. 2.4 and 2.7 are built and waiting for your review. **2.5, 2.6, 2.9 and 2.10 are yours to write.**

---

## Part 1: understand what's built (reading only, any device)

### Session 1 📖 The plan (20 min)
- **Open:** [docs/Phase-2-Design.md](docs/Phase-2-Design.md), sections 1 "Goal" and 2 "How it works" only.
- **Do:** look at the flow diagram. Follow one message from the browser to Claude and back.
- **Done when:** you can say the steps of one chat turn in 5 short lines.

### Session 2 📖 2.1 PostgreSQL in Docker (25 min)
- **Open:** [practice/phase-2/notes/2.1-docker.md](practice/phase-2/notes/2.1-docker.md)
- **Do:** read the commands table, then concepts #44 to #50. Answer the "Check yourself" questions at the bottom without looking.
- **Done when:** you can explain what `docker compose up -d` and `docker compose down -v` do, and why the port says `127.0.0.1`.

### Session 3 📖 2.2 The chat tables (30 min)
- **Open:** [practice/phase-2/2.2-migration/README.md](practice/phase-2/2.2-migration/README.md)
- **Do:** read "The task" and concepts #51 to #57. Don't open the folded "Parts 3 and 5" yet.
- **Done when:** you can name the three tables and say what each one holds.

### Session 4 ✏️ 2.2 Write the tables yourself (40 min)
- **Open:** the same pack, and write in [my-migration.sql](practice/phase-2/2.2-migration/my-migration.sql) (or on paper).
- **Do:** write the three `CREATE TABLE` statements. Use the worked example and the hints if stuck. Then go through the check table: what should happen for each line?
- **Then:** open `apps/api/migrations/001_create_chat_tables.sql` and compare. Now open the folded "Parts 3 and 5". Write the differences in MY-NOTES.
- **Done when:** you know why each column has its type, and what happens when a conversation is deleted.

### Session 5 📖 2.3 How the API talks to the database (30 min)
- **Open:** [practice/phase-2/notes/2.3-database-layer.md](practice/phase-2/notes/2.3-database-layer.md)
- **Do:** read concepts #58 to #62. Answer "Check yourself".
- **Done when:** you can explain a connection pool, `$1` placeholders, and why a migration that ran must never be edited.

### Session 6 📖 2.4 Saving every message (30 min)
- **Open:** [practice/phase-2/notes/2.4-saving-messages.md](practice/phase-2/notes/2.4-saving-messages.md)
- **Do:** read the 6-step "one chat turn" list, then concepts #63 to #66. Answer "Check yourself".
- **Done when:** you can explain why the visitor's message is saved *before* calling the AI, and why a retry doesn't save it twice.

### Session 7 📖 2.7 Reopening saved chats (20 min)
- **Open:** [practice/phase-2/notes/2.7-saved-chats.md](practice/phase-2/notes/2.7-saved-chats.md)
- **Do:** read concepts #67 to #69. Answer "Check yourself".
- **Done when:** you can say what the browser remembers (only ids and titles) and why there's no "list all chats" route.

### Session 8 📖 2.8 Tests on every push (15 min)
- **Open:** [practice/phase-2/notes/2.8-ci.md](practice/phase-2/notes/2.8-ci.md)
- **Do:** read it, then open the repo's **Actions** tab on GitHub and look at one green run.
- **Done when:** you can say what runs on every push, and why the API's tests need a database.

---

## Part 2: practise your own tasks (any device; Python helps but isn't required)

### Session 9 📖 2.5 Token budget: understand it (30 min)
- **Open:** [practice/phase-2/2.5-token-budget/README.md](practice/phase-2/2.5-token-budget/README.md)
- **Do:** read "The task", concepts #70 and #71, then the worked example. Work through the check table **by hand** on paper.
- **Done when:** you get every row of the check table right without code.

### Session 10 ✏️ 2.5 Token budget: write it (45 min)
- **Open:** [starter.py](practice/phase-2/2.5-token-budget/starter.py) in the same folder.
- **Do:** write the three functions. If you can run Python: `python starter.py`. If not, test each function against the check table by hand, or use the ChatGPT prompt.
- **Done when:** 14 of 14 checks pass (or every check-table row matches). Save your code somewhere you can copy it from on the PC.

### Session 11 📖 2.6 Rolling summary: understand it (30 min)
- **Open:** [practice/phase-2/2.6-rolling-summary/README.md](practice/phase-2/2.6-rolling-summary/README.md)
- **Do:** read "One Gen AI decision to confirm" carefully, then the task, concepts #72 to #74, and the worked example (the good and the weak summary).
- **Decide:** where should the summary go? What should the summary prompt keep? Write your choice in MY-NOTES. You confirm it with Claude on the PC.
- **Done when:** you can explain why the summary call uses a cheap model and a length cap.

### Session 12 ✏️ 2.6 Rolling summary: write it (45 min)
- **Open:** [starter.py](practice/phase-2/2.6-rolling-summary/starter.py) in the same folder.
- **Do:** write `SUMMARY_PROMPT` and the two functions. Run `python starter.py` if you can.
- **Done when:** 8 of 8 checks pass. Save your code.

### Session 13 📖 2.9 SQL: understand it (25 min)
- **Open:** [practice/phase-2/2.9-sql-practice/README.md](practice/phase-2/2.9-sql-practice/README.md)
- **Do:** read the tables, the six questions with their expected results, and concepts #75 to #78. Skim [seed.sql](practice/phase-2/2.9-sql-practice/seed.sql) to see the six made-up chats.
- **Done when:** you can say, for each question, which table(s) it needs.

### Session 14 ✏️ 2.9 SQL: write it (45 min)
- **Open:** [my-answers.sql](practice/phase-2/2.9-sql-practice/my-answers.sql)
- **Do:** write one query per question. Check each against the expected results (by hand, or in an online PostgreSQL playground with `seed.sql` pasted first).
- **Done when:** all six queries are written. You run them for real on the PC.

### Session 15 ✏️ 2.0 Design doc practice (40 min, optional)
- **Open:** [practice/phase-2/2.0-design-doc/README.md](practice/phase-2/2.0-design-doc/README.md)
- **Do:** read the worked example (the 👍/👎 design), then write your own Phase 2 design in [my-design.md](practice/phase-2/2.0-design-doc/my-design.md). Then compare with `docs/Phase-2-Design.md`.
- **Done when:** you've marked each repo decision as same, different or missing.

### Session 16 📖 2.10 Prepare the demo (30 min)
- **Open:** [practice/phase-2/2.10-demo/README.md](practice/phase-2/2.10-demo/README.md)
- **Do:** write your own short words for each row of the script in MY-NOTES. Pick your "hard problem". Answer the 15 explain-back questions out loud.
- **Done when:** you can talk through the whole demo without reading.

---

## Part 3: the 2-hour session on your PC

Do this once Part 2 feels easy. Tell Claude Code "start the Phase 2 PC session" and follow the plan in [practice/phase-2/README.md](practice/phase-2/README.md). In short:

### PC 1 Set up and check 2.4 and 2.7 (10 min)
`git pull`, `docker compose up -d`, then `npm install` and `npm run migrate` in `apps\api`, `npm install` in `apps\web`. Start the three services, chat, refresh. Review the 2.4 and 2.7 diffs and approve them.

### PC 2 2.5 into the repo (35 min)
Copy your functions into `services\ai\app\history.py`, delete the `pytestmark` line in `tests\test_history.py`, run `pytest tests/test_history.py`, then `pytest` and `ruff check .`. Say "review my code".

### PC 3 2.6 into the repo (35 min)
Confirm the summary decision with Claude, then copy your code into `app\summary.py` and `app\prompts.py`, delete the `pytestmark` line in `tests\test_summary.py`, run the tests. Try a long chat with `HISTORY_TOKEN_BUDGET=300` and check the bot still knows your name.

### PC 4 2.9 for real (25 min)
Load `seed.sql` into a practice database, run your answers, compare with the expected results. Then run them on your real chats.

### PC 5 2.10 record the demo (15 min)
Follow the script. Save the link in `docs/Progress-Log.md`.

### PC 6 Finish
Say "finish session" to Claude Code, then merge the pull request on GitHub.

---

## Short on time?

- **10 minutes:** answer the "Check yourself" questions of any notes file you've already read.
- **20 minutes:** do the next 📖 session.
- **No energy at all:** read the big picture above once more, and write one line in MY-NOTES. That still counts.
