# GenAI Learning Path (tied to the build)

**Goal (updated 2026-11-12):** move from web developer (3 yrs) to AI Engineer / FDE and be **industry ready** from this one project. The project must be finished and explainable before I start applying after April 2027, so speed now matters as much as depth. Depth goes where interviews look: the core Gen AI path.
**Learning mode v3 started:** Thursday 2026-11-12 (Decision #32; replaces v2 from 2026-10-28, which was too slow for 8 hours a week).
**Time budget:** about 8 hours a week.
**Last updated:** 2026-11-12 (switched to learning mode v3: three tiers; 20 open questions in the Review queue move to the weekly review)
**Where this file lives:** `docs/Learning-Path.md` in the repo (for Claude Code) and `claude/Learning-Path.md` in the Claude Project (for chats). Keep both copies the same (Decision #22). The build plan is copied the same way: `docs/Roadmap.md` in the repo and Roadmap.md in the Claude Project. Phase and step numbers in this file follow that Roadmap (phases 0–12, steps like 1.9).
**Scope (Decision #16):** every industry topic is built inside AIWebLeadManager (Roadmap.md Phases 0–12). The RAG and agent side demos are now project modules (Phase 5 knowledge base, Phase 9 sales agent). No separate side-demo repos.
**Check questions (v3):** only for Tier 1 steps, 2–3 at the end of the step. None for Tier 2 or Tier 3. Misses go to the Review queue below and are asked in the weekly review.
**Review scheduling (v3):** one weekly review of about 20 minutes. No next-day review + drill.

## Learning mode v3: the three tiers (Decision #32, 2026-11-12)
Claude names the tier and the reason at the start of every Roadmap step. I can move a step up or down. Roadmap steps carry a tier label (T1, T2, T3) once their phase has been labelled.

| Tier | Which steps | Who writes the code | What Claude gives me | Check questions |
|---|---|---|---|---|
| **1. Most important** | Core Gen AI path: prompt design, structured output, lead qualification logic, evals, RAG, tool use and agents, cost control | Claude writes most of it; I write the specific core part from hints | Deep explanation of the code | 2–3 at the end of the step |
| **2. Medium** | Supporting Gen AI and backend work I should be able to describe | Claude writes all of it | Explanation of the code and the list of files changed | None |
| **3. Low** | Plumbing, config, boilerplate, scaffolding | Claude writes all of it | 2–3 lines: what was added and why | None |

**Default mapping from the Roadmap tags:** `[me]` steps are Tier 1 or Tier 2 (Claude decides per step and says why), `[cc]` steps are Tier 3 unless labelled otherwise, `[lead]` steps stay mine (design docs, demos, customer work).

**Rule that makes this work:** the topics interviews focus on must stay in Tier 1. If one of them is about to be done as Tier 2, Claude says so before starting.

### What v3 costs me and how each gap is covered
| Gap | Cover | How often | Time |
|---|---|---|---|
| Writing code from a blank file | Rebuild the most important Tier 1 piece of the phase from scratch, no hints, then strict review | Once per phase | ~1 h |
| Python fluency | Short Python exercise using code from the project (Drill track below) | Twice a week | 15–20 min each |
| Debugging | Claude gives me a real bug in the project to find and fix alone | Once per phase | 30–45 min |
| Shallow Tier 2 and 3 knowledge | I explain the whole phase design back in 5 minutes; Claude corrects the gaps | End of each phase | 15 min |
| Feeling I understand when I don't | The weekly review is me explaining and answering, not Claude re-explaining | Weekly | 20 min |

**Deployment (Decision #33, 2026-11-12):** I want to learn deployment, but after the project build is complete, not during it. Phase 11 (production deployment) is where it is learned. Open point to confirm: keep the first deploy (step 4.15) as a Tier 3 step so there is a live demo link before I apply, with the learning left for later.

## Timeline and job switch (decided 2026-10-27; phases renumbered 2026-10-29)
Weekly split (v3): project work ~6.5 h · Python exercises ~40 min · weekly review ~20 min · per-phase extras (rebuild, bug hunt, explain-back) ~30 min averaged.

| Milestone | Target |
|---|---|
| Phase 1 done: first chat round trip (web → api → ai → LLM) | Early December 2026 |
| Phase 2 done: PostgreSQL + conversation history, Docker, CI | January 2027 |
| Interview prep starts alongside (LLM system design, Python without AI) | February 2027 |
| Resume + LinkedIn updated; 2–3 businesses try the chatbot; talk to recruiters | March 2027 |
| **After April appraisal, start applying** | April 2027 |
| Interviews (check notice period) | May–June 2027 |
| Phases 3–5 + first deploy (step 4.15) = interview core: streaming/LLM theory, extraction + evals, RAG | To re-plan |
| Phases 6–12: widget, tenancy, analytics, agents, cost lab, production, pilot | To re-plan |

**Status 2026-11-02:** Phase 1 has 14 of 15 steps done (1.1–1.14); the full round trip web → api → ai → Claude works in the browser. Left: only the recorded demo (1.15, `[lead]`); the README run guide is on `main`. That's about a month ahead of the early-December target. Later dates haven't been moved yet (see the re-plan note below). (Monthly check on 2026-11-01: 9 of 15 done, no dates moved.)

**Re-plan needed:** the old dates assumed extraction + evals as Phase 3 by March 2027, RAG and agent side demos by April, and the full project by June–July 2027. Since Decisions #16–17, Phase 3 is streaming/reliability/theory, extraction is Phase 4, RAG is Phase 5 and agents are Phase 9, all inside this project. Set new dates for Phases 3–12 before Phase 2 ends, now using the faster v3 pace. Keep the last 4–6 weeks before April for interview preparation (mock interviews on my own project, system design practice, recorded demo).

Rules: consistency over long sessions. If a week slips, keep the Python exercises and the weekly review going. Don't wait for the project to be "finished" before applying.

## The habits (v3)
| Habit | How often | Time | Where |
|---|---|---|---|
| Project work (three tiers) | Build sessions | ~6.5 h a week | Claude Code, this repo |
| Python exercise | Twice a week | 15–20 min | Claude chat (phone or PC) |
| Weekly review | Once a week | ~20 min | Claude chat |
| Blank-file rebuild + bug hunt + explain-back | Once per phase | ~2 h total | PC |
| Design doc + demo | Every phase | 1 hr each | Before the phase / after it |
| Interview practice | Once a week from Phase 3 | 30 min | Phone or PC |

## Who writes what (project)
- **Tier 1** (core Gen AI path): Claude writes most of the code and leaves the specific core part for me. I write that part from hints (which function, idea or doc page), Claude reviews it and I fix it. If I'm stuck after one try, Claude shows the solution and I explain it back. Then Claude explains the full code deeply.
- **Tier 2**: Claude writes all of it, explains the code and lists every file it changed.
- **Tier 3**: Claude writes all of it and gives a 2–3 line summary. It tells me what to test.
- **Lead work** `[lead]` (design docs, schemas, eval sets, demos, customer work): I do it; Claude reviews like a senior engineer or a customer would.

## 1. Python exercises (15–20 min, twice a week)
1. I say **"give me a Python exercise"** (Claude checks the Drill log below).
2. Claude gives one small task based on code from the project + a short hint (function or idea, never code).
3. I write it **without AI** (official docs are allowed) and paste it back.
4. Claude reviews strictly: bugs, edge cases, non-Pythonic code, what would break.
5. I fix it myself. Claude logs the result in the Drill log.

**Level up** after 3 exercises in a row pass with only small fixes. One that needed a big fix gets a similar exercise next time.

### Drill track
- **L1 Python for Gen AI:** functions, lists/dicts of messages, copying vs mutating, validation + `ValueError`, `json.loads/dumps`, `try/except`, f-strings, classes, `dataclass`/pydantic, type hints, `async`/`await`, generators (`yield`)
- **L2 LLM calls:** SDK call with system prompt + messages, `max_tokens`, `stop_reason`, token usage, cost, API errors, retry with backoff, timeouts, streaming events, provider interface
- **L3 Structured output:** JSON output, parsing + validating with pydantic, retry on bad JSON, structured output via a tool schema, few-shot examples
- **L4 Evals:** test-case list, running cases, field-match scoring, LLM-as-judge, simple report, comparing two prompt versions
- **L5 RAG:** chunking, embeddings, cosine similarity by hand, top-k, BM25 idea, reciprocal rank fusion, reranking, prompt with context, citations, recall@k
- **L6 Safety:** injection checks, PII redaction (regex), moderation call, output validation rules, rate-limit counter
- **L7 Agents:** tool schema, handling `tool_use`, sending `tool_result`, loop until done, max-iterations guard, approval step, a tiny MCP tool
- **L8 Production & cost:** prompt caching, semantic cache lookup, latency + cost logging, percentiles, batch requests
- **L9 Model lab:** Hugging Face `transformers` pipeline, tokenizer use, dataset prep for fine-tuning, accuracy/precision/recall on a classifier

## 2. Weekly review (~20 min)
I do the explaining. Claude asks, listens and corrects.
1. Open questions from the Review queue below (one-line answers), oldest first, as many as fit.
2. I explain this week's Tier 1 steps in my own words (2 minutes each).
3. Claude corrects gaps, clears answered questions and notes what to repeat next week.

## 3. Per-phase blank-file rebuild (~1 h, once per phase)
New file, no AI, docs allowed. I rebuild the most important Tier 1 piece of the phase, then paste it to Claude for a strict review. Candidates, picked to match the phase:
- [ ] Call an LLM: system prompt, messages, max tokens, error handling, print tokens + cost
- [ ] Retry with backoff + timeout around an LLM call
- [ ] Streaming: print tokens as they arrive; FastAPI SSE endpoint
- [ ] Structured JSON output: extract name/company/need, validate, retry on bad output
- [ ] Eval script: 10 test cases, run, score, print a report
- [ ] Simple RAG: chunk a text file, embed, top-3 search, answer with sources
- [ ] Hybrid search: keyword + vector results merged with RRF
- [ ] Tool-calling loop: 2 tools, loop until done, step limit
- [ ] Tiny MCP server with one tool
- [ ] PII redaction + injection check function with tests
- [ ] Fine-tune a small text classifier on Colab and report accuracy
- [ ] FastAPI endpoint wrapping one of the above, with validation, in a Dockerfile

## 4. Per-phase bug hunt and explain-back
- **Bug hunt:** Claude puts one realistic bug into a branch of the project (or picks a real one). I find and fix it alone, then explain how I found it.
- **Explain-back:** at the end of the phase I explain the whole phase design in 5 minutes, including the Tier 2 and Tier 3 parts. Claude corrects the gaps.

## 5. Design doc + demo habit (every phase, from Phase 2)
- **Before the phase:** one page: goal, how it works (diagram), main decisions + alternatives, risks, how I'll test it. Claude reviews it like a senior engineer.
- **After the phase:** 3–5 min screen recording: what it does, one hard problem I solved. Save the link in Progress below.

## 6. Interview practice (weekly from Phase 3)
- LLM system design: one question per week (e.g. "design a support bot for 10k companies"), answered using my project's real decisions.
- Theory questions: "teach me topic X with a quiz" on LLM theory topics.
- Coding: one easy/medium Python problem per week (lists, dicts, strings, sorting).
- Behavioural / FDE: tell the story of one decision or one bug from the project in 2 minutes.

## Project per-step routine (v3)
1. Pick the step from `docs/Roadmap.md` (same as Roadmap.md in the Claude Project) and give Claude its step number, e.g. "step 2.5".
2. Claude names the tier and why. I can change it.
3. **Tier 1:** short explanation of what we're building and why → Claude writes the code around the core part → hints → I write the core part → review → I fix it → deep explanation of the full code → what to test → 2–3 check questions. Misses go to the Review queue.
4. **Tier 2:** Claude writes it → explains the code and lists the files changed → what to test.
5. **Tier 3:** Claude writes it → 2–3 line summary → what to test.
6. End of session: short summary → Progress below; tick the step in both Roadmap copies; update the Review queue, Decisions.md and the Build Map page.

### How I cross-check a recommendation
Use at least one:
- Quick experiment: change the prompt/limit, send 3 real messages, compare results.
- Official docs (pricing, model behaviour, API reference).
- Ask: "What's the downside of this option, and what's the alternative?"

### "I write it" tasks in the project (Phase 1, done under v2)
Step numbers are the Roadmap's. From Phase 2 on, the core parts I write are named per Tier 1 step.
- [ ] 1.6 `llm.py`: read `settings.llm_max_tokens` instead of the hard-coded 1024 — committed in b2c67b1; if Claude Code wrote it, redo it as a Python exercise
- [x] 1.7 `reply_text`: log a warning when `stop_reason == "max_tokens"` (0ede8c6)
- [x] 1.8 Log input/output tokens + cost + latency per call, tagged by task (Decision #9): I wrote it with hints in 4 small tasks; Claude Code did the final style cleanup and the test fake (bea142a, merged in PR #2)
- [x] 1.9 Request model by task name from a config map (Decision #8), 2026-11-01
- [x] 1.10 Retry with exponential backoff + timeout on the LLM call, 2026-11-02: I wrote `is_retryable` (solution given after 2 tries), `backoff_delay` and the loop; Claude Code fixed the wiring (the loop called itself) and wrote the tests
- [ ] (no step number) Tweak the system prompt in `prompts.py` and compare 3 test conversations

### Catch-up: understand what's already built (services/ai)
Under v3 this is a Tier 2 walkthrough: Claude explains `services/ai` file by file, starting with how one /chat request flows through the code; `prompts.py` and `llm.py` get the deep explanation. The AI Service Code Guide doc (updated 2026-11-01 for step 1.8) covers the same files.
- [ ] config / settings (.env loading)
- [ ] prompts.py (system prompt — most important Gen AI file)
- [ ] llm.py (LLMClient, request to Claude, usage + cost log, reply back)
- [ ] main.py (/health, /chat, validation, errors)
- [ ] tests (fake LLM)

## Topics — learn each right before the phase that needs it
**Tick a topic only when:** (1) I can explain it in my own words, and (2) for Tier 1 topics, I wrote the core part or the per-phase rebuild for it and passed Claude's check questions (at the end of the step or in the weekly review). Phone sessions: "teach me topic X with a quiz".

### Phase 1 — Local prototype
- [ ] How LLM APIs work: messages, roles, temperature, max tokens, stop_reason
- [ ] Tokens and pricing: input vs output tokens, cost per conversation (built in step 1.8; two 1.8 questions still open)
- [ ] Prompt basics: clear instructions, examples, output format
- [ ] Keeping API keys server-side; why the browser never calls the LLM (built in 1.11–1.13: only `services/ai/.env` holds the key; `VITE_*` values end up in the browser bundle)
- [ ] Python for AI: type hints, pydantic, async/await
- [ ] Retries, backoff and timeouts for API calls (built in 1.10, timeout chain in 1.14; 7 questions open in the Review queue)

### Phase 2 — Persistence
- [ ] Context windows and conversation memory; truncation vs summarization
- [ ] Relational modeling + SQL for chat data
- [ ] Docker basics: images, containers, compose
- [ ] CI basics: GitHub Actions

### Phase 3 — Streaming, reliability, theory
- [ ] Tokenization (BPE idea, why languages and numbers cost differently)
- [ ] Transformers and attention at whiteboard level; next-token prediction
- [ ] Sampling: temperature, top-p, determinism
- [ ] Why models hallucinate
- [ ] Training stages: pre-training, instruction tuning, RLHF
- [ ] Streaming and Server-Sent Events
- [ ] Multi-provider design, fallbacks, open models (Ollama)

### Phase 4 — Extraction, scoring, evals
- [ ] Structured output / JSON schemas / tool calling
- [ ] Extraction vs classification vs scoring; rules + LLM judgment
- [ ] Validating outputs against hallucination
- [ ] Evals: golden sets, per-field metrics, LLM-as-judge and its biases
- [ ] Few-shot prompting and prompt versioning
- [ ] Background jobs and queues
- [ ] Model routing; batch APIs

### Phase 5 — RAG
- [ ] Embeddings and cosine similarity
- [ ] Vector databases and pgvector indexes
- [ ] Chunking strategies
- [ ] Hybrid search (keyword + vector), reciprocal rank fusion
- [ ] Reranking
- [ ] Retrieval metrics: recall@k, MRR, faithfulness
- [ ] Grounding, citations, "I don't know" behaviour

### Phase 6 — Widget & guardrails
- [ ] Prompt injection: direct and indirect
- [ ] OWASP Top 10 for LLM applications
- [ ] Moderation and output validation
- [ ] PII detection and redaction
- [ ] Multimodal input (images, PDFs)

### Phase 7 — Multi-tenancy
- [ ] Auth: sessions vs tokens vs auth providers
- [ ] Multi-tenant design: tenant_id everywhere, row-level security
- [ ] Tenant isolation in RAG

### Phase 8 — Analytics & observability
- [ ] LLM tracing and observability
- [ ] Product analytics and the data flywheel (feedback → evals)
- [ ] A/B testing basics
- [ ] pandas for log and eval analysis

### Phase 9 — Agents & integrations
- [ ] Agent loop, step limits, failure handling
- [ ] Agent frameworks (LangGraph / Claude Agent SDK): what they add and hide
- [ ] MCP: servers, tools, resources
- [ ] Human-in-the-loop approval
- [ ] Webhooks and OAuth
- [ ] Agent evals

### Phase 10 — Cost, performance, model lab
- [ ] Prompt caching and semantic caching
- [ ] Latency: time to first token, percentiles, load testing
- [ ] Fine-tuning vs RAG vs prompting; LoRA
- [ ] Distillation
- [ ] Serving open models (vLLM, quantization at concept level)

### Phase 11 — Production (deployment is learned here, after the build)
- [ ] Containers in the cloud (AWS or GCP), managed DB, secrets
- [ ] CI/CD pipelines
- [ ] Infrastructure as code (Terraform basics)
- [ ] Monitoring and alerting
- [ ] Security review and red-teaming
- [ ] Data privacy basics (DPDP Act, GDPR), retention and deletion

### Phase 12 — FDE
- [ ] Customer discovery and scoping
- [ ] Success metrics and stakeholder updates
- [ ] Integrating with customer systems
- [ ] Debugging unfamiliar codebases
- [ ] Demos and technical writing

## Review queue (missed check questions → weekly review)
Claude asks these in the weekly review; mark them done when answered correctly. Answers in brackets are for Claude, so cover them when you review yourself.

| Added | From step | Question | Status |
|---|---|---|---|
| 2026-10-31 | Drill L1 `build_messages` | Why does `history + [msg]` leave `history` unchanged, but `history.append(msg)` changes it? | open |
| 2026-10-31 | Drill L1 `build_messages` | Why `+ [msg]` and not `+ msg`? What does `append` do if you pass it a list? | open |
| 2026-10-31 | Drill L1 `build_messages` | Shallow copy: after `result = history + [msg]`, if you set `result[0]["content"] = "x"`, what is `history[0]["content"]`? | open |
| 2026-10-31 | Drill L1 `build_messages` | Why does pydantic `min_length=1` not catch `"   "`? Where should the blank check live in the project (function vs model validator)? | open |
| 2026-10-31 | 1.8 | Why is the usage log line placed *before* `reply_text(response)`? (`raise` on refusal stops the function; billed tokens would go unlogged) | open |
| 2026-10-31 | 1.8 | Besides the model generating, what is inside the measured latency? (network round trip, queueing, reading input tokens, SDK silent retries) | open |
| 2026-11-01 | 1.9 | `def add_lead(name, leads={})` called with "Asha" then "Ravi": what does the 2nd call return, and why? What does pydantic `Field(default_factory=...)` fix? (`{'Asha': True, 'Ravi': True}`: the default `{}` is created once at `def` time and shared by every call; `default_factory` calls the function to make a **new** dict for each instance) | open |
| 2026-11-01 | 1.9 | Why do callers pass a task name, not a model name? One benefit for Phase 4 extraction. (change a task's model in one config line, no route changes; cost per task in logs) | open |
| 2026-11-01 | 1.9 | `LLM_MODEL=claude-sonnet-5-5`, map `{"chat": "claude-haiku-5-5"}`: which model for `/chat`, which for `task="summary"`? (chat → Haiku, the map wins; summary → Sonnet fallback + warning) | open |
| 2026-11-01 | 1.9 | Main risk of fallback + warning vs raise, and how you'd notice it in production? (typo runs silently on the default model; spot the WARNING / `model:` in usage logs, alert on it) | open |
| 2026-11-01 | 1.9 | Why must `task = task or "unknown"` run before `model_for_task(task)`? (the lookup, warning and usage log must all see the same normalised name) | open |
| 2026-11-01 | 1.9 | In a test, what goes wrong with `settings.llm_model = "x"` instead of `monkeypatch.setattr`? (`settings` is shared, so the fake value leaks into later tests and they depend on run order) | open |
| 2026-11-01 | 1.9 | `%s` vs `%r` in logging, and why `%s`+args works in `logger.warning` but not in `raise SomeError(...)`? (`%r` = repr, shows quotes so `''`/spaces are visible; exceptions don't format, they store the args as a tuple, so use f-strings there) | open |
| 2026-11-02 | 1.10 | Claude takes 25s and the timeout is 20s: which error class is raised, and does `is_retryable` return True? (`APITimeoutError`, a child of `APIConnectionError`, so `isinstance` matches it: True) | open |
| 2026-11-02 | 1.10 | Why `await asyncio.sleep` and not `time.sleep` in the retry loop? (`time.sleep` blocks the event loop, so every visitor and `/health` freeze; `asyncio.sleep` pauses only this request) | open |
| 2026-11-02 | 1.10 | SDK `max_retries` vs our `max_attempts`: why must the SDK get 0? (otherwise retries stack: 3 attempts × 3 SDK calls = up to 9 calls, and the SDK's retries are invisible in logs) | open |
| 2026-11-02 | 1.10 | Why is a 401 not retried, and what would the visitor feel if it were? (bad key fails the same way every time; they'd wait through all backoff for a 503 we knew about on call 1) | open |
| 2026-11-02 | 1.10 | Delays for attempts 1, 2, 3, 10 without jitter, and why jitter? (0.5, 1, 2, 8 capped; spreads many clients' retries so they don't all hit at the same moment) | open |
| 2026-11-02 | 1.10 | Explain `_create_with_retries` line by line: why `return` inside `try`, why a bare `raise`, why catch `anthropic.APIError` not `Exception`? (first success leaves; bare `raise` keeps the original error so `generate` maps it to 502/503; narrow except lets our own bugs surface) | open |
| 2026-11-02 | 1.10 | Worst-case wait for one `/chat` with 20s timeout and 3 attempts, and why it matters for step 1.14? (~3×20 + ~1.5s ≈ 61s; the Node API timeout must be longer) | open |

## Drill log (Python exercises)
Current level: **L1** · Passes in a row: 0

| Date | Level | Drill | Result | What to fix / repeat |
|---|---|---|---|---|
| 2026-10-27 | L1 | `build_messages(history, new_text)` — return new list, ValueError on blank | given, not done yet | — |
| 2026-10-31 | L1 | `build_messages(history, new_text)` (re-offered) | **Big fix — solution given.** Try 1: mutated `history` with `append`, no blank check, nested list via `to_claude_messages`, mixed types, docstring claimed system prompt. Try 2 (after seeing the solution): copy fixed with `+`, still no blank check, `chatMessage` lowercase. Final solution given on request; not explained back. | Similar exercise next time, written without help: copying vs mutating + validation first (e.g. `add_assistant_reply(history, text)` or `trim_history(history, max_messages)`). Always add the `ValueError` check first. |

## Per-phase log (rebuild, bug hunt, explain-back)
| Phase | Rebuild | Bug hunt | Explain-back | Notes |
|---|---|---|---|---|

## Progress (session summaries, demo links)
- **2026-10-31 · Phase 1, step 1.8 done** (token/cost/latency logging; bea142a, merged into `main` with PR #2 as 46003c0)
  1. `response.usage` gives `input_tokens`/`output_tokens`; the API counts them, not us. "Hi" cost ~208 input tokens because the ~180-token system prompt is sent on every call.
  2. The LLM is stateless: every turn re-sends the whole history, so input cost grows each turn.
  3. Cost = tokens × price per 1M; output is 5× input on Haiku 5.5 ($0.10 / $0.50). One "Hi" ≈ $0.00005.
  4. Latency with `time.perf_counter()` (not `time.time()`), seconds × 1000 = ms; it measures what the user waited (network, queue, retries), not model speed.
  5. Logging style: `%s` placeholders not f-strings, INFO not WARNING for normal events, log before anything that can `raise`; tag calls with `task` and pass it as a keyword argument.
- **2026-11-01 · Phase 1, step 1.9 done** (model by task from a config map; merged in PR #3)
  1. Callers name the task (`"chat"`), config picks the model: `llm_models_by_task` in `config.py`, looked up by `model_for_task` in `llm.py`. Changing a task's model is now one line of config (or `.env` as JSON).
  2. Unknown task → fall back to `LLM_MODEL` + WARNING (a typo can't 503 the visitor); the risk is a silent wrong model, so the warning names the task and the fallback.
  3. Mutable defaults: `={}` is created once and shared; pydantic `Field(default_factory=lambda: {...})` makes a new dict per instance.
  4. Logging uses `%s`/`%r` + args (`%r` shows quotes, so empty or odd keys are visible); exceptions use f-strings because they don't format args.
  5. Removing a constructor arg can pass startup and crash on the first request (`Depends` builds the client lazily); `monkeypatch` + `caplog` test config lookups and log lines without leaking state.
- **2026-11-02 · Phase 1, step 1.10 done** (retry + backoff + timeout; merged in PR #5)
  1. Temporary errors (connection/timeout, 408, 409, 429, 5xx) are worth a retry; permanent ones (400, 401, 403, 404) are not. `is_retryable` checks the class with `isinstance`, then the number with `status_code`.
  2. Exponential backoff doubles the wait (0.5, 1, 2 … capped at 8s); jitter (`random.uniform(0.5, 1.0)`) spreads clients out. Linear (`0.5 * attempt`) is not exponential.
  3. The SDK already retries (default 2) and waits up to 10 minutes; we set `max_retries=0` and `timeout=20` so our loop is the only one and it shows in the logs.
  4. Bare `raise` re-raises the original error so `generate` still maps it to 502/503; `await asyncio.sleep` pauses one request, `time.sleep` freezes the server.
  5. Worst case ≈ 61s per `/chat`; we ignore `retry-after`, and retries are only safe because chat has no side effects (idempotency).
- **2026-11-02 · Phase 1, steps 1.11–1.14 done (`[cc]` plumbing, light routine)**: Express API proxy (PR #6), React chat page (PR #7), per-service `.env` files (1.13) and friendly errors (1.14), merged in PR #8; README run guide on `main` (8ed38b9). Takeaways: timeouts get longer at each layer (AI ~61 s < API 65 s < browser 70 s); visitors see friendly text while the technical reason goes to logs; `except` order matters for child classes (`APITimeoutError` before `APIConnectionError`).
- **2026-11-12 · Switched to learning mode v3** (three tiers, Decision #32). v2 was too slow for 8 hours a week. Deployment learning moved to after the build (Decision #33). Phase 2 steps labelled with tiers in the Roadmap.
- (add session summaries and demo links here)

## CLAUDE.md
The "How to work with me (learning mode v3, from 2026-11-12)" block at the top of the repo `CLAUDE.md` is the Claude Code version of this method. If the method changes here, change that block too.
