# GenAI Learning Path (tied to the build)

**Goal (updated 2026-10-27):** move from web developer (3 yrs) to AI Engineer / FDE. Learn Gen AI properly and be able to **write** the Gen AI code myself, not just read it. Taking longer is fine; learning comes before speed.
**Learning mode v2 starts:** Wednesday 2026-10-28.
**Time budget:** about 8 hours a week.
**Where this file lives:** `docs/Learning-Path.md` in the repo (for Claude Code) and in the Claude Project (for chats). Keep both copies the same. The build plan is copied the same way: `docs/Roadmap.md` in the repo and Roadmap.md in the Claude Project. Phase and step numbers in this file follow that Roadmap (phases 0–12, steps like 1.8).

## Timeline and job switch (decided 2026-10-27; phases renumbered 2026-10-29)
Weekly split: daily drill ~1 h (10 min a day) · weekly blank-file build ~1 h · project work ~6 h.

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

**Re-plan needed:** the old dates assumed extraction + evals as Phase 3 by March 2027, RAG and agent side demos by April, and the full project by June–July 2027. Since Decisions #16–17, Phase 3 is streaming/reliability/theory, extraction is Phase 4, RAG is Phase 5 and agents are Phase 9, all inside this project. Set new dates for Phases 3–12 before Phase 2 ends.

Rules: consistency over long sessions. If a week slips, keep the daily drill going. Don't wait for the project to be "finished" before applying.

## The three habits
| Habit | How often | Time | Where |
|---|---|---|---|
| Daily drill | Every day | 5–10 min | Claude chat (phone or PC) |
| Weekly blank-file build | Once a week | 30–60 min | PC, new file, no AI |
| Project work (learning mode) | Build sessions | as needed | Claude Code, this repo |

## Who writes what (project)
- **Gen AI code** (LLM calls, prompts, messages, tokens/cost, structured output, tool calling, RAG, evals): **I write it first.** Claude gives hints (which function, idea or doc page), not code, then reviews strictly and I fix it. Full solution only after two tries and only if I ask.
- **Plumbing** (routes, config, scaffolding, Express, Vite, test setup): Claude Code writes it, explains briefly, tells me what to test.
- If I ask Claude to just write Gen AI code to save time: it reminds me once; if I insist, it writes it and I explain it line by line.

## 1. Daily drill (5–10 min)
1. Say: **"give me today's drill"** (Claude checks the Drill log below for my level).
2. Claude gives one small task + a short hint (function or idea, never code).
3. I write it **without AI** (official docs are allowed) and paste it back.
4. Claude reviews strictly: bugs, edge cases, non-Pythonic code, what would break.
5. I fix it myself. Claude logs the result in the Drill log.

**Level up** after 3 drills in a row pass with only small fixes. A drill that needed a big fix gets a similar drill next day.

### Drill track
- **L1 Python for Gen AI:** functions, lists/dicts of messages, copying vs mutating, validation + `ValueError`, `json.loads/dumps`, `try/except`, f-strings, basic classes, `dataclass`/pydantic models, `async`/`await`
- **L2 LLM calls:** SDK call with system prompt + messages, `max_tokens`, reading `stop_reason`, reading token usage, computing cost, handling API errors, retry with backoff, streaming
- **L3 Structured output:** asking for JSON, parsing + validating with pydantic, retry on bad JSON, structured output via a tool schema
- **L4 Tool calling / agents:** defining a tool schema, handling a `tool_use` block, sending `tool_result` back, loop until done, max-iterations guard
- **L5 RAG:** chunking text, embeddings (concept + API), cosine similarity by hand, top-k search, building a prompt with context, answering with sources
- **L6 Evals:** test-case list, running cases, field-match scoring, LLM-as-judge, simple report
- **L7 Production:** prompt-injection checks, PII redaction (regex), prompt caching, rate-limit counter, logging latency + cost

## 2. Weekly blank-file build (30–60 min)
New file, no AI, docs allowed. Then paste to Claude for a strict review. Repeat a build until it passes cleanly, then move on.
- [ ] Call an LLM: system prompt, messages, max tokens, error handling, print tokens + cost
- [ ] Structured JSON output: extract name/company/need from a message, validate, retry on bad output
- [ ] Tool-calling loop: 2 tools (e.g. weather, calculator), loop until the model is done
- [ ] Simple RAG: chunk a text file, embed, search top-3, answer with sources
- [ ] Eval script: 10 test cases, run, score, print a report
- [ ] FastAPI endpoint wrapping one of the above, with validation

## 3. RAG and agents (inside this project, Decision #16)
No separate side-demo repos. Interviews ask about these early, so they stay in the interview core.
- [ ] **RAG:** Phase 5 — the bot answers from the customer's documents, with sources
- [ ] **Agent:** Phase 9 — sales agent with tools, a step limit and human approval

