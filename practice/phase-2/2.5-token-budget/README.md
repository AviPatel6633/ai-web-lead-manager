# 2.5 Token budget (I CODE)

**Goal:** before every reply, keep the chat history inside a token budget (G1: 4,000 tokens), so a long chat doesn't cost more on every turn or overflow the context window. The newest messages that fit are sent word for word; older ones are left out (and from 2.6, folded into a summary).

**Where it goes on your PC:** `services/ai/app/history.py`, three functions. The tests are `services/ai/tests/test_history.py`. Everything around them is already written: the setting `HISTORY_TOKEN_BUDGET`, and `main.py`, which calls your `fit_history()` before every chat call.

**Practise here:** [starter.py](starter.py). Same three functions, same checks, plain Python with nothing to install.

## What's set up for you

- `apps/api` sends the AI service the summary (empty until 2.6) and every message after it. Each message has a `tokens` number (step 2.4, G4): exact for the bot's replies, characters ÷ 4 for visitor messages. It can also be missing (`None`), for older callers.
- `main.py` does this on every request:
  1. `fitted = fit_history(summary, messages, settings.history_token_budget)`
  2. if anything was left out, it asks for a summary (2.6; for now nothing happens)
  3. it sends only `fitted.kept` to Claude
- Today's stub keeps every message, so the app works, but a 300-message chat sends all 300.

## The task

Write three functions.

**`estimate_tokens(text)`** returns G4's estimate: the number of characters divided by 4, **rounded up**. An empty text is 0 tokens.

**`message_tokens(message)`** returns the message's saved `tokens` if it has one, or `estimate_tokens(message.content)` if `tokens` is `None`. A saved count of `0` is a real count.

**`fit_history(summary, messages, budget)`** returns `FittedHistory(kept=..., dropped=...)`:

1. The summary counts towards the budget (use its estimate).
2. Keep the **newest** messages whose tokens, together with the summary, fit in the budget. Exactly on the budget still fits.
3. Stop at the first message that doesn't fit. Never skip it to keep an older, smaller one: that would leave a hole in the conversation.
4. The newest message (what the visitor just typed) is always kept, even if it alone is over the budget.
5. The kept part must start with a visitor message (`role == "user"`), because the chat must start with the visitor. If it would start with an assistant message, move that message to the dropped side too.
6. Both lists are oldest first, and `dropped + kept` is exactly the list you were given. Don't change the list you were given.

## New ideas (parts 1, 2 and 4)

Already explained, one-line reminders: **#35** the context window is the most tokens one call can hold; **#36** truncation (drop the oldest) vs rolling summarization (2.6); **#21** the request is checked so the first and last messages are the visitor's.

