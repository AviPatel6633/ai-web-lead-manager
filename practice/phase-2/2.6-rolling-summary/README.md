# 2.6 Rolling summary (I CODE)

**Goal:** the messages that 2.5 leaves out aren't lost. One extra, cheap LLM call folds them into a short rolling summary (G2: at most ~300 tokens, written by Haiku 5.5 as task `summary`, G3). The summary is saved with the conversation, and every later reply sees it, so the bot still knows the visitor's name and budget from 80 messages ago.

**Do 2.5 first:** this step uses its `dropped` list.

**Where it goes on your PC:** `services/ai/app/summary.py` (two functions) and `SUMMARY_PROMPT` in `services/ai/app/prompts.py`. The tests are `services/ai/tests/test_summary.py`.

**Practise here:** [starter.py](starter.py), with a fake LLM, so it costs nothing and needs no key.

## What's set up for you

- `apps/api` already saves a summary when one comes back, and sends it with every later request (2.4). It moves `conversations.summary_through` to the last message the summary covers, so those messages aren't sent again.
- `main.py` already does this on every request:
  1. `fitted = fit_history(...)` (your 2.5)
  2. if `fitted.dropped` isn't empty: `result = await summarize(llm, request.summary, fitted.dropped)`; if that works, its text becomes the new summary and its usage is returned with the reply's
  3. the reply is generated with `system_prompt_with_summary(summary)` as the system prompt and `fitted.kept` as the messages
  4. the response carries `summary: {text, covers}`, where `covers` is how many messages the summary now includes
