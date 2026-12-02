Date: 2026-12-02
Branch: session/2026-12-02
Steps: walkthrough (CLAUDE CODES), 1.15 (I CODE)
Status: finished
Notes: https://claude.ai/artifact/2pgv8hngXMKBqQiA6geijX

# Session plan: 2 December 2026

## 1. Goal
Close Phase 1. First understand every part of `services/ai`, including the 10 concepts that were never properly explained. Then record the Phase 1 demo.

| Step | Mode | Why this mode |
|---|---|---|
| Walkthrough of `services/ai` (no step number) | CLAUDE CODES | The code already exists; you need to explain it in interviews, not rewrite it |
| 1.15 Phase 1 demo recording (the README run guide is already on `main`) | I CODE | Only you can record it; I give hints only if you ask |

Neither step needs anything unfinished (dependency map). When both are done, Phase 1 is done.

No fixed session length, so the plan is in two blocks of about an hour. Each ends at something complete.

## 2. Concepts for today

### How one `/chat` request flows (read this first, with the files open)
1. The browser sends the conversation through `apps/web`, then `apps/api`, to `POST /chat` on the AI service.
2. FastAPI checks the JSON against `ChatRequest` (`schemas.py:11-20`). Concept #21.
3. FastAPI builds the LLM client with `Depends(get_llm_client)` (`main.py:45`, `llm.py:170-181`), using the settings from `.env`. Concepts #24 and #22.
4. `chat()` calls `llm.generate(SYSTEM_PROMPT, request.messages, task="chat")` (`main.py:47`) on whatever object fits the `LLMClient` shape. Concept #11.
5. `generate()` picks the model (`llm.py:120`), adds fallback options for non-Haiku models (`llm.py:123-124`, #9), asks for low effort (`llm.py:136`, #8), sends `system` and `messages` separately (`llm.py:133-134`, #2) and calls Claude through the retry loop (`llm.py:129`).
6. If Claude fails, the error is turned into one of our own errors (`llm.py:139-149`, #18), and FastAPI's handlers turn those into 503, 504 or 502 (`main.py:18-34`, #19).
7. On success, the usage line is logged (`llm.py:151-166`), `reply_text()` pulls out the text (`llm.py:73-84`), and `chat()` returns `ChatResponse`.

### Already explained (old format): one-line reminders
Say "redo concept N" if you want the five-part version of any of these.

| # | Concept | Where |
|---|---|---|
| 1 | The LLM is stateless: the full history goes with every call | `main.py:47`, `llm.py:134` |
| 3 | The lead-qualifying system prompt | `prompts.py:1-16` |
| 4 | Input and output tokens, counted by the API | `llm.py:152-153` |
| 5 | `max_tokens` and `stop_reason` (cut-off reply, refusal) | `llm.py:73-84`, `llm.py:132` |
| 6 | Cost per call from tokens × price | `llm.py:18-26`, `llm.py:155-156` |
| 7 | Latency with `time.perf_counter()` | `llm.py:126`, `llm.py:151-154` |
| 10 | Model per task from a config map | `config.py:24`, `llm.py:29-34`, `llm.py:120` |
| 12 | Retryable vs permanent errors | `llm.py:37-43` |
| 13 | Exponential backoff with jitter | `llm.py:46-50` |
| 14 | The retry loop | `llm.py:93-115` |
| 15 | Timeout per attempt, SDK retries off | `llm.py:89` |
| 16 | Idempotency: why retrying `/chat` is safe | `llm.py:99-101` |
| 17 | The timeout chain (~61 s < 65 s < 70 s) | `config.py:22-23`, `apps/api/src/config.ts:49`, `apps/web/src/api.ts:9` |
| 20 | `async`/`await` and `asyncio.sleep` | `llm.py:115` |
| 23 | Mutable defaults and `default_factory` | `config.py:24` |
| 25 | Logging with `%s` placeholders | `llm.py:157-166` |
| 27 | `monkeypatch` and `caplog` | `tests/test_chat.py:157-173` |

Concepts #28-34 (the API and web parts) stay "Not yet". They get their full explanations when Phase 2 first touches `apps/api` (2.3) and `apps/web` (2.7).

### New today: ten concepts in five parts
Line numbers are for `services/ai` on `main` as of 2 December 2026.

#### #2 Messages, roles, and the system prompt as a separate field
1. **What it is:** the Messages API takes the conversation as a list of messages, each with a role (`user` or `assistant`) and content. Instructions for how Claude should behave go in a separate `system` field, not in that list.
2. **Why we need it here:** a visitor's chat is a back-and-forth, so Claude needs every turn in order (#1). Our lead-qualifying instructions apply to every turn, so they belong in `system`, not in a fake user message.
3. **How it works in our code:** `schemas.py:6-8` allows only the roles `user` and `assistant`, so the browser can't send a `system` message of its own. `llm.py:69-70` (`to_claude_messages`) turns our pydantic models into the plain dicts the SDK expects. `llm.py:133-134` sends `system=system` (the `SYSTEM_PROMPT` passed in at `main.py:47`) and `messages=...` as two separate fields.
4. **Web dev comparison:** the system prompt is like server-side config the client never controls; the messages are like the request body the client sends.
5. **Common mistake or interview question:** a common mistake is putting instructions inside a user message, or letting the client send a `system` role. That mixes trusted and untrusted text and opens the door to prompt injection (Phase 6). Interview question: "Why does the API keep `system` separate from `messages`, and what goes in each?"

#### #8 The effort setting (`output_config`)
1. **What it is:** `output_config.effort` tells Claude how many tokens to spend on a reply. The levels are `low`, `medium`, `high`, `xhigh` and `max`. Lower effort is faster and cheaper, with some loss of thoroughness. Without it, the model's default applies, which is `high` for most models. ([Effort docs](https://platform.claude.com/docs/en/build-with-claude/effort))
2. **Why we need it here:** chat replies are two or three sentences, so deep reasoning would only add latency and cost to every turn. Cost per qualified lead is the product's main number.
3. **How it works in our code:** `llm.py:135-136` sends `output_config={"effort": "low"}` on every call, and the comment says why.
4. **Web dev comparison:** like choosing a lower image quality for thumbnails. For something small and high-volume, "good enough and fast" is the right trade.
5. **Common mistake or interview question:** a common mistake is keeping `low` for a hard task. Phase 4 extraction and scoring may need more effort, so set it per task, like the model map. Interview question: "How would you cut the latency and cost of an LLM feature without changing the model?" (Effort, `max_tokens`, shorter prompts, caching, model routing.)

#### #9 Server-side fallback when a model declines (not on Haiku)
1. **What it is:** some Claude models have safety classifiers. When one declines, the API still answers with HTTP 200, but with `stop_reason: "refusal"`. If you send `fallbacks: "default"` and the beta header `server-side-fallback-2026-07-01`, the API itself retries a declined request on the model Anthropic recommends for that kind of refusal. It's in beta, and Claude Haiku 5.5 has no server-side fallback. ([Refusals and fallback docs](https://platform.claude.com/docs/en/build-with-claude/refusals-and-fallback))
2. **Why we need it here:** when model routing (Decision #7) moves a task to a bigger model, a wrong refusal on an ordinary sales question would lose a lead. Fallback serves it on another model without us keeping a list of models up to date.
3. **How it works in our code:** `llm.py:119-124` adds `betas` and `fallbacks` only when the model doesn't start with `claude-haiku`, and `llm.py:137` spreads them into the request. Chat runs on Haiku today, so this branch is switched off. If a reply still comes back refused, `reply_text()` raises `LLMError` (`llm.py:74-75`), which becomes a 502.
4. **Web dev comparison:** like a CDN failing over to a backup origin. The provider does the retry; you only opt in.
5. **Common mistake or interview question:** a common mistake is treating a refusal as an HTTP error. It arrives as a 200, so the code has to check `stop_reason`, which is why `reply_text()` does. Worth checking when a task first moves off Haiku: the cost log prices the model we asked for (`llm.py:155`), which may not be the model that answered. Interview question: "How do you handle model refusals in production?"

#### #11 The provider behind an interface (`Protocol`)
1. **What it is:** `typing.Protocol` describes the shape an object must have (here, an async `generate(system, messages, task) -> str`) without requiring inheritance. Any object with that method fits, and the type checker verifies it.
2. **Why we need it here:** under Decision #11, the endpoint depends on "an LLM client", not on Claude. Phase 3 adds OpenAI or Gemini and Ollama (3.7, 3.8), and the tests swap in a fake, all without touching `main.py`.
3. **How it works in our code:** `llm.py:65-66` defines `LLMClient`. `main.py:45` asks for an `LLMClient`. `ClaudeClient` (`llm.py:87`) has the matching `generate` (`llm.py:117`), and `get_llm_client()` returns it typed as `LLMClient` (`llm.py:171`). The test fake `FakeLLM` (`tests/test_chat.py:14-26`) has the same method and never inherits anything.
4. **Web dev comparison:** this is a TypeScript `interface`. TypeScript is structurally typed too: any object with the right shape satisfies the interface, with no `implements` needed.
5. **Common mistake or interview question:** a common mistake is letting provider types leak through the interface, for example returning Anthropic's `BetaMessage` instead of `str`. Then every caller depends on Claude again. Interview question: "How would you design an app so it can switch LLM providers?"

#### #18 Exception classes as a family tree, and why `except` order matters
1. **What it is:** Python exceptions are classes that inherit from each other, and `except Parent` also catches every child. Python checks `except` blocks from top to bottom and runs the first one that matches.
2. **Why we need it here:** the Anthropic SDK has a family of errors. `APIConnectionError` has the child `APITimeoutError`; `APIStatusError` has the children `RateLimitError`, `AuthenticationError` and `PermissionDeniedError`. We want different results (503, 504, 502) for different children, so each child must come before its parent.
3. **How it works in our code:** in `llm.py:139-149`, `AuthenticationError`/`PermissionDeniedError` (139) and `RateLimitError` (141) come before their parent `APIStatusError` (143). `APITimeoutError` (146) comes before its parent `APIConnectionError` (148), as the comment at 145 says. We have our own small family too: `LLMTimeoutError(LLMError)` at `llm.py:57`, and `main.py:24-28` relies on FastAPI picking the most specific handler. `raise ... from exc` keeps the original error attached as the cause, for the logs.
4. **Web dev comparison:** like route order in Express. Put `/users/me` before `/users/:id`, or the general route swallows the specific one.
5. **Common mistake or interview question:** "What happens if you swap the blocks at lines 146 and 148?" Every timeout becomes a plain `LLMError`, which means a 502 instead of a 504, so the visitor sees "unavailable" instead of "took too long". You'll try exactly this in experiment (c).

#### #19 Turning provider errors into HTTP status codes
1. **What it is:** a FastAPI exception handler catches one exception type anywhere in a request and turns it into a response with a status code and a JSON body.
2. **Why we need it here:** the callers (`apps/api`, then the browser) need to know what kind of failure happened without seeing internals. **503**: we're misconfigured (missing or bad key, wrong provider). **504**: Claude was too slow. **502**: Claude failed or answered with nothing usable. `apps/api` passes these codes through, and the web page shows a friendly message for each (#34).
3. **How it works in our code:** `main.py:18-21` maps `LLMNotConfiguredError` to 503, `main.py:25-28` maps `LLMTimeoutError` to 504 and `main.py:31-34` maps `LLMError` to 502. Each one logs the real reason with `logger.error` but returns only a short generic `detail`. The errors are raised in `llm.py:139-149`, `llm.py:172-175` and `llm.py:74-78`.
4. **Web dev comparison:** like an Express error-handling middleware, `app.use((err, req, res, next) => ...)`, mapping error classes to status codes.
5. **Common mistake or interview question:** a common mistake is sending the raw exception text to the client, which can leak provider details. Another is returning 500 for everything, so the caller can't react differently. Interview question: "502, 503, 504: when would you use each?"

#### #21 Request validation with pydantic
1. **What it is:** a pydantic model declares the shape and rules of some data. FastAPI checks every request body against the model before your function runs, and answers 422 with the details if it doesn't match.
2. **Why we need it here:** we pay per token, so bad or oversized input is refused before Claude is called. The rules are 1 to 50 messages, 1 to 4,000 characters each, roles only `user` or `assistant`, and the conversation must start and end with the user, because Claude answers the last user turn.
3. **How it works in our code:** `schemas.py:6-8` sets the field rules (`Literal` role, minimum and maximum length). `schemas.py:12` limits the list length. `schemas.py:14-20` uses `@model_validator(mode="after")` to check the turn order across messages after the field checks pass. `main.py:44` (`request: ChatRequest`) is what makes FastAPI run the check.
4. **Web dev comparison:** like a zod or Joi schema in Express (`schema.parse(req.body)`), except FastAPI runs it automatically from the type hint.
5. **Common mistake or interview question:** `min_length=1` doesn't block a message that is only spaces (`"   "`). That's an open question in your Review queue. Interview question: "Where do you validate LLM inputs, and why limit message count and length?" (Cost, the context window, abuse.)

#### #22 Settings from `.env` with pydantic-settings
1. **What it is:** `BaseSettings` is a pydantic model whose fields are filled from environment variables and a `.env` file, converted to the declared types and validated when the app starts.
2. **Why we need it here:** the API key, model and limits change per machine and must never be in code (Decision #29). Typed settings catch a bad value, such as `LLM_TIMEOUT_SECONDS=-1`, at startup instead of in the middle of a visitor's request.
3. **How it works in our code:** `config.py:8` finds `services/ai/.env` from the file's own location. `config.py:11-24` declares the fields and their defaults. `config.py:22-23` adds rules (`gt=0`, `ge=1`). `config.py:24` reads `LLM_MODELS_BY_TASK` from `.env` as JSON. `config.py:27` (`settings = Settings()`) creates it once when the module is imported, and `llm.py:30` and `llm.py:172-180` read it.
4. **Web dev comparison:** like `dotenv` plus a validated `config.ts`, which is what `apps/api/src/config.ts` does by hand (#31).
5. **Common mistake or interview question:** `extra="ignore"` (`config.py:14`) means a misspelled variable in `.env` is ignored without warning, and the default is used. Interview question: "How do you manage config and secrets across environments?"

#### #24 FastAPI dependency injection (`Depends`) and a cached client (`lru_cache`)
1. **What it is:** `Depends(fn)` tells FastAPI to call `fn` before the endpoint runs and pass in the result. `@lru_cache` on a function with no arguments makes it run once and then return the same object every time.
2. **Why we need it here:** the endpoint shouldn't build its own Claude client. That way tests can swap in a fake, and the client, with its pool of HTTP connections, is created once rather than on every request. A missing key becomes a 503 on the request instead of a crash at startup.
3. **How it works in our code:** `main.py:45` is `llm: Annotated[LLMClient, Depends(get_llm_client)]`. `llm.py:170-181` (`@lru_cache def get_llm_client()`) checks the provider and key (172-175) and builds `ClaudeClient` once. `tests/test_chat.py:29-38` swaps in a fake with `app.dependency_overrides[get_llm_client] = lambda: llm` and clears it afterwards.
4. **Web dev comparison:** like a module-level singleton in Node (`export const db = new Pool()`), except that it's injected, so tests can replace it.
5. **Common mistake or interview question:** `settings` and the cached client are created once, so a change to `.env` needs a server restart. `--reload` reacts to code changes, not `.env` changes. Interview question: "How do you make an endpoint testable when it calls an external API?"

#### #26 Testing with a fake LLM and pytest fixtures
1. **What it is:** a fake is a small class that behaves like the real dependency (it has the same method) but returns a fixed answer. A pytest fixture is a function that sets something up for a test and cleans up after it; the code after `yield` is the cleanup.
2. **Why we need it here:** tests have to be fast, free and need no key (Decision #13). Real Claude replies change every time, so you can't assert on them.
3. **How it works in our code:** `tests/test_chat.py:14-26`: `FakeLLM` records each call and returns a reply, or raises an error you give it. `tests/test_chat.py:29-38`: the `use_llm` fixture installs the fake through `dependency_overrides` and clears it after `yield`. `tests/test_chat.py:59-69` checks the status and body, and uses `llm.calls` to check that the endpoint passed `SYSTEM_PROMPT`, the messages and `task="chat"`. `tests/test_retry.py` fakes one level lower (`FakeMessages`) to test the retry loop itself.
4. **Web dev comparison:** like mocking `fetch` with `vi.fn` in Vitest. `apps/api`'s tests inject a fake `fetch` the same way (#30).
5. **Common mistake or interview question:** forgetting the cleanup, so the override leaks into the next test and failures depend on test order. Interview question: "How do you test code that calls an LLM?" (Fakes for the logic; evals for answer quality, which come in Phase 4.)

## 3. Manual tasks for you

**Setup (once, on your PC)**
- If you haven't yet: `git stash push -m "old copies of the v4 docs"`, `git checkout main`, `git pull`.
- Then: `git fetch` and `git checkout session/2026-12-02`.
- In `services\ai`, activate the venv.

**Block 1: walkthrough (CLAUDE CODES)**
1. Read "How one `/chat` request flows", then the ten new concepts, with the files open at the line numbers given.
2. Run `pytest` in `services\ai`. All tests should pass. I couldn't run them in my workspace because its packages can't be installed there.
3. Try three things, writing down your prediction before each one:
   - **(a)** Start the AI service (`uvicorn app.main:app --reload --port 8000`) and open http://localhost:8000/docs. Use **Try it out** on `POST /chat` with a conversation whose first message has the role `assistant`. Which status code comes back, and which line decides it? (#21)
   - **(b)** In `services\ai\.env`, set `LLM_PROVIDER=openai` and restart uvicorn. Send "Hi". Which status code, and which file and line? Put the value back to `anthropic` and restart. (#19, #24)
   - **(c)** In `llm.py`, swap the two `except` blocks at lines 146-149 and run `pytest tests/test_retry.py`. Which test fails, and why? Undo it with `git checkout -- app/llm.py`. (#18)
4. Note anything still unclear. It goes into "Open doubts" at finish session.

**Block 2: Phase 1 demo (step 1.15, I CODE)**
Record 3-5 minutes that shows:
- a clean start of the three services, following the README (AI service, then API, then web)
- a real chat in the browser
- the usage log line in the AI service terminal (tokens, latency, cost)
- one hard problem you solved, in your own words. The timeout chain (#17) or the retry loop (#14) are good choices.

Use any screen recorder (for example OBS, or the screen recording in Snipping Tool on Windows 11). Save the video somewhere you can link to; you'll give the link at finish session. Ask me for hints if you want them; I won't write a script for you.

**Optional, 2 minutes:** confirm the monthly spend limit in the Claude Console. It's the last Phase 0 item.

## 4. Code changes from Claude
None today. The walkthrough is explanation only, and the demo has no code. This branch only adds `docs/Session-Plan.md`. Experiments (a) to (c) are yours, and you undo them afterwards.

## 5. Definition of done
- **Walkthrough:** the Python tests pass on your PC; you did experiments (a) to (c) and either your predictions matched or you know why they didn't; and you can explain the seven-step `/chat` flow in your own words.
- **1.15:** a 3-5 minute recording that shows all four items, saved with a link.
- **Then say "finish session" in Claude Code on your PC.** It ticks the walkthrough and 1.15 in the Roadmap, marks concepts 2, 8, 9, 11, 18, 19, 21, 22, 24 and 26 as explained (five-part, 2026-12-02), writes the Progress-Log entry with the demo link, sets this plan to "Status: finished" and pushes. Then you merge the pull request.

After that, Phase 1 is done. Next come the Phase 1 extras (blank-file rebuild, bug hunt, 5-minute explain-back) and step 2.0, the Phase 2 design doc (I CODE).

## 6. Time estimate
| Block | What | Time |
|---|---|---|
| 1 | Walkthrough: ten concepts, the tests, three experiments | about 70 min |
| 2 | Demo: start the services, one or two takes, upload | about 50 min |
| | Total | about 2 h |

If you only have time for block 1, stop there: it ends with the walkthrough complete. Finish session then marks the walkthrough done and 1.15 partial, and the next scheduled run sends you block 2.
