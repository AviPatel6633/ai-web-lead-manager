# GenAI Learning Path (tied to the build)

**Goal (updated 2026-11-12, reworded 2026-12-08):** learn to build production Gen AI systems end to end, from this one project. The project must be finished and explainable by April 2027, so speed now matters as much as depth. Depth goes to the core Gen AI path.
**Learning mode v4 started:** Tuesday 2026-12-01 (three modes, Decision #34: I CODE, CLAUDE CODES, REVIEW ONLY; replaces the v3 tiers from 2026-11-12).
**Time budget:** about 8 hours a week.
**Last updated:** 2026-12-08 (session 5 Dec in progress: 2.1–2.3 done, 2.4 and 2.7 built and waiting for review, setup for 2.5 and 2.6 ready; practice packs added, section 7; concepts #44–#79 added; wording kept to the project)
**Where this file lives:** `docs/Learning-Path.md` in the repo (for Claude Code) and `claude/Learning-Path.md` in the Claude Project (for chats). Keep both copies the same (Decision #22). The build plan is copied the same way: `docs/Roadmap.md` in the repo and Roadmap.md in the Claude Project. Phase and step numbers in this file follow that Roadmap (phases 0–12, steps like 1.9). The progress log (`docs/Progress-Log.md`) and the current session plan (`docs/Session-Plan.md`) live only in the repo, because the scheduled runs read them there.
**Scope (Decision #16):** every industry topic is built inside AIWebLeadManager (Roadmap.md Phases 0–12). The RAG and agent side demos are now project modules (Phase 5 knowledge base, Phase 9 sales agent). No separate side-demo repos.
**Review scheduling:** one weekly review of about 20 minutes.

## What changed from v3 (2026-12-01)
- Three modes (I CODE, CLAUDE CODES, REVIEW ONLY) replace the T1–T3 tiers, and every remaining Roadmap step has one.
- I CODE never shows the answer; v3 showed the solution after one try.
- The check questions after each step are gone. Instead, every new concept gets a five-part explanation in every mode, tracked in the concept list.
- "Prepare session" and "finish session" replace the end-of-session updates in seven places; scheduled tasks prepare each plan on a `session/<date>` branch.
- Work is prepared ahead only when everything a step needs is done (dependency map in the Roadmap).
- The dated timeline and the Build Map page are gone; progress lives in `docs/Progress-Log.md`.
- Kept from v3: Python exercises, the weekly review, the per-phase rebuild, bug hunt and explain-back, design doc + demo, weekly practice.

## Learning mode v4: the three modes (Decision #34, 2026-12-01)
Every remaining Roadmap step has exactly one mode, written next to its step number. Claude names the mode at the start of the step, and I can change it.

**Start of every step:** so I never sit wondering where to begin, Claude opens with one short block:
- the step number, its mode and the goal in one line
- what Claude has already set up
- for I CODE: the file and function I write, and the test that must pass
- the new concepts this step brings, checked against the concept list

### I CODE
**Criteria:** a core Gen AI part I must be able to write myself from a blank file: prompts, conversation memory, streaming, structured output and validation, lead scoring logic, evals, embeddings and retrieval, tool-use loops, guardrail checks, caching. Also every step only I can do: design docs, schemas, eval sets, decisions, demos and customer work.
**How it runs:**
1. Claude writes everything around the core part (routes, config, wiring), plus a stub (function signature and docstring) and a failing test.
2. I write the core part. Claude gives hints, never the answer, one level at a time when I ask: (a) what the function must do, with its inputs and outputs; (b) which function, library or doc page to use; (c) the steps in plain English, no code.
3. Claude reviews: it points to the line and says what's wrong and why. It doesn't write the fix. If I'm still stuck, it splits the task into a smaller piece.
4. Done when the tests pass and the review finds nothing more.

The part I write is never prepared ahead of time (Roadmap.md, Preparing work ahead).

**Examples:** 2.5 token-based history truncation · 4.2 extraction via a tool schema / structured output.

### CLAUDE CODES
**Criteria:** something I must be able to explain and discuss trade-offs for, but don't need to write from scratch: the data layer, provider adapters, background jobs, framework rebuilds, model and provider comparisons, tracing, deployment (Phase 11, Decision #33).
**How it runs:** Claude writes it, then explains it properly: what it does, why it's built this way, how it connects to the rest and the key lines. It explains every new concept in the five parts below, lists every file it changed and tells me what to test. I ask questions as I need.

**Examples:** 2.3 database access layer in Node · 4.11 background job that runs extraction after a conversation ends.

### REVIEW ONLY
**Criteria:** plumbing or boilerplate where nothing Gen AI happens and there's little to discuss: setup, config, Docker and CI files, UI screens, CORS, wiring.
**How it runs:** Claude writes it, gives a summary of at most 5 lines, explains every new concept in the five parts below and shows the diff. I review it all, run what Claude tells me to test, and approve.

**Examples:** 2.1 Docker Desktop + `docker-compose` running PostgreSQL · 2.8 GitHub Actions CI.

### Explaining new concepts (every mode, never skipped)
A concept is any idea, pattern, library feature or tool that the concept list below doesn't have yet, for example SSE, row-level security, a Docker volume or a GitHub Actions job. If in doubt, it counts. Every new concept gets all five parts:
1. **What it is**, in plain words
2. **Why we need it here**
3. **How it works in our code**: the file and line numbers
4. **A comparison to something from web dev**, if one fits
5. **A common mistake, or a question to test myself**

When it happens:
- **CLAUDE CODES and REVIEW ONLY:** after Claude writes the code, before I review it.
- **I CODE:** parts 1, 2 and 4 before I write, so the explanation doesn't give away the answer; parts 3 and 5 once my code passes, pointing to the lines I wrote.
- A concept already explained gets a one-line reminder with its list number, not a second explanation. A concept marked **Not yet** gets the full five parts the first time a step touches it.
- At the end of the step, every new concept is added to the concept list.

**In every mode:** for a Gen AI decision (prompt wording, model, limits), Claude gives its recommended option with a short reason and the main downside, and waits for my OK.

### What the modes cost me and how each gap is covered
| Gap | Cover | How often | Time |
|---|---|---|---|
| Writing code from a blank file | Rebuild the most important I CODE piece of the phase from scratch, no hints, then strict review | Once per phase | ~1 h |
| Python fluency | Short Python exercise using code from the project (Drill track below) | Twice a week | 15–20 min each |
| Debugging | Claude gives me a real bug in the project to find and fix alone | Once per phase | 30–45 min |
| Shallow CLAUDE CODES and REVIEW ONLY knowledge | I explain the whole phase design back in 5 minutes; Claude corrects the gaps | End of each phase | 15 min |
| Feeling I understand when I don't | The weekly review is me explaining and answering, not Claude re-explaining | Weekly | 20 min |

**Deployment (Decision #33, 2026-11-12):** I want to learn deployment, but after the project build is complete, not during it. Phase 11 (production deployment) is where it is learned. Step 4.15 (first deploy) is REVIEW ONLY: an early live demo link, with the deployment learning left for Phase 11.

## The habits
| Habit | How often | Time | Where |
|---|---|---|---|
| Project work (three modes) | Build sessions | ~6.5 h a week | Claude Code, this repo |
| Python exercise | Twice a week | 15–20 min | Claude chat (phone or PC) |
| Weekly review | Once a week | ~20 min | Claude chat |
| Blank-file rebuild + bug hunt + explain-back | Once per phase | ~2 h total | PC |
| Design doc + demo | Every phase | 1 hr each | Before the phase / after it |
| Weekly practice | Once a week from Phase 3 | 30 min | Phone or PC |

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
2. I explain this week's I CODE steps in my own words (2 minutes each).
3. Claude corrects gaps, clears answered questions and notes what to repeat next week.

## 3. Per-phase blank-file rebuild (~1 h, once per phase)
New file, no AI, docs allowed. I rebuild the most important I CODE piece of the phase, then paste it to Claude for a strict review. Candidates, picked to match the phase:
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
- **Explain-back:** at the end of the phase I explain the whole phase design in 5 minutes, including the CLAUDE CODES and REVIEW ONLY parts. Claude corrects the gaps.

## 5. Design doc + demo habit (every phase, from Phase 2)
- **Before the phase:** one page: goal, how it works (diagram), main decisions + alternatives, risks, how I'll test it. Claude reviews it like a senior engineer.
- **After the phase:** 3–5 min screen recording: what it does, one hard problem I solved. Save the link in `docs/Progress-Log.md`.

## 6. Weekly practice (from Phase 3)
- LLM system design: one question per week (e.g. "design a support bot for 10k companies"), answered using my project's real decisions.
- Theory questions: "teach me topic X with a quiz" on LLM theory topics.
- Coding: one easy/medium Python problem per week (lists, dicts, strings, sorting).
- Storytelling: tell the story of one decision or one bug from the project in 2 minutes.

## 7. Practice packs (from 2026-12-08)
Every phase gets a `practice/phase-N/` folder that I can read on GitHub and practise from any browser, writing in any plain text editor. Nothing in it needs the project running.
- **I CODE steps:** a pack with the task and its rules, parts 1, 2 and 4 of every new concept (part 5 folded away until my code passes; part 3 comes when Claude points at my lines), a worked example done by hand, a check table, hints (a)–(c) in words and never code, a prompt to ask ChatGPT or Claude for a hint without the answer, and where it fits a standalone `starter.py` with self-checks that needs nothing installed. Claude checks that each starter fails when empty and passes with a private reference solution, which is then deleted and never committed.
- **CLAUDE CODES and REVIEW ONLY steps:** read-and-understand notes in `notes/`, every new concept in five parts, plus check-yourself questions.
- **Steps already done:** a pack to practise them again from a blank file, then compare with the repo.
- **The session on my PC:** the repo already has the stubs, the wiring and the tests (marked expected-to-fail so CI stays green), so a 2-hour session goes on putting my code in place and checking it. The plan is in the folder's README.
- `MY-NOTES.md` in the folder collects what I learned and my questions, for the weekly review.
- **Wording:** everything in the repo stays about the project and learning it, with no personal plans or notes about life outside the project (the repo is public).

## Prepare session (Decision #38)
When I say **"prepare session"**, Claude gives today's plan before any work starts. My session length isn't fixed: I can add hours ("prepare session 2 hours"); without them, Claude plans in blocks of about an hour, each ending at something working, so I can stop after any block.

Claude builds the plan from the next unticked Roadmap steps whose needs are done (dependency map), the Prepared ahead table and the concept list. Before planning, it checks that prepared branches still fit the current code; if one broke, the plan says so and includes redoing it.

The plan, in this order:
1. **Goal**: one line, plus the Roadmap step(s) and the mode of each.
2. **Concepts for today**: every new concept explained in the five-part format, ready to read. For I CODE, parts 1, 2 and 4 now and parts 3 and 5 after my code passes. Concepts already explained get a one-line reminder with their list number.
3. **Manual tasks for me**: code I write (for I CODE: the file, the function and the failing test), setup on my PC, and what to test.
4. **Code changes from Claude**: what's already prepared (and on which branch), and what Claude will write today, with the files.
5. **Definition of done**: the checks that prove the session is finished, such as tests passing, what I should see when I run it, and the step ticked.
6. **Time estimate**: per block and in total. With hours given, the plan fits them; without, it comes in blocks of about an hour. If a step is too big for one session, Claude splits it so the session still ends at something working and testable, and says what moves to the next session.

**Readable notes (2026-12-02):** every plan is also published as a doc I can read like notes, titled "Session <d Mon YYYY>: <the steps in a few words>", in the "Sessions" folder inside "AI Learning" on the Artifacts page. Its link goes on a `Notes:` line under `Status:` in `docs/Session-Plan.md`. It holds the goal, a table of the blocks, a drawing of the flow where there is one, the concept reminders, each new concept in five parts, and my tasks and the definition of done as tick-boxes. When the session is finished and merged, the next scheduled run adds a "How it went" section from its Progress-Log entry. Claude Code can't make these docs, so a plan made there gets only the `.md` file. From 2026-12-05 every scheduled run shows the notes doc as a card: a new plan gets a new doc, and a re-sent plan opens its existing doc, which the run creates first if the plan has none (for example one made in Claude Code).

## Scheduled sessions (Decision #39)
Two scheduled tasks run "prepare session" on their own, so a plan is waiting when I sit down: Monday to Friday before 8:00 AM and Saturday and Sunday before 2:00 AM (Asia/Kolkata). They run in the cloud on the GitHub repo, so my PC can be off.

Each run:
1. Reads `CLAUDE.md`, `docs/Roadmap.md`, `docs/Learning-Path.md` and `docs/Progress-Log.md` from `main`, and `docs/Session-Plan.md` and `docs/Progress-Log.md` from the newest `session/<date>` branch.
2. Treats the last session as finished only if its `Session-Plan.md` says "Status: finished" (or there is no plan yet), its `Progress-Log.md` entry marks every step in that plan as done, and its session branch is merged into `main`.
3. If the last session isn't finished: prepares nothing and sends me the unfinished step, what's left in it and the same plan again. If it's finished but not merged yet, sends a reminder to merge.
4. If it is finished: runs "prepare session" for the next step(s) whose needs are done, on a new branch `session/<date>` made from `main`. It writes only the CLAUDE CODES and REVIEW ONLY code (for I CODE steps, only the setup around my part), saves the plan to `docs/Session-Plan.md` with "Status: prepared" and a dated copy to `docs/sessions/<date>.md` (added 2026-12-03), publishes the readable notes in the "Sessions" folder, then commits and pushes that branch. If the last session's dated copy has no "How it went" yet, the run adds it there too.
5. Sends me a push notification with the plan or the reminder.

A run never commits to `main`, never merges and never writes I CODE parts. The session branch is the prepared work's own branch, so it isn't listed under Prepared ahead in the Roadmap.

`docs/Session-Plan.md` starts with these lines, then the plan:
```
Date: 2026-12-02
Branch: session/2026-12-02
Steps: 1.15 (I CODE), walkthrough (CLAUDE CODES)
Status: prepared
```
The status is `prepared` (plan ready), `in progress` (I stopped before the definition of done) or `finished`.

**Daily session files (added 2026-12-03):** `docs/Session-Plan.md` is overwritten every session, so each plan is also kept as `docs/sessions/<date>.md`: the same plan, with the header as a list and no `Status:` line (the status lives only in `Session-Plan.md`). Finish session adds a "How it went" section to it. Once the session branch is merged, every session is readable on GitHub in `docs/sessions/`, from any device.

## Finish session (Decision #39)
When I say **"finish session"** (in Claude Code on my PC, where my code is):
1. Update the docs: tick finished steps in `docs/Roadmap.md`; add a dated entry to `docs/Progress-Log.md` with the steps done (each marked done or partial), the concepts learned, what I wrote vs. what Claude wrote, my open doubts and the next step; add the same as a "How it went" section at the end of `docs/sessions/<date>.md`; add new concepts to the concept list; and tell me any decision to add to Decisions.md in the Claude Project.
2. Set `docs/Session-Plan.md` to "Status: finished" if the plan's definition of done is met. If it isn't, set "Status: in progress": the Progress-Log entry says "partial" and what's left, and the next scheduled run sends me the rest of the plan instead of a new one.
3. Commit and push everything on the session branch, so the next scheduled run can see it.
4. **Refresh the progress page, every time** (finished or in progress, never skipped; added 2026-12-02): on the session branch run `python tools/progress-page/build.py`, then publish `tools/progress-page/out/index.html` as a new version of the "AILearing Progress" artifact (https://claude.ai/artifact/LxnKkf8sqhqy16r1JvggW4), keeping its title. If this session can't publish artifacts (Claude Code on my PC may not have the tool), it says so plainly, and the next scheduled run rebuilds and publishes the page before anything else.
5. If the session is finished, give me the link to open the pull request into `main`. I merge it myself; the next run prepares the next step only after that.

## Project per-step routine
1. Open the plan a scheduled task prepared (or say **"prepare session"**, above), or pick a step from `docs/Roadmap.md` (same as Roadmap.md in the Claude Project) and give Claude its step number, e.g. "step 2.5".
2. Claude opens with the start block (step, mode, goal, what's set up and, for I CODE, where I write and which test must pass). I can change the mode.
3. Work through that mode's flow (see The three modes above).
4. End of session: say **"finish session"** (above).

### How I cross-check a recommendation
Use at least one:
- Quick experiment: change the prompt/limit, send 3 real messages, compare results.
- Official docs (pricing, model behaviour, API reference).
- Ask: "What's the downside of this option, and what's the alternative?"

### "I write it" tasks in the project (Phase 1, done under v2)
Step numbers are the Roadmap's. From Phase 2 on, what I write is set by the I CODE steps in the Roadmap.
- [ ] 1.6 `llm.py`: read `settings.llm_max_tokens` instead of the hard-coded 1024 — committed in b2c67b1; if Claude Code wrote it, redo it as a Python exercise
- [x] 1.7 `reply_text`: log a warning when `stop_reason == "max_tokens"` (0ede8c6)
- [x] 1.8 Log input/output tokens + cost + latency per call, tagged by task (Decision #9): I wrote it with hints in 4 small tasks; Claude Code did the final style cleanup and the test fake (bea142a, merged in PR #2)
- [x] 1.9 Request model by task name from a config map (Decision #8), 2026-11-01
- [x] 1.10 Retry with exponential backoff + timeout on the LLM call, 2026-11-02: I wrote `is_retryable` (solution given after 2 tries), `backoff_delay` and the loop; Claude Code fixed the wiring (the loop called itself) and wrote the tests
- [ ] (no step number) Tweak the system prompt in `prompts.py` and compare 3 test conversations

### Catch-up: understand what's already built (services/ai)
This is a CLAUDE CODES walkthrough: Claude explains `services/ai` file by file, starting with how one /chat request flows through the code; `prompts.py` and `llm.py` get the deep explanation.
- [x] config / settings (.env loading)
- [x] prompts.py (system prompt — most important Gen AI file): reminder only on 2026-12-02 (concept 3, old format); say "redo concept 3" for the five-part version
- [x] llm.py (LLMClient, request to Claude, usage + cost log, reply back)
- [x] main.py (/health, /chat, validation, errors)
- [x] tests (fake LLM)

Done 2026-12-02 on `session/2026-12-02` (Progress-Log entry of that date).

## Topics — learn each right before the phase that needs it
**Tick a topic only when:** (1) I can explain it in my own words, and (2) for I CODE topics, I wrote the code for it myself (in the step or the per-phase rebuild). Phone sessions: "teach me topic X with a quiz".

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

### Phase 12 — Pilot customer
- [ ] Customer discovery and scoping
- [ ] Success metrics and stakeholder updates
- [ ] Integrating with customer systems
- [ ] Debugging unfamiliar codebases
- [ ] Demos and technical writing

## Concept list
Every concept met in the project, so nothing is missed or explained twice. Claude checks it at the start of every step and adds new concepts at the end.
- **5-part** = explained with the five parts (date and step).
- **Old format** = explained before the five-part rule started on 2026-12-01. It counts as explained; I can say "redo concept N" to get the five-part version.
- **Not yet** = owed. Explained in full the first time a step touches it, or in the `services/ai` walkthrough.

| # | Concept | First met | Where in our code | Explained |
|---|---|---|---|---|
| 1 | The LLM is stateless: the full history is sent on every call | 1.2 | `services/ai/app/main.py` `chat()`; `llm.py` `to_claude_messages()` | Old format (1.8) |
| 2 | Messages, roles, and the system prompt as a separate field | 1.2 | `services/ai/app/schemas.py` `ChatMessage`; `llm.py` `ClaudeClient.generate()` | 5-part (2026-12-02, walkthrough) |
| 3 | The lead-qualifying system prompt | 1.3 | `services/ai/app/prompts.py` `SYSTEM_PROMPT` | Old format (1.3) |
| 4 | Tokens: input vs output, counted by the API | 1.8 | `services/ai/app/llm.py` `ClaudeClient.generate()` (`response.usage`) | Old format (1.8) |
| 5 | `max_tokens` and `stop_reason` (cut-off reply, refusal) | 1.7 | `services/ai/app/llm.py` `reply_text()` | Old format (1.7) |
| 6 | Cost per call from tokens × price | 1.8 | `services/ai/app/llm.py` `estimate_cost()`, `PRICES_PER_MTOK` | Old format (1.8) |
| 7 | Measuring latency with `time.perf_counter()` | 1.8 | `services/ai/app/llm.py` `ClaudeClient.generate()` | Old format (1.8) |
| 8 | The effort setting (`output_config`) | Phase 1 | `services/ai/app/llm.py` `ClaudeClient.generate()` | 5-part (2026-12-02, walkthrough) |
| 9 | Server-side fallback when a model declines (not on Haiku) | Phase 1 | `services/ai/app/llm.py` `ClaudeClient.generate()` | 5-part (2026-12-02, walkthrough) |
| 10 | Model per task from a config map, fallback with a warning | 1.9 | `services/ai/app/config.py` `llm_models_by_task`; `llm.py` `model_for_task()` | Old format (1.9) |
| 11 | The provider behind an interface (`Protocol`) | 1.2 | `services/ai/app/llm.py` `LLMClient`, `ClaudeClient` | 5-part (2026-12-02, walkthrough) |
| 12 | Retryable vs permanent errors | 1.10 | `services/ai/app/llm.py` `is_retryable()` | Old format (1.10) |
| 13 | Exponential backoff with jitter | 1.10 | `services/ai/app/llm.py` `backoff_delay()` | Old format (1.10) |
| 14 | The retry loop: `return` inside `try`, bare `raise`, narrow `except` | 1.10 | `services/ai/app/llm.py` `ClaudeClient._create_with_retries()` | Old format (1.10) |
| 15 | Timeout per attempt; the SDK's own retries turned off (`max_retries=0`) | 1.10 | `services/ai/app/llm.py` `ClaudeClient.__init__()` | Old format (1.10) |
| 16 | Idempotency: when a retry is safe | 1.10 | `services/ai/app/llm.py` `ClaudeClient._create_with_retries()` | Old format (1.10) |
| 17 | The timeout chain: each outer layer waits longer (~61 s < 65 s < 70 s) | 1.10 | `services/ai/app/llm.py`; `apps/api/src/app.ts`; `apps/web/src/api.ts` | Old format (1.10) |
| 18 | Exception classes as a family tree, and why `except` order matters | 1.14 | `services/ai/app/llm.py` `ClaudeClient.generate()` | 5-part (2026-12-02, walkthrough) |
| 19 | Turning provider errors into HTTP status codes (502, 503, 504) | 1.4 | `services/ai/app/main.py` exception handlers | 5-part (2026-12-02, walkthrough) |
| 20 | `async`/`await` and the event loop (`asyncio.sleep` vs `time.sleep`) | 1.10 | `services/ai/app/llm.py` `ClaudeClient._create_with_retries()` | Old format (1.10) |
| 21 | Request validation with pydantic (limits, turn order) | 1.4 | `services/ai/app/schemas.py` `ChatRequest.check_turn_order()` | 5-part (2026-12-02, walkthrough) |
| 22 | Settings from `.env` with pydantic-settings | 1.2 | `services/ai/app/config.py` `Settings` | 5-part (2026-12-02, walkthrough) |
| 23 | Mutable default values and `default_factory` | 1.9 | `services/ai/app/config.py` `llm_models_by_task` | Old format (1.9) |
| 24 | FastAPI dependency injection (`Depends`) and a cached client (`lru_cache`) | 1.2 | `services/ai/app/main.py` `chat()`; `llm.py` `get_llm_client()` | 5-part (2026-12-02, walkthrough) |
| 25 | Logging: `%s` placeholders, log levels, log before anything that can raise | 1.8 | `services/ai/app/llm.py` | Old format (1.8) |
| 26 | Testing with a fake LLM and pytest fixtures | 1.5 | `services/ai/tests/test_chat.py` `FakeLLM`, `use_llm` | 5-part (2026-12-02, walkthrough) |
| 27 | `monkeypatch` and `caplog` in tests | 1.9 | `services/ai/tests/test_chat.py` `fake_models`; `test_retry.py` `sleeps` | Old format (1.9) |
| 28 | The API proxy: the browser never talks to the AI service or the LLM | 1.11 | `apps/api/src/app.ts` `createApp()` | 5-part (2026-12-03, before 2.0) |
| 29 | Request timeouts with `AbortSignal.timeout` | 1.11 | `apps/api/src/app.ts` `createApp()`; `apps/web/src/api.ts` `sendChat()` | Not yet |
| 30 | Injecting `fetch` so tests need no network | 1.11 | `apps/api/src/app.ts` `createApp()` | Not yet |
| 31 | One `.env` per service, config checked at startup | 1.13 | `apps/api/src/config.ts` `loadEnvFile()`, `loadConfig()`; `services/ai/app/config.py` `ENV_FILE` | Not yet |
| 32 | The Vite dev proxy: one origin, so no CORS in development | 1.12 | `apps/web/vite.config.ts` | Not yet |
| 33 | `VITE_*` variables end up in the browser bundle | 1.13 | `apps/web/vite.config.ts` | Not yet |
| 34 | Friendly visitor errors vs the technical detail | 1.14 | `apps/web/src/api.ts` `messageForStatus()`, `ChatError`; `App.tsx` "Still thinking…" | Not yet |
| 35 | Context window: the most tokens one call can hold | 2.0 | `docs/Phase-2-Design.md` G1; the budget is applied in `services/ai` from 2.5 | 5-part (2026-12-05, 2.0) |
| 36 | Conversation memory: truncation vs rolling summarization | 2.0 | `docs/Phase-2-Design.md` D7, G2, G3; built in 2.5 and 2.6 | 5-part (2026-12-05, 2.0) |
| 37 | Relational modeling: tables, primary and foreign keys, one-to-many | 2.0 | `docs/Phase-2-Design.md` D1–D3; the first migration in 2.2 | 5-part (2026-12-05, 2.0) |
| 38 | Schema migrations | 2.0 | `docs/Phase-2-Design.md` D11; `apps/api/migrations/` from 2.2 | 5-part (2026-12-05, 2.0) |
| 39 | Docker images and containers | 2.0 | `docs/Phase-2-Design.md` D8; `docker-compose.yml` from 2.1 | 5-part (2026-12-05, 2.0) |
| 40 | docker-compose and named volumes | 2.0 | `docs/Phase-2-Design.md` D8–D10; `docker-compose.yml` from 2.1 | 5-part (2026-12-05, 2.0) |
| 41 | CI with a GitHub Actions workflow: events, jobs, runners, steps | 2.8 | `.github/workflows/ci.yml` | 5-part (2026-12-03, 2.8) |
| 42 | `npm ci`, the lockfile and dependency caching | 2.8 | `.github/workflows/ci.yml` (`npm ci`, `cache:`) | 5-part (2026-12-03, 2.8) |
| 43 | Linting with ruff | 2.8 | `services/ai/pyproject.toml` `[tool.ruff]`; `ci.yml` `ruff check .` | 5-part (2026-12-03, 2.8) |
| 44 | Docker Desktop and the WSL 2 backend | 2.1 | README troubleshooting; `docker-compose.yml` | 5-part (2026-12-05, 2.1) |
| 45 | Publishing a port, bound to localhost | 2.1 | `docker-compose.yml` `ports` | 5-part (2026-12-05, 2.1) |
| 46 | Pinning an image version (tags) | 2.1 | `docker-compose.yml` `image: postgres:18` | 5-part (2026-12-05, 2.1) |
| 47 | The image's first-start setup (`POSTGRES_*` variables) | 2.1 | `docker-compose.yml` `environment` | 5-part (2026-12-05, 2.1) |
| 48 | Healthchecks: running vs ready | 2.1 | `docker-compose.yml` `healthcheck`; the postgres service in `ci.yml` | 5-part (2026-12-05, 2.1) |
| 49 | Bind mounts vs named volumes | 2.1 | `docker-compose.yml` `volumes` (`/migrations`, `/checks`, `pgdata`) | 5-part (2026-12-05, 2.1) |
| 50 | psql and `docker compose exec` | 2.1 | `apps/api/tests/sql/001_check.sql`; README database commands | 5-part (2026-12-05, 2.1) |
| 51 | PostgreSQL column types for chat data | 2.2 | `apps/api/migrations/001_create_chat_tables.sql` | 5-part (1, 2, 4 on 2026-12-05; 3 and 5 on 2026-12-08 in `practice/phase-2/2.2-migration`) |
| 52 | Constraints: NOT NULL, CHECK, DEFAULT | 2.2 | `001_create_chat_tables.sql` | 5-part (as #51) |
| 53 | Ids made by the database: identity columns and UUID defaults | 2.2 | `001_create_chat_tables.sql` | 5-part (as #51) |
| 54 | What happens to children when a parent is deleted (`ON DELETE`) | 2.2 | `001_create_chat_tables.sql` | 5-part (as #51) |
| 55 | Indexes | 2.2 | `001_create_chat_tables.sql` | 5-part (as #51) |
| 56 | A migration inside one transaction (transactional DDL) | 2.2 | `001_check.sql`; `apps/api/src/db/migrations.ts` `runMigrations()` | 5-part (2026-12-05, 2.2) |
| 57 | Testing a schema by its behaviour, with SQLSTATE codes | 2.2 | `001_check.sql` `pg_temp.must_be_refused` | 5-part (2026-12-05, 2.2) |
| 58 | A connection pool | 2.3 | `apps/api/src/db/pool.ts` `createPool()` | 5-part (2026-12-08, `practice/phase-2/notes/2.3-database-layer.md`) |
| 59 | Parameterized queries (`$1`, `$2`) | 2.3 | `apps/api/src/chat/repository.ts` | 5-part (2026-12-08, notes 2.3) |
| 60 | Transactions in application code | 2.3 | `apps/api/src/db/transaction.ts` `withTransaction()` | 5-part (2026-12-08, notes 2.3) |
| 61 | A migration runner: recorded, checksummed, locked | 2.3 | `apps/api/src/db/migrations.ts`; `src/migrate.ts`; `src/server.ts` | 5-part (2026-12-08, notes 2.3) |
| 62 | Tests against a real, throwaway database | 2.3 | `apps/api/tests/db/helpers.ts` `freshDatabase()` | 5-part (2026-12-08, notes 2.3) |
| 63 | The database as the source of truth for the history (D4) | 2.4 | `apps/api/src/chat/routes.ts` `parseChatInput()`; `repository.ts` `loadHistory()` | 5-part (2026-12-08, `practice/phase-2/notes/2.4-saving-messages.md`) |
| 64 | Save first, and a retry that isn't saved twice (D6) | 2.4 | `repository.ts` `saveVisitorMessage()`; `apps/api/src/chat/history.ts` `toHistory()` | 5-part (2026-12-08, notes 2.4) |
| 65 | A token count per message: exact or estimated (G4) | 2.4 | `history.ts` `estimateTokens()`; `routes.ts` (`replyTokens`) | 5-part (2026-12-08, notes 2.4) |
| 66 | Recording every LLM call: task, tokens, cost, latency | 2.4 | `services/ai/app/llm.py` `LLMUsage`; `repository.ts` `saveReply()` | 5-part (2026-12-08, notes 2.4) |
| 67 | localStorage: small, per browser, and allowed to fail | 2.7 | `apps/web/src/storage.ts` | 5-part (2026-12-08, `practice/phase-2/notes/2.7-saved-chats.md`) |
| 68 | An unguessable id as the only key, and no "list everything" route | 2.7 | `routes.ts` `GET /conversations/:id/messages` | 5-part (2026-12-08, notes 2.7) |
| 69 | Loading data when the page opens, and React's development double-run | 2.7 | `apps/web/src/App.tsx` (`resumed`, `openChat()`) | 5-part (2026-12-08, notes 2.7) |
| 70 | Fitting a history into a budget: keep the newest that fit | 2.5 | `services/ai/app/history.py` `fit_history()` (mine) | Parts 1, 2, 4 (2026-12-08, 2.5 pack); 3 and 5 after my code passes |
| 71 | `None` vs `0`: optional values and the `or` trap | 2.5 | `history.py` `message_tokens()` (mine) | Parts 1, 2, 4 (2026-12-08, 2.5 pack); 3 and 5 after my code passes |
| 72 | A second LLM call with its own job | 2.6 | `services/ai/app/summary.py` `summarize()` (mine); `main.py` `chat()` | Parts 1, 2, 4 (2026-12-08, 2.6 pack); 3 and 5 after my code passes |
| 73 | Writing a summarization prompt, and where its output goes | 2.6 | `prompts.py` `SUMMARY_PROMPT`; `summary.py` `system_prompt_with_summary()` (mine) | Parts 1, 2, 4 (2026-12-08, 2.6 pack); 3 and 5 after my code passes |
| 74 | Graceful degradation: an optional step fails, the answer still goes out | 2.6 | `services/ai/app/main.py` `chat()` (the `try` around `summarize`) | 5-part (2026-12-08, 2.6 pack) |
| 75 | Grouping and aggregates: `GROUP BY`, `count`, `sum`, `avg` | 2.9 | `practice/phase-2/2.9-sql-practice/my-answers.sql` (mine) | Parts 1, 2, 4 (2026-12-08, 2.9 pack); 3 and 5 after my queries match |
| 76 | `LEFT JOIN`, and turning NULL into 0 with `coalesce` | 2.9 | `my-answers.sql` (mine) | Parts 1, 2, 4 (2026-12-08, 2.9 pack); 3 and 5 after my queries match |
| 77 | One row per group: the first or last message of each chat | 2.9 | `my-answers.sql` (mine) | Parts 1, 2, 4 (2026-12-08, 2.9 pack); 3 and 5 after my queries match |
| 78 | Times with a time zone, and grouping by day | 2.9 | `my-answers.sql` (mine) | Parts 1, 2, 4 (2026-12-08, 2.9 pack); 3 and 5 after my queries match |
| 79 | A design doc with decision records | 2.0 | `docs/Phase-2-Design.md` | 5-part (2026-12-08, `practice/phase-2/2.0-design-doc`) |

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
| 1 | not yet | not yet | not yet | Phase 1 done 2026-12-02 (demo recorded); these three are still owed |
| 2 | not yet | not yet | not yet | Claude wrote the design doc (2.0) at my request on 2026-12-05, so the explain-back covers its decisions D1–D11 and G1–G4 |

## Progress
The progress log moved to `docs/Progress-Log.md` in the repo on 2026-12-01, so the scheduled runs can read it.

## CLAUDE.md
The "How to work with me (learning mode v4, from 2026-12-01)" block at the top of the repo `CLAUDE.md` is the Claude Code version of this method. If the method changes here, change that block too.
