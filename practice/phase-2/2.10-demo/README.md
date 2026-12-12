# 2.10 Phase 2 demo (I CODE)

**Goal:** a 3–5 minute screen recording that shows what Phase 2 added, and explains one hard problem in your own words. Making it is the real test: if you can explain it without notes, you understand it.

**When:** after 2.5, 2.6 and 2.9 pass. Save the link in `docs/Progress-Log.md`.

## What you can prepare anywhere

1. Read the script outline below and write your own words for each part in [MY-NOTES.md](../MY-NOTES.md) or on paper. Short lines, not a full script: you're explaining, not reading aloud.
2. Pick your hard problem (ideas below) and practise explaining it out loud in two minutes.
3. Answer the explain-back questions without looking anything up. Check yourself against the notes and packs, and mark any you couldn't answer for the weekly review.

## Script outline (about 4 minutes)

| Time | Show | Say (your words) |
|---|---|---|
| 0:00–0:20 | The page | What the product is in one sentence, and what Phase 2 adds: chats are saved, the bot remembers within a token budget, tests run on every push. |
| 0:20–0:50 | Terminal: `docker compose ps` (healthy), `npm run migrate` ("Nothing to run: the database is up to date."), the three services running | PostgreSQL runs in Docker; migrations are files with a record of which ran; the API refuses to start if one is pending. |
| 0:50–1:30 | A short chat (give your name and a budget). Refresh the page. Click New chat, then reopen the first chat from "Your chats". | The browser sends only the new message; the database is the source of truth; a refresh loads the chat back by its id. |
| 1:30–2:10 | psql: the chat's `messages` and `llm_calls` rows | Every message has a token count, every LLM call its task, tokens, cost and time. That's what cost per lead will be built on. |
| 2:10–3:00 | With `HISTORY_TOKEN_BUDGET=300`: a longer chat, the AI service log ("History over budget", `task: summary`), the saved summary, then ask "what's my name?" | Only the newest messages that fit are sent; the rest are folded into a short summary by a cheap model; the bot still remembers. |
| 3:00–3:30 | Your Q1 from 2.9 on your real chats | What each conversation cost, chat and summary calls together. |
| 3:30–4:00 | GitHub: the Actions tab, a green run | Every push runs ruff, pytest, typecheck, the database tests and the web build. |
| 4:00–5:00 | Your hard problem (see below) | What went wrong or what was tricky, how you found it, how it's solved now. |

Before recording: set the budget back afterwards, close anything private on screen, and make the terminal font big enough to read.

## Hard problem ideas (pick one you really met)

- **The retry that must not save twice (D6):** the AI service fails after the visitor's message was saved. The visitor presses Send again. How does the API avoid saving the same message twice, and why does the page keep the conversation id from the error?
- **Fitting the budget without breaking the chat (2.5):** why you stop at the first message that doesn't fit, why the kept part must start with the visitor, and the `0` vs `None` trap.
- **Where the summary goes (2.6):** the system prompt vs a message, and why a summary built from visitor text needs care (prompt injection).
- **The lost chat (2.7):** what the page does when a saved chat no longer exists (a 404), and why there is no "list every conversation" route yet.
- **A bug you hit yourself** in 2.5, 2.6 or 2.9: the symptom, how you found it, the fix, and the test that now catches it.

## Explain-back questions

Answer out loud, without notes.

1. Why does the browser send only the new message, and not the whole history?
2. Which service saves messages, and why doesn't the AI service touch the database?
3. What are the three tables, and why is `llm_calls` its own table instead of columns on `messages`?
4. Why are conversation ids random UUIDs while message ids are increasing numbers?
5. What happens, step by step, when the visitor sends a message (browser → API → database → AI service → Claude → back)?
6. What does a migration runner record, and why does the API refuse to start with a pending migration?
7. Why does each migration run inside a transaction?
8. What is the token budget, what counts towards it, and what happens to messages that don't fit?
9. Why is a reply's token count exact but a visitor message's count an estimate?
10. When is a summary written, by which model, and how does the API know which messages it covers?
11. What happens if the summary call fails?
12. What does the page keep in localStorage, and why only that?
13. Why does a refresh show the same chat, and what happens on another browser?
14. What runs in CI, and why do the API's tests need a PostgreSQL service?
15. Which SQL gives the cost per conversation, and why a `LEFT JOIN`?

## Check before you call it done

- [ ] 3–5 minutes, recorded from a clean start
- [ ] a refresh brings the chat back
- [ ] the database rows are shown and explained
- [ ] a summary is saved and the bot still remembers
- [ ] one SQL answer on real data
- [ ] a green CI run
- [ ] one hard problem explained in your own words
- [ ] the link saved in `docs/Progress-Log.md`