### #70 Fitting a history into a budget: keep the newest that fit
1. **What it is:** walk the list from the newest item back towards the oldest, keeping a running total, and stop when the next item would push the total over the limit. Everything you walked over is kept; everything before it is dropped. It's "greedy": it never goes back to try a different mix.
2. **Why we need it here:** the newest turns matter most to the next reply (what the visitor just said, what the bot just asked). Each Claude call is paid per input token, and the whole history is sent every time (#1), so without a cap a 100-turn chat costs about 100 times more per reply than a 1-turn chat.
4. **Web dev comparison:** like a chat app's "load the last N messages" when you open a conversation, except the limit is tokens instead of a count. Or like fitting the latest notifications into a box of fixed height: you take them from the top until the next one doesn't fit.

### #71 `None` vs `0`: optional values and the `or` trap
1. **What it is:** `None` means "no value"; `0` is a value. In Python, both `None` and `0` count as false in an `if` or an `or`, so `x or default` returns `default` for both.
2. **Why we need it here:** `tokens` is `int | None`. A saved count of 0 must stay 0, and only a missing count gets estimated. The tests include exactly this case.
4. **Web dev comparison:** JavaScript has the same trap with `||` (`0 || 5` is `5`), which is why `??` exists (`0 ?? 5` is `0`). Python has no `??`, so you write the `None` check out.

## Worked example (by hand)

Budget 300, empty summary, five messages of 100 tokens each, numbered 0 (oldest) to 4 (newest). Roles: 0 user, 1 assistant, 2 user, 3 assistant, 4 user.

| Step | Message looked at | Total if added | Fits in 300? | Kept so far |
|---|---|---|---|---|
| start | 4 (always kept) | 100 | yes | 4 |
| 1 | 3 | 200 | yes | 3, 4 |
| 2 | 2 | 300 | yes (equal fits) | 2, 3, 4 |
| 3 | 1 | 400 | **no: stop** | 2, 3, 4 |

Kept starts with message 2, a visitor message, so nothing moves. Result: kept 2, 3, 4; dropped 0, 1.

Same messages, but the summary is 400 characters long (about 100 tokens). Room for messages: 300 − 100 = 200. Messages 4 and 3 fit (200), message 2 doesn't. Kept would start with message 3, the assistant's, so it moves to dropped. Result: kept 4; dropped 0, 1, 2, 3.

## Check table

Work these out by hand first, then run the starter.

| Input | Expected |
|---|---|
| `estimate_tokens("")`, `("abcd")`, `("abcde")`, `("Hello there")` | 0, 1, 2, 3 |
| message with `tokens=7` and 100 characters | 7 |
| message with `tokens=None` and 100 characters | 25 |
| message with `tokens=0` and 100 characters | 0 |
| sizes 100, 100, 100; budget 4000 | keeps all three, drops none |
| sizes 100, 100, 100; budget 300 | keeps all three (equal fits) |
| sizes 100 × 5; budget 300 | kept 2, 3, 4; dropped 0, 1 |
| sizes 100 × 5; budget 450 | 1–4 fit, but 1 is the assistant's: kept 2, 3, 4 |
| sizes 100 × 5; summary of 400 characters; budget 300 | kept 4 |
| sizes 10, 10, 5000; budget 4000 | kept 2 (always the newest); dropped 0, 1 |
| sizes 1, 500, 1, 1, 1; budget 100 | kept 2, 3, 4; dropped 0, 1 (message 0 is tiny but goes too) |
| three messages with no saved count, 400 characters each; budget 250 | kept 1 message |

## Hints

<details><summary>Hint (a): where to start</summary>

Which message must always be sent, whatever the budget? Start from that one and walk towards the older end. Rule 4 also tells you what your running total starts at.
</details>

<details><summary>Hint (b): the shape of the loop</summary>

Work with one position in the list: "the oldest message kept so far". Before you move it one step older, ask whether the total plus that older message would still fit in the room left after the summary. If not, stop for good. When the walk is over, look at the message at that position: if it's the assistant's, move the position one step newer (and again, if needed). Then both lists come from slicing the original list at that one position, which also keeps them in order and leaves the original alone.

For rounding up in `estimate_tokens`: Python's `/` gives a decimal and `//` rounds down. The `math` module has a function that rounds up; or think about what adding 3 before a `// 4` does.
</details>

<details><summary>Hint (c): the steps in words</summary>

1. Work out the room: the budget minus the summary's estimate.
2. Set the position to the last message, and the total to that message's tokens.
3. While there is a message before the position, and the total plus that message's tokens is at most the room: add its tokens and move the position back by one.
4. While the message at the position is the assistant's and it isn't the last message: move the position forward by one.
5. Kept is everything from the position to the end; dropped is everything before it.

`message_tokens`: compare `tokens` with `None` using `is`, not with `or`.
</details>

## Ask ChatGPT or Claude for a hint (copy this)

> I'm practising a coding exercise and want to write the code myself. Here is the task: [paste "The task" section]. Here is my code: [paste]. Don't write or fix the code for me. Tell me which rule my code breaks, with an input that shows it, and give me one hint.

## After your code passes

Claude points to your lines for part 3 of #70 and #71. Then read part 5:

<details><summary>Part 5: common mistakes, and questions to test yourself</summary>

- **#70:** skipping a message that doesn't fit and carrying on with older, smaller ones. It fills the budget better, but the model then sees a conversation with a hole in it (an answer without its question) and can reply to the wrong thing. Another one: counting from the oldest end, which keeps the start of the chat and drops what the visitor just said. *Test yourself:* "Why not just keep the last 20 messages?" (Message sizes vary a lot: 20 short messages may be 300 tokens and 20 long ones 15,000. A token budget caps the cost and the context directly.)
- **#71:** `message.tokens or estimate_tokens(...)` silently estimates a real 0. Tests with 0, empty strings and empty lists catch this whole family of bugs. *Test yourself:* "What's the difference between `if x:` and `if x is not None:`?" (The first is false for `None`, `0`, `""`, `[]`; the second only for `None`.)
</details>

## On your PC

```cmd
cd services\ai
.venv\Scripts\activate
pytest tests/test_history.py
pytest
ruff check .
```

Delete the `pytestmark = ...` line at the top of `tests/test_history.py` first, or every test shows as "expected to fail" (x) instead of passing or failing. When all pass, say "review my code".