## Project per-step routine
Full routine for Gen AI steps; light routine for plumbing.
1. Pick the step from `docs/Roadmap.md` (same as Roadmap.md in the Claude Project) and give Claude Code its step number, e.g. "step 1.8".
2. Claude explains what we're building and why, before coding.
3. Hints → **I write it** → Claude reviews → I fix it.
4. Claude explains any file it wrote/changed: what it does, how it connects, important parts.
5. Claude tells me what to test. I write my predicted result first, then run it. Sometimes break it on purpose and predict the error.
6. Check questions once, at the end of the step (Decision #21): 3–5 depending on the topic, more if it needs it; one follow-up each. Misses go to the Review queue below and are asked in the next day's review. Target ~45 min per step.
7. End of session: 5-point summary → Progress below; tick the step in both Roadmap copies; update Decisions.md. If a step was finished, Claude asks what time I'm free the next day for the review + drill.

**Light routine (plumbing):** short explanation → what to test → done.

### How I cross-check a recommendation
Use at least one:
- Quick experiment: change the prompt/limit, send 3 real messages, compare results.
- Official docs (pricing, model behaviour, API reference).
- Ask: "What's the downside of this option, and what's the alternative?"

### "I write it" tasks in the project (Phase 1)
Every `[me]` step in Roadmap.md is an "I write it" task; this list tracks Phase 1. Step numbers are the Roadmap's.
- [ ] 1.6 `llm.py`: read `settings.llm_max_tokens` instead of the hard-coded 1024 — committed in b2c67b1; if Claude Code wrote it, redo it as a drill
- [ ] 1.7 `reply_text`: log a warning when `stop_reason == "max_tokens"` — committed in 0ede8c6; tick only if I wrote it myself
- [x] 1.8 Log input/output tokens + cost + latency per call, tagged by task (Decision #9): I wrote it with hints in 4 small tasks; Claude Code did the final style cleanup and the test fake
- [ ] 1.9 Request model by task name from a config map (Decision #8) ← **next**
- [ ] 1.10 Retry with exponential backoff + timeout on the LLM call
- [ ] (no step number) Tweak the system prompt in `prompts.py` and compare 3 test conversations

### Catch-up: understand what's already built (services/ai)
Ask Claude Code: "Explain services/ai file by file in learning mode, starting with how one /chat request flows through the code."
- [ ] config / settings (.env loading)
- [ ] prompts.py (system prompt — most important Gen AI file)
- [ ] llm.py (LLMClient, request to Claude, reply back)
- [ ] main.py (/health, /chat, validation, errors)
- [ ] tests (fake LLM)

## Topics — learn each right before the phase that needs it
**Tick a topic only when all three are true:** (1) I can explain it in my own words, (2) I've written code for it without AI (drill, weekly build or project), (3) I passed Claude's check questions on it. Phone sessions: "teach me topic X with a quiz".
Phase numbers follow Roadmap.md (0–12). Each phase there has a full "Learn first" line; the topics below are the ones I tick.

### Before Phase 1
- [ ] How LLM APIs work: messages, roles (system/user/assistant), temperature, max tokens
- [ ] Tokens and pricing: input vs output tokens, estimating cost per conversation
- [ ] Prompt basics: clear instructions, examples, output format
- [ ] Keeping API keys server-side; why the browser never calls the LLM directly

### Before Phase 2
- [ ] Context windows and conversation memory; truncation vs summarization
- [ ] Relational modeling basics for chat data + SQL
- [ ] Docker basics and CI basics

### Before Phase 3
- [ ] LLM theory: tokenization, transformers and attention, sampling, context limits, why hallucination happens, pre-training / fine-tuning / RLHF
- [ ] Streaming and SSE; reliability patterns (timeouts, retries, provider fallback)

### Before Phase 4
- [ ] Structured output / JSON schemas / tool (function) calling
- [ ] Extraction vs classification vs scoring; combining rules with LLM judgment
- [ ] Hallucination in extraction and how to validate outputs
- [ ] Evals: building a small test set of conversations with expected leads; LLM-as-judge
- [ ] Few-shot prompts and prompt versioning

### Before Phase 5
- [ ] Embeddings, vector search, RAG (chunking, top-k, sources)
- [ ] Hybrid search, reranking, retrieval metrics

### Before Phase 6
- [ ] Prompt injection from website visitors (direct and indirect); system prompt hardening
- [ ] OWASP Top 10 for LLM apps; moderation; PII handling

### Before Phase 7
- [ ] Multi-tenant design: tenant_id everywhere, row-level security

### Before Phase 8
- [ ] Observability for LLM apps: logging prompts, latency, cost, failures; tracing

### Before Phase 9
- [ ] Agents: tool-use loop, step limits, failure handling
- [ ] MCP, human-in-the-loop, agents and tool use for CRM actions

### Before Phase 10
- [ ] Cost optimization: smaller models for simple steps, caching, routing
- [ ] Fine-tuning vs RAG vs prompting; LoRA; distillation

### Phases 11–12
- See the "Learn first" lines in Roadmap.md (cloud, CI/CD, security review, privacy law; discovery calls, scoping)

## Review queue
Check questions I missed (Decision #21). Claude asks these in the next day's review; mark them done when answered correctly.

| Date | Step | Question | Status |
|---|---|---|---|
| 2026-10-31 | 1.8 | Why is the usage log line placed *before* `reply_text(response)`? (`raise` on refusal stops the function; billed tokens would go unlogged) | open |
| 2026-10-31 | 1.8 | Besides the model generating, what is inside the measured latency? (network round trip, queueing, reading input tokens, SDK silent retries) | open |

## Drill log
Current level: **L1** · Passes in a row: 0

| Date | Level | Drill | Result | What to fix / repeat |
|---|---|---|---|---|
| 2026-10-27 | L1 | `build_messages(history, new_text)` — return new list, ValueError on blank | given, not done yet | — |

## Weekly build log
| Week of | Build | Result | Notes |
|---|---|---|---|

## Progress (session summaries)
- **2026-10-31 · Phase 1, step 1.8 done** (token/cost/latency logging)
  1. `response.usage` gives `input_tokens`/`output_tokens`; the API counts them, not us. "Hi" cost ~208 input tokens because the ~180-token system prompt is sent on every call.
  2. The LLM is stateless: every turn re-sends the whole history, so input cost grows each turn.
  3. Cost = tokens × price per 1M; output is 5× input on Haiku 5.5 ($0.10 / $0.50). One "Hi" ≈ $0.00005.
  4. Latency with `time.perf_counter()` (not `time.time()`), seconds × 1000 = ms; it measures what the user waited (network, queue, retries), not model speed.
  5. Logging style: `%s` placeholders not f-strings, INFO not WARNING for normal events, log before anything that can `raise`; tag calls with `task` and pass it as a keyword argument.
- (add 5-point session summaries here)

## CLAUDE.md block (copy of what's at the top of the repo CLAUDE.md)
```markdown
## How to work with me (learning mode v2, from 2026-10-28)

I'm a web developer (3 years) moving into AI Engineer / FDE roles. My goal is
to learn Gen AI properly and be able to WRITE the Gen AI code myself, not just
read it. Take as long as it needs: learning comes before speed.

Who writes what:
- Gen AI code (LLM calls, prompts, messages, tokens and cost, structured
  output, tool calling, RAG, evals): I write it first. Give me hints (which
  function, idea or doc page to use), not the code. Then review it strictly:
  bugs, edge cases, non-Pythonic code, what would break. Let me fix it myself.
  Show a full solution only after I've tried twice and ask for it.
- Plumbing (scaffolding, routes, config, wiring, Express, Vite, tests setup):
  you write it, give a short explanation of what was built and how it
  connects, and tell me what to test. No check questions needed.

For each Gen AI step:
1. Before coding: explain in simple words what we're building and why.
2. Hints -> I write it -> you review -> I fix it.
3. For any file you write or change, explain what it does (2-3 lines), how it
   connects to other files, and the important parts (Gen AI parts in more
   detail). Explain syntax only where I need it.
4. Tell me what to test. Ask me to predict the result before I run it.
   Sometimes suggest a way to break it on purpose and ask me to predict the error.
5. Check questions once, at the end of the step (not after every reply):
   3-5 depending on the topic, more if it needs it. Be strict: one follow-up
   for a vague or wrong answer. Questions I still miss go into the Review
   queue in docs/Learning-Path.md and are asked in the next day's review.
6. If there's a Gen AI decision (prompt wording, model, limits), give me your
   recommended option with a short reason AND its main downside.
   I'll cross-check it; wait for my OK before going ahead.
7. At the end of the session, give me a 5-point summary of what I learned
   and say which Learning-Path topics I could now tick. If I finished a step,
   ask what time I'm free tomorrow for the review + drill.

If I ask you to just write Gen AI code to save time, remind me of this rule
once. If I still want it, write it, then ask me to explain it line by line.

The build plan is in `docs/Roadmap.md` and my learning plan (drills, weekly
builds, topics, timeline, review queue) is in `docs/Learning-Path.md`. Read
both at the start of a session. When you say where we are, use the Roadmap's
phase and step numbers (for example "Phase 1, step 1.8"), not your own count.
At the end of a session, tick finished steps in docs/Roadmap.md and update
the Learning-Path logs and Progress section. Both files are copies of docs in
my Claude Project, so tell me what changed so I can sync them.
```