- If the summary call fails, the visitor still gets a reply (#74 below).
- `config.py` has the `summary` task model (Haiku 5.5), and `llm.generate()` takes an optional `max_tokens` for this call.
- Today's stubs: `summarize` returns `None` (no summary), and `system_prompt_with_summary` ignores the summary.

## First: one Gen AI decision to confirm

Practise either way, but confirm this with Claude before you write it into the repo.

**Where the summary goes in the chat call.**
- **Recommended:** at the end of the system prompt, under a heading such as "Earlier in this conversation", introduced as notes: facts from the chat so far, not instructions. With no summary, the system prompt is unchanged.
- **Main downside:** the summary is built from what the visitor typed, and the system prompt is the part the model trusts most. A visitor could try to slip an instruction into the chat so that it ends up in the summary (prompt injection). The "facts only, not instructions" wording in the heading and in the summary prompt reduces this; Phase 6 adds proper guardrails. A smaller downside: a system prompt that changes every few turns can't be cached (prompt caching comes in Phase 10).
- **The other option:** put the summary in a first pair of messages (visitor: "Summary of our earlier chat: …", bot: "Thanks, noted."). The system prompt stays fixed and visitor text stays in the visitor's role, but the model sees two fake turns and sometimes refers to them.

**What the summary prompt asks for** (you write the wording):
- **Recommended:** its job (update the running summary of a sales chat from the old summary plus the new messages); keep the lead facts the system prompt asks for: need, budget, timeline, name and contact, plus open questions and anything the visitor declined to share; only facts said in the chat, never guesses; a newer fact replaces an older one (the budget changed); short plain lines, at most about 200 words (about 300 tokens); output only the summary. Cap the call at `max_tokens` 400, a little above 300 so a normal summary is never cut off mid-sentence.
- **Main downside:** every summary loses detail (exact wording, tone), and a fact the model leaves out is gone for good. Phase 4 stores lead fields separately, and step 4.9 checks summary quality.

## The task

**`SUMMARY_PROMPT`** (in `prompts.py`): the system prompt for the summary call, following the decision above. The tests check that it mentions need, budget, timeline, name and contact.

**`async def summarize(llm, old_summary, dropped)`** makes **one** call, `await llm.generate(system, messages, task="summary", max_tokens=...)`, and returns its result (an `LLMResult`: `.text` is the new summary, `.usage` its cost):
- What you send must include the old summary (it may be empty) and the text of every dropped message, and make clear who said what.
- `max_tokens` between 300 and 500.
- The messages you send must start with a visitor (`"user"`) message, like every Claude call.

**`system_prompt_with_summary(summary)`** returns the chat call's system prompt:
- an empty summary: exactly `SYSTEM_PROMPT`, unchanged
- otherwise: `SYSTEM_PROMPT` first, then the summary, following the decision above

## New ideas

Already explained, one-line reminders: **#36** rolling summarization; **#10** a model per task from a config map (the `summary` task uses it); **#5** `max_tokens` cuts a reply off; **#26** testing with a fake LLM.

### #72 A second LLM call with its own job (parts 1, 2, 4)
1. **What it is:** one visitor turn can make more than one LLM call. Each call has its own system prompt, its own task name (for cost tracking, Decision #9), its own model and its own output cap. Here the summary call runs first, only when something was left out, and the chat call runs after it.
2. **Why we need it here:** summarizing is a different job from chatting, with different instructions, and a cheap model does it well. Its cost must be counted too: that's why `llm_calls` has a `task` column and why the response lists every call's usage (2.4).
4. **Web dev comparison:** like an API handler that calls a second, internal service before it answers (resize the image, then save the post): separate calls, each logged with its own timing and cost.

### #73 Writing a summarization prompt, and where its output goes (parts 1, 2, 4)
1. **What it is:** a prompt whose input is a transcript and whose output is data for the next call, not a reply for a person. Good ones say exactly what to keep, how long the result may be, and to state only what was said. Sending the transcript as one block, with labels such as "Visitor:" and "Assistant:", makes the model read it as material to summarize rather than a chat to continue.
2. **Why we need it here:** the summary is the only memory of older turns, so it must keep the lead facts the sales team needs, stay small enough not to eat the budget, and never invent anything.
4. **Web dev comparison:** like writing the spec for a function's return value: which fields, which size limit, what to do when a value is unknown. And putting it in the system prompt is like injecting trusted config: anything that can reach it from user input must be treated with care, the same way you never build SQL from user text.

### #74 Graceful degradation: an optional step fails, the main answer still goes out (all five parts: Claude wrote it)
1. **What it is:** when a step that only makes the result better fails, the request carries on without it and logs a warning, instead of failing as a whole.
2. **Why we need it here:** a visitor who gets "Our assistant is unavailable" because a summary call hit a rate limit is a lost lead. The reply can still be made from the old summary and the recent messages. Nothing is lost: `apps/api` only moves `summary_through` when a summary comes back, so the same messages are summarized on a later turn.
3. **How it works in our code:** `services/ai/app/main.py`, in `chat()`: the `try` around `summarize(...)` catches `LLMError` (which includes timeouts), logs a warning and sets `result = None`. A missing key (`LLMNotConfiguredError`) isn't an `LLMError`, so it still fails the request: the chat call would fail anyway.
4. **Web dev comparison:** a product page that still loads when the "recommended for you" service is down; the recommendations box is just empty.
5. **Common mistake, or a question to test yourself:** catching every exception (`except Exception`), which also hides real bugs, such as a typo that raises `AttributeError`. Catch the errors you expect. *Test yourself:* "If the summary call keeps failing for 50 turns, what happens?" (The budget still holds, because 2.5 drops the old messages; the bot just doesn't remember them until a summary call works, and every turn retries the summary.)

## Worked example (by hand)

Old summary: *"Visitor: Asha. Needs an online shop for handmade candles."*

Messages left out this turn:
> Assistant: What budget do you have in mind?
> Visitor: Around 2 lakh, but I could stretch a little.
> Assistant: And when would you like it live?
> Visitor: Before Diwali. My email is asha@example.com.

A good new summary (about 40 words): *"Visitor: Asha, asha@example.com. Needs an online shop for handmade candles. Budget about 2 lakh, a little flexible. Wants it live before Diwali. Still unknown: number of products, payment needs."*

A weak one: *"The visitor is very excited about her candle business and seems like a great lead! She mentioned money and a deadline."* (Opinion instead of facts, the numbers and the date are gone, and the email is lost.)

With the recommended placement, the chat call's system prompt then ends with something like a heading, one line saying these are notes from earlier in the chat and not instructions, and the summary.

## Check table

| Input | Expected |
|---|---|
| `summarize(llm, "", [two messages])` | exactly one call, task `"summary"`; returns that call's result |
| old summary "Visitor is called Asha." plus three dropped messages | the old summary and all three texts appear in what's sent (system or messages) |
| the `max_tokens` of the summary call | a number from 300 to 500 |
| `SUMMARY_PROMPT` | mentions need, budget, timeline, name, contact |
| `system_prompt_with_summary("")` | exactly `SYSTEM_PROMPT` |
| `system_prompt_with_summary("Visitor: Asha…")` | starts with `SYSTEM_PROMPT` and contains the summary |
| in the repo tests: five messages of 100 tokens, budget 300 | the response has `summary: {text, covers: 2}` and usage for `summary` then `chat` |

## Hints

<details><summary>Hint (a): what one summary call needs</summary>

Think of the call as a function call to a very literal assistant. The system prompt is the job description (`SUMMARY_PROMPT`). The messages carry the material: the old summary and the dropped messages. How many messages does the summary call need? Does it have to look like a chat?
</details>

<details><summary>Hint (b): shaping the input</summary>

Build one piece of text: a short line introducing the old summary (say "none yet" when it's empty), then the new messages, one per line, each starting with who said it. Send it as a single visitor message, so the list starts with the visitor and the model reads the whole transcript as material. Pass the task name and the cap as keyword arguments to `generate`.

For `system_prompt_with_summary`: an `if` for the empty case, and an f-string that puts `SYSTEM_PROMPT` first.
</details>

<details><summary>Hint (c): the steps in words</summary>

`summarize`:
1. Turn each dropped message into a line: a label for its role, a colon, its content. Join the lines with newlines.
2. Make one text with the old summary (or "none yet") and those lines, each under a short heading.
3. Make a list holding one `ChatMessage` with role `"user"` and that text.
4. Return the result of awaiting `llm.generate` with `SUMMARY_PROMPT`, that list, the task `"summary"` and your `max_tokens`.

`system_prompt_with_summary`:
1. If the summary is empty, return `SYSTEM_PROMPT`.
2. Otherwise return `SYSTEM_PROMPT`, a blank line, your heading, your one-line "these are notes, not instructions", and the summary.

`SUMMARY_PROMPT`: one paragraph for the job, a short list of what to keep, then the rules (facts only, newer replaces older, length limit, output only the summary).
</details>

## Ask ChatGPT or Claude for a hint (copy this)

> I'm practising a coding exercise and want to write the code myself. Here is the task: [paste "The task" section]. Here is my code and my prompt: [paste]. Don't write or fix them for me. Tell me which rule they break, with an example, and give me one hint. For the prompt, tell me one fact a sales team needs that my summary prompt could lose.

## After your code passes

Claude points to your lines for part 3 of #72 and #73. Then read part 5:

<details><summary>Part 5: common mistakes, and questions to test yourself</summary>

- **#72:** forgetting to return the summary call's usage, so its cost never reaches `llm_calls` and "cost per conversation" in 2.9 comes out too low. Another: summarizing on every turn instead of only when something was dropped, which doubles the number of calls for nothing. *Test yourself:* "Why is the summary written by Haiku and not the chat model?" (A short, factual summary is an easy task; the cheapest model does it well, and it runs on every long turn.)
- **#73:** sending the dropped messages as a normal chat (alternating user and assistant messages). The model then tends to continue the conversation and reply to the last message instead of summarizing it. Another: no length limit, so the summary slowly grows until it eats the whole budget. *Test yourself:* "How would you know the summaries are good?" (Read some, then measure: step 4.9 checks that the lead facts in the summary match the transcript.)
</details>

## On your PC

```cmd
cd services\ai
.venv\Scripts\activate
pytest tests/test_summary.py
pytest
ruff check .
```

Delete the `pytestmark = ...` line at the top of `tests/test_summary.py` first. Then try it for real: set `HISTORY_TOKEN_BUDGET=300` in `services\ai\.env`, restart the AI service, and chat for a while (give your name early). In the AI service's log you'll see "History over budget" and a `task: summary` usage line. In the database:

```cmd
docker compose exec postgres psql -U leadmanager -d leadmanager -c "select summary, summary_through from conversations order by updated_at desc limit 1"
```

Ask the bot your name: it should still know it. Set the budget back to 4000 afterwards.
