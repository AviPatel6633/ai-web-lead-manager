# Phase 10 design: cost, speed and the model lab

- **Step:** 10.0 · **Date:** 21 Dec 2026 · written on `build/complete-product`
- **Goal:** each chat costs less and answers sooner, with numbers to show it, and a clear rule for when to prompt, use the documents (RAG) or fine-tune.

## Where the money goes today

One visitor chat of 8 turns, measured with `python -m experiments.caching` (characters / 4 as tokens, `claude-haiku-5-5` at the prices in `PRICES_PER_MTOK`):

| Call | When | Share of a chat's cost |
|---|---|---|
| Chat reply | every turn | about 75% |
| Lead extraction and brief | once, when the chat ends (worker) | about 15% |
| Conversation summary | only in long chats (2.6) | 0 to 10% |
| Moderation, search decision | only with `MODERATION=llm` or `KNOWLEDGE_MODE=tool` | 0 to 10% |
| Embeddings | one per question, one per document chunk | under 1% |

The chat reply is the call to make cheaper. Its prompt is the rules (about 450 tokens), the business profile (300 to 1,500), the summary (0 to 300), the history, and up to 5 document excerpts (about 1,000).

## Targets

| Measure | Target | How it is measured |
|---|---|---|
| AI cost per conversation | under $0.005 on the default model | `llm_calls`, Usage page, `/api/app/analytics` |
| AI cost per qualified lead | under $0.05 | Analytics page (8.2) |
| Time to first token, chat, p95 | under 1.5 s | `latency` endpoint (10.3), Jaeger (8.4) |
| Full reply, chat, p95 | under 4 s | same |
| Repeated first questions answered from the FAQ cache | 20% or more | `answer_cache.hits` (10.2) |
| Load | 50 chats at once with p95 first token under 2 s and no errors | k6 (10.4) on the fake model, then a short run on the real one |

## Decisions

| Decision | Choice | Why |
|---|---|---|
| C1 What is cached by Claude | the rules + business profile (system block 1), and the history up to the last reply | They repeat on every turn; the summary changes only now and then, so it sits after the first breakpoint |
| C2 Where document excerpts go | on the visitor's newest message, not in the system prompt | Excerpts change on every question. In the system prompt they would come before the history and spoil its cache on every turn |
| C3 Which tasks cache | `chat` and `agent` (`PROMPT_CACHE_TASKS`) | They resend the same prefix many times. Extraction, briefs and moderation are one-off calls: a cache write costs 25% more and would never be read |
| C4 How caching is priced and stored | `cache_write_tokens` and `cache_read_tokens` on every call (migration 009); writes at 1.25x input, reads at 0.1x; `input_tokens` stays "uncached input" | Claude reports them this way; OpenAI counts cached tokens inside `prompt_tokens`, so they are split out (`openai_input`) |
| C5 Other providers | never see the cache marker (`plain_system`) | OpenAI caches long prompts by itself; Ollama has nothing to cache |
| C6 A key-free model | `LLM_PROVIDERS=fake` | The product can run on a PC and under load tests without a key. Its answers mean nothing, so it is never used for evals |

## 10.1 result: what caching saves

`python -m experiments.caching` (estimate) on the scripted bakery chat:

| Minimum cacheable prompt | Cost with caching | Without | Drop |
|---|---|---|---|
| 2,048 tokens | $0.00145 | $0.00145 | 0% (no turn reaches the minimum) |
| 1,024 tokens | $0.00138 | $0.00145 | 5% |

So for a small business with a short profile, caching saves almost nothing: the stable prefix is under the model's minimum, and calls under it are simply not cached (no error, no extra cost). It pays off when:

- the business profile is long (a full price list, policies), so the first block passes the minimum;
- chats are long, so the cached history grows; by turn 8 most of the prompt is a cache read;
- the team assistant runs (9.1): every step resends all earlier steps and the tool list.

`python -m experiments.caching --live` repeats the same chat on the real model and prints the real counts; run it once a key is set, and look at "Prompt from cache" on the Usage page for real traffic.

## What is next in this phase

- 10.2 FAQ answer cache: reuse an earlier answer when a new chat opens with the same question.
- 10.3 latency numbers per task (p50 and p95), shown on the Usage page.
- 10.4 load test with k6.
- 10.5 to 10.7 model lab: intent classifier (prompt vs a small fine-tuned model), distillation, embedding models compared.
- 10.8 write-up: when to prompt, use documents or fine-tune.
