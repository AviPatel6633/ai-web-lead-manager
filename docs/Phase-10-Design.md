# Phase 10 design: cost, speed and the model lab

- **Step:** 10.0 · **Date:** 21 Dec 2026 · written on `build/complete-product`
- **Goal:** each chat costs less and answers sooner, with numbers to show it, and a clear rule for when to prompt, use the documents (RAG) or fine-tune.

## Where the money goes today

Rough shares, from the size of each call's prompt (characters / 4 as tokens, `claude-haiku-5-5` at the prices in `PRICES_PER_MTOK`); the Usage page shows the real split per business:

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

## 10.2 FAQ answer cache

```mermaid
flowchart LR
  Q[First visitor question] --> C{cacheable? first message, short, no contact details, feature on}
  C -- no --> AI[services/ai /chat]
  C -- yes --> E[embedding: reused from the knowledge search, or one /embed call]
  E --> L{same words, or similarity >= 0.92, same website and prompt version, not expired}
  L -- hit --> R[earlier answer, saved in this conversation, hits + 1]
  L -- miss --> AI
  AI --> S{no guardrail flags?}
  S -- yes --> K[(answer_cache)]
```

| Decision | Choice | Why |
|---|---|---|
| F1 What is cached | only a chat's first question and its answer | Later answers depend on what the visitor said before; the first one doesn't |
| F2 Match | the same words after normalizing, else the closest earlier question by embedding with cosine similarity at least `ANSWER_CACHE_MIN_SIMILARITY` (0.92) | Exact match is free and safe; the threshold is strict so "Do you deliver to Surat?" never answers "Do you deliver to Mumbai?". Tune it on real questions |
| F3 Never cached | questions with an email, a phone or ID number; attachments; answers with any guardrail flag | Nothing personal is stored and replayed to another visitor |
| F4 Freshness | 7 days (`ANSWER_CACHE_DAYS`), and cleared at once by triggers when the business's documents, profile or website settings change | A cached answer must not outlive the facts it came from |
| F5 Separation | keyed by organization, website and prompt version; RLS like every other table | One business never sees another's answers; A/B variants don't mix |
| F6 Off by default | the `answerCache` feature flag | It changes what visitors see, so a business turns it on |

A hit costs one embedding (or nothing when the knowledge search already made it), answers at once, and is shown on the Usage page ("reused N times with no AI cost").

## 10.3 Latency budget

| Measure | Where it is taken | Stored in |
|---|---|---|
| First words of a reply (streamed chats) | apps/api: from the visitor's message arriving to the first piece sent on | `messages.first_token_ms` |
| Whole reply | apps/api: from the message arriving to the reply being saved | `messages.response_ms` |
| Each LLM call, and its first token | services/ai | `llm_calls.latency_ms`, `time_to_first_token_ms` |
| Answered from the FAQ cache | apps/api | `messages.from_cache` |

`GET /api/app/latency?days=7` returns p50 and p95 of each (PostgreSQL `percentile_cont`) and whether p95 is within `LATENCY_BUDGET_FIRST_TOKEN_MS` (1,500) and `LATENCY_BUDGET_REPLY_MS` (4,000). The Usage page shows them as "Typical" and "Slowest 5%". To find why one reply was slow, open its trace in Jaeger (8.4): the spans show the knowledge search, the AI service, and each LLM call.

Where the time goes in a turn, and what helps:

| Part | Rough size | Lever |
|---|---|---|
| Saving the message, loading history | 5 to 20 ms | indexes already in place |
| Knowledge search (embed + 2 searches + rerank) | 150 to 500 ms | `KNOWLEDGE_MODE=tool` skips it on small talk; the FAQ cache skips everything |
| Input guardrails (heuristic) | under 5 ms | `MODERATION=llm` adds a call: keep heuristic unless needed |
| LLM first token | 300 to 1,000 ms | a smaller model for chat; prompt caching shortens it on long prompts |
| LLM rest of reply | 0.5 to 2 s | short replies (the prompt asks for 2 to 3 sentences); low effort |

## 10.4 Load test

`loadtest/chat.js` (k6) ramps up to N visitors (default 50) who each open the widget's config and chat for 4 turns, half through `/chat` and half through `/chat/stream`, with 1 to 3 seconds of "reading" between turns. Thresholds: under 1% failed requests, chat turn p95 under 4 s, config p95 under 300 ms. How to run it is in the script's header; raise `RATE_LIMIT_PER_IP` and `RATE_LIMIT_PER_SITE` for the test, because every virtual visitor comes from one IP.

Results on the build machine, everything on one computer, `LLM_PROVIDERS=fake` (0.15 s plus 20 ms a word per reply), PostgreSQL pool of 10:

| Visitors | Turns | Chat turn p95 | Config p95 | Failed |
|---:|---:|---:|---:|---:|
| 50 | about 1,950 | 0.50 s | 3 ms | 1.0% in the first run, 0% in a second |
| 100 | about 3,200 per run, 8 runs | 0.50 s | 3 ms | 0.9% in one run, 0% in seven |

What it shows:

- apps/api and the database add almost nothing: the p95 is the fake model's own time. With a real model the turn time is the model's time, so the targets depend on the model chosen (10.3).
- In 2 of 10 runs about 1% of turns failed: the AI service rejected the history apps/api sent ("the last message must come from the user"). The saved messages of those chats are in the right order, and 150 parallel chats from a separate script, plus 7 more k6 runs, did not show it again. apps/api now logs the full rejected request whenever the AI service answers 4xx, so the next time it happens the cause will be in the log. Until then, treat it as an open issue to watch in the pilot.
- Before a pilot, run it once on the real model with 10 to 20 visitors for 2 minutes: that measures the provider's rate limits and real p95, at a cost of a few cents.

## 10.5 to 10.7 Model lab

- **Intent (10.5):** `app/intent.py` sorts a first message into buy, pricing, info, support or spam, with an LLM prompt or a small trained model. `python -m evals.run_intent` compares them on `evals/golden/intent.jsonl` (75 to train, 50 to test). The free Naive Bayes baseline gets 48% on 75 examples: too little data for a word-count model. `notebooks/intent_lora.ipynb` fine-tunes a multilingual DistilBERT with LoRA on Colab and writes predictions the runner reads.
- **Distillation (10.6):** `run_intent --distill --unlabeled first_messages.txt` has the LLM label real first messages once, and trains the small model only on those labels. The test set is never used for training.
- **Embedding models (10.7):** `python -m evals.run_retrieval --compare-embedders` runs every model with a key set (word-hash fake, voyage-3.5, voyage-3.5-lite, text-embedding-3-small and -large) and prints recall@5 and MRR for the model alone and inside the full hybrid search, with cost and indexing time. The sample documents are short and easy (the fake gets 95% recall@5 alone), so compare on a business's real documents before choosing.

## 10.8

[When to prompt, use the documents or fine-tune](Prompt-RAG-or-Fine-tune.md).
