# Phase 3 design: streaming and provider fallback

- **Step:** 3.0 · **Date:** 21 Dec 2026 · written on `build/complete-product`
- **Goal:** replies appear word by word, the visitor can stop a reply, and the app keeps answering when Claude is down.

## 1. Streaming path

```mermaid
sequenceDiagram
  participant W as apps/web
  participant A as apps/api
  participant P as services/ai
  participant C as Provider
  W->>A: POST /api/chat/stream {conversationId?, message}
  A->>A: save visitor message, load history (as /api/chat)
  A->>P: POST /chat/stream {summary, messages}
  P->>P: fit history, summary call if needed (not streamed)
  P->>C: stream request
  P-->>A: event: start {provider, model, input_tokens, prices}
  loop each text chunk
    C-->>P: delta
    P-->>A: event: delta {text}
    A-->>W: event: delta {text}
  end
  P-->>A: event: done {reply, usage[], summary}
  A->>A: save reply + LLM calls + summary (one transaction)
  A-->>W: event: done {conversationId}
```

**S1. Server-Sent Events over POST** (`text/event-stream`), parsed with `fetch` + a stream reader in the browser (EventSource only does GET). Events: `start`, `delta`, `done`, `error`. Why: one direction is enough, it passes through proxies, and plain HTTP errors still work before the stream starts. Downside: we parse SSE ourselves.

**S2. Express forwards each chunk as it arrives** (no buffering): `res.flushHeaders()`, `X-Accel-Buffering: no`, write each event as soon as it is parsed. The API keeps a copy of the text so it can save the reply.

**S3. Errors.** Before the first token: the AI service sends `event: error {status, detail}` with the same 502/503/504 meaning as `/chat`. After tokens have been sent: `event: error` too, and the API saves the partial reply so the chat stays consistent. The browser shows the friendly message from Phase 1.

**S4. Stop button.** The browser aborts its fetch. The API sees the closed connection, aborts the AI service request, and the AI service closes the provider stream (no more tokens billed). The API saves what was shown so far, with an LLM call whose input tokens come from `start` and output tokens are estimated (chars / 4), costed with the prices from `start`.

**S5. The old `/api/chat` stays** (non-streaming) for tests, scripts and the extraction jobs later.

## 2. Providers and fallback

**F1. Providers behind one `LLMClient` protocol** with `generate()` and `stream()`: `anthropic` (Claude, default), `openai` (OpenAI SDK) and `ollama` (Ollama's OpenAI-compatible endpoint, local). Each has its own model-per-task map and price table in settings. `LLMUsage` gains `provider` and `time_to_first_token_ms`; `llm_calls` gets matching columns (migration 002).

**F2. Fallback order** from `LLM_PROVIDERS`, e.g. `anthropic,openai`. A provider without a key is skipped at startup with a warning.

**F3. Fallback rules.** Try the next provider on `LLMError` or `LLMTimeoutError` (after the provider's own retries). Not on a refusal or a bad request, because another vendor would not fix our input. In a stream, fall back only if no token has been sent yet; after that, the error goes to the visitor (S3).

**F4. Circuit breaker per provider.** After 3 failures in a row a provider is "open" for 30 s and skipped; then one trial call ("half-open") closes it on success. Settings: `CIRCUIT_FAILURE_THRESHOLD`, `CIRCUIT_COOLDOWN_SECONDS`. Why: during an outage we stop paying the full timeout on every request.

## 3. Experiments

- **3.1 Sampling:** `services/ai/experiments/sampling.py` sends one prompt N times at temperature 0 and 1 and reports how many distinct replies came back. Needs a real key.
- **3.2 Token counting:** `services/ai/experiments/token_count.py` compares Claude's real token counts (count_tokens endpoint) with the chars / 4 estimate for English, Hindi, numbers and code. Needs a real key.

Both write a Markdown table to stdout; results go in Build-Progress.md once run on the owner's PC.

## 4. Tests

Fake LLM with `stream()`; SSE parsing tested in both services; abort tested with an AbortController; fallback and breaker tested with failing fakes and a fake clock.
