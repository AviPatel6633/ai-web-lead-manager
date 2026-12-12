# 2.0 Design doc (practice; done in the repo)

**Goal:** before building a phase, write one page that says how it will work and why: the request flow, the data, the main decisions with their alternatives and downsides, the risks and how you'll test it. Step 2.0 was switched to CLAUDE CODES on 5 Dec to save time, so this pack lets you practise the skill yourself. Every later phase starts with one.

**The answer in the repo:** `docs/Phase-2-Design.md`. Write yours **first**, then compare.

**Where you write:** [my-design.md](my-design.md), or paper.

## The task

Write a one-page design for Phase 2: "chats are saved, and the model remembers earlier messages within a budget". Use these sections:

1. **Goal:** two or three lines: what changes for the visitor and for the business.
2. **Request flow:** the steps of one chat turn, from the browser to Claude and back, saying who reads and writes what. A list of numbered steps is enough.
3. **Data:** the tables and their columns, and how they link.
4. **Decisions:** each one with the options you considered, what you chose, why, and its main downside.
5. **Risks:** what could go wrong, and what in the design covers it.
6. **How you'll test it:** the checks that prove it works.

Your design must answer these questions (don't look at the repo's design yet):

- Where does the chat history live, and what does the browser send on each turn?
- Which service saves messages? Does the AI service need a database?
- What kind of id does a conversation get, and a message? Why might they differ?
- The visitor's message is saved, then the AI service fails, and the visitor presses Send again. What happens?
- Where is a long history cut down to size, and why there?
- How many tokens of history are sent? What happens to older messages?
- Which model writes summaries, and how do you count tokens per message?
- How will you know what one conversation cost, including calls that produce no message?
- Where does PostgreSQL run on your PC, and how does the schema change over time?
- Do the tables get tenant (organization) columns now or later?

## New idea (parts 1, 2 and 4)

Already explained, one-line reminders: **#35** context window; **#36** truncation vs rolling summarization; **#37** relational modeling; **#38** schema migrations; **#39** images and containers; **#40** docker-compose and named volumes.

### #79 A design doc with decision records
1. **What it is:** a short document written before the code. Its core is a list of decisions, each recorded as: what we chose, the other options, why, and the downside we accept. That last part matters most: every choice costs something, and writing it down shows you looked.
2. **Why we need it here:** Phase 2 has choices that are expensive to undo once data exists (ids, where history lives, who saves). Deciding them on paper takes an hour; changing them after 2.4 means a migration and rewriting three services. The doc also gives later steps a reference: the code comments say "D6" instead of repeating the reasoning.
4. **Web dev comparison:** like an RFC or a pull request description written before the code, or the "why" behind an API contract: what the endpoint returns, which alternatives were rejected, and what it can't do.

## Worked example: a different, small feature

To show the format without giving away Phase 2's answers, here is a design for "the visitor can rate a reply with thumbs up or down".

> **Goal:** learn which replies visitors find useful, to improve the prompt.
>
> **Flow:** 1) the page shows 👍/👎 under each bot reply. 2) A click sends `POST /api/messages/:id/rating {value}` to the API. 3) The API checks the message exists and is the bot's, then saves the rating. 4) The page shows the choice.
>
> **Data:** `ratings`: id, message_id → messages, value (+1 or −1), created_at. One rating per message (unique).
>
> **Decisions:**
> - *R1. One rating per message, and a new click replaces the old one.* Options: keep every click; one per message. Why: we want the visitor's final opinion, not their clicks. Downside: we can't see someone changing their mind.
> - *R2. The API saves it, not the AI service.* Options: either. Why: it's plain data with no LLM involved, and only the API has the database. Downside: none worth noting.
> - *R3. No free-text comment yet.* Options: a comment box. Why: few visitors write one, and free text needs moderation. Downside: a 👎 doesn't say what was wrong.
>
> **Risks:** a bot clicking thousands of ratings (rate limit per IP, Phase 6); ratings tied to deleted messages (`on delete cascade`).
>
> **Tests:** rating a bot reply works; rating a visitor message is refused (422); an unknown message gives 404; a second click replaces the first.

## Hints

<details><summary>Hint (a): where to start</summary>

Start with the request flow, not the tables. Write the steps of one chat turn as it works today (Phase 1: browser → API → AI service → Claude), then ask at each step: what must be stored or read here now? The tables and most decisions fall out of that.
</details>

<details><summary>Hint (b): the rules you already have</summary>

Reuse the project's rules from `CLAUDE.md`: only the AI service talks to the LLM, and the browser only talks to the API. Then think about trust: what could go wrong if the browser sent the history? And about cost: a turn's price grows with what you send, so what stops a 200-message chat from costing 200 times more?
</details>

<details><summary>Hint (c): the decisions to write</summary>

Write one decision record each for: where the history lives; who saves; the two kinds of ids; what a retry after a failure does; where trimming happens; the budget size; what happens to older messages; the summary model; how tokens are counted per message; a separate table for LLM calls or not; where the database runs; how migrations run; tenant columns now or later. For each, write at least two options and a downside.
</details>

## Compare with the repo

Open `docs/Phase-2-Design.md`. For each of its decisions (D1–D11, G1–G4), mark yours: **same**, **different** or **missing**. A different choice isn't wrong: write one line on why you chose it and what the repo's choice costs. Note anything you missed in [MY-NOTES.md](../MY-NOTES.md).

## Ask ChatGPT or Claude for a review (copy this)

> Review my one-page design like a senior engineer. Don't rewrite it. For each decision, say whether the downside I wrote is the real main downside, and list up to three questions my design doesn't answer. [paste your design]

<details><summary>Part 5 of #79: common mistakes, and a question to test yourself</summary>

Decisions without alternatives or downsides ("we'll use PostgreSQL") are announcements, not decisions. Another mistake: designing every future phase now; a good Phase 2 doc leaves tenants, auth and streaming for their phases, and says so. *Test yourself:* pick one decision from the repo's design and explain in one minute what it cost. (For example, D4, the database as the source of truth: every turn reads the history from the database, and the AI service can't be tested with a browser-made history any more.)
</details>
