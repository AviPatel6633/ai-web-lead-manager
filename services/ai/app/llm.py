import asyncio
from collections.abc import AsyncIterator
from dataclasses import dataclass
import logging
from functools import lru_cache
import random
from typing import Protocol
import time

import anthropic
from anthropic.types.beta import BetaMessage, BetaMessageParam

from app.config import settings
from app.schemas import ChatMessage, LLMUsage


logger = logging.getLogger(__name__)


# USD per 1M tokens. LLM_PRICES_PER_MTOK in .env adds or overrides entries.
PRICES_PER_MTOK = {
    "claude-haiku-5-5": {"input": 0.1, "output": 0.5},
    # Embedding and rerank models: input only.
    "voyage-3.5": {"input": 0.06, "output": 0.0},
    "rerank-2.5": {"input": 0.05, "output": 0.0},
    "text-embedding-3-small": {"input": 0.02, "output": 0.0},
    # 10.7 comparison; check the providers' price pages before relying on these.
    "voyage-3.5-lite": {"input": 0.02, "output": 0.0},
    "text-embedding-3-large": {"input": 0.13, "output": 0.0},
    "hashed-bag-of-words": {"input": 0.0, "output": 0.0},
    "fake-model": {"input": 0.0, "output": 0.0},
}


def prices_for(model: str) -> dict[str, float] | None:
    return settings.llm_prices_per_mtok.get(model) or PRICES_PER_MTOK.get(model)


# 10.1 prompt caching: a cache write costs 1.25x the input price (5-minute
# cache), a cache read 0.1x. OpenAI caches by itself and charges no write.
CACHE_WRITE_FACTOR = 1.25
CACHE_READ_FACTOR = 0.1


def estimate_cost(
    model: str, input_tokens: int, output_tokens: int, cache_write_tokens: int = 0, cache_read_tokens: int = 0
) -> float | None:
    """USD for one call. input_tokens are the uncached input tokens only."""
    prices = prices_for(model)
    if prices is None:
        logger.warning("No price data for model %s, cannot estimate cost", model)
        return None
    cache_in = cache_write_tokens * CACHE_WRITE_FACTOR + cache_read_tokens * CACHE_READ_FACTOR
    return ((input_tokens + cache_in) * prices["input"] + output_tokens * prices["output"]) / 1_000_000


# --- 10.1 Prompt caching ---
# The chat's system prompt is "stable part + CACHE_BREAK + changing part". The
# stable part (rules + the business profile) is the same for every chat of a
# business, so Claude can cache it; the summary after the break changes now and
# then. Other providers never see the marker (plain_system).
CACHE_BREAK = "\n\n<!-- cache-break -->\n\n"


def plain_system(system: str) -> str:
    return system.replace(CACHE_BREAK, "\n\n")


def claude_system(system: str, cache: bool) -> str | list[dict]:
    """The system prompt as Claude blocks, the stable part marked for caching."""
    stable, _, rest = system.partition(CACHE_BREAK)
    if not cache:
        return plain_system(system)
    blocks: list[dict] = [{"type": "text", "text": stable, "cache_control": {"type": "ephemeral"}}]
    if rest.strip():
        blocks.append({"type": "text", "text": rest})
    return blocks


def mark_for_cache(messages: list[dict], index: int) -> None:
    """Put a cache breakpoint on the last block of messages[index] (in place)."""
    if not -len(messages) <= index < len(messages):
        return
    message = messages[index]
    content = message["content"]
    if isinstance(content, str):
        if not content:
            return
        content = [{"type": "text", "text": content}]
    else:
        content = [dict(b) for b in content]
    content[-1]["cache_control"] = {"type": "ephemeral"}
    messages[index] = {**message, "content": content}


def caches(task: str) -> bool:
    return settings.prompt_cache and task in settings.prompt_cache_tasks


def claude_cache_tokens(usage) -> dict[str, int]:
    return {
        "cache_write_tokens": getattr(usage, "cache_creation_input_tokens", None) or 0,
        "cache_read_tokens": getattr(usage, "cache_read_input_tokens", None) or 0,
    }


def model_for_task(task: str, provider: str = "anthropic") -> str:
    """The model a provider uses for a task, from that provider's task map (Decision #8)."""
    task_map, default = settings.models_for(provider)
    model = task_map.get(task)
    if model is None:
        logger.warning("No %s model configured for task %r, using %s", provider, task, default)
        return default
    return model


def is_retryable(exc: Exception) -> bool:
    """True if the error is temporary and the same request may work on a retry."""
    if isinstance(exc, anthropic.APIConnectionError):
        return True
    if isinstance(exc, anthropic.APIStatusError):
        return exc.status_code in (408, 409, 429) or exc.status_code >= 500
    return False


def backoff_delay(attempt: int) -> float:
    """Seconds to wait after a failed attempt: doubles each time, capped at 8s, with jitter."""
    delay = 0.5 * 2 ** (attempt - 1)
    delay = min(delay, 8)
    return delay * random.uniform(0.5, 1.0)


class LLMError(Exception):
    """The LLM provider failed or returned nothing usable."""


class LLMTimeoutError(LLMError):
    """Every attempt to call the LLM provider timed out."""


class LLMNotConfiguredError(Exception):
    """The LLM provider or API key is missing or rejected."""


@dataclass(frozen=True)
class LLMResult:
    """What one LLM call returns: the text, and the usage apps/api saves in llm_calls."""

    text: str
    usage: LLMUsage


@dataclass(frozen=True)
class StructuredResult:
    """A forced tool call's input (4.2): structured output, plus the call's usage."""

    data: dict
    usage: LLMUsage


@dataclass(frozen=True)
class StreamStart:
    """First event of a stream: who answers, and what the input cost (Phase 3, S4)."""

    provider: str
    model: str
    input_tokens: int | None
    price_input_per_mtok: float | None
    price_output_per_mtok: float | None


@dataclass(frozen=True)
class TextDelta:
    """A piece of the reply, sent on to the visitor as soon as it arrives."""

    text: str


# A stream yields one StreamStart, then TextDeltas, then one LLMResult (the full
# reply and its usage) as its last item.
StreamEvent = StreamStart | TextDelta | LLMResult


class LLMClient(Protocol):
    async def generate(
        self, system: str, messages: list[ChatMessage], task: str, max_tokens: int | None = None
    ) -> LLMResult: ...

    def stream(
        self, system: str, messages: list[ChatMessage], task: str, max_tokens: int | None = None
    ) -> AsyncIterator[StreamEvent]: ...

    async def generate_structured(
        self,
        system: str,
        messages: list[ChatMessage],
        tool: dict,
        task: str,
        max_tokens: int | None = None,
    ) -> StructuredResult: ...


def stream_start(provider: str, model: str, input_tokens: int | None) -> StreamStart:
    prices = prices_for(model) or {}
    return StreamStart(
        provider=provider,
        model=model,
        input_tokens=input_tokens,
        price_input_per_mtok=prices.get("input"),
        price_output_per_mtok=prices.get("output"),
    )


async def stream_or_generate(
    llm: LLMClient, system: str, messages: list[ChatMessage], task: str
) -> AsyncIterator[StreamEvent]:
    """`llm.stream` when the client has one; otherwise one delta with the whole reply.

    Lets simple fakes (and any client without streaming) serve /chat/stream.
    """
    if hasattr(llm, "stream"):
        async for event in llm.stream(system, messages, task=task):
            yield event
        return
    result = await llm.generate(system, messages, task=task)
    yield stream_start(result.usage.provider, result.usage.model, result.usage.input_tokens)
    yield TextDelta(result.text)
    yield result


def make_usage(
    *,
    provider: str,
    task: str,
    model: str,
    input_tokens: int,
    output_tokens: int,
    started: float,
    first_token: float | None = None,
    cache_write_tokens: int = 0,
    cache_read_tokens: int = 0,
) -> LLMUsage:
    """Usage for one call, with its cost and latency, logged the same way for every provider."""
    latency_ms = (time.perf_counter() - started) * 1000
    cost = estimate_cost(model, input_tokens, output_tokens, cache_write_tokens, cache_read_tokens)
    logger.info(
        "task: %s | provider: %s | model: %s | %s input (+%s cache write, %s cache read) and %s output "
        "tokens in %.0f ms (estimate cost %s)",
        task,
        provider,
        model,
        input_tokens,
        cache_write_tokens,
        cache_read_tokens,
        output_tokens,
        latency_ms,
        f"${cost:.6f}" if cost is not None else "unknown",
    )
    return LLMUsage(
        task=task,
        provider=provider,
        model=model,
        input_tokens=input_tokens,
        output_tokens=output_tokens,
        cache_write_tokens=cache_write_tokens,
        cache_read_tokens=cache_read_tokens,
        # No price for this model: estimate_cost already logged a warning, and
        # the call is saved with cost 0 rather than not at all.
        cost_usd=cost if cost is not None else 0.0,
        latency_ms=round(latency_ms),
        time_to_first_token_ms=round((first_token - started) * 1000) if first_token else None,
    )


def claude_file_block(f) -> dict:
    kind = "document" if f.media_type == "application/pdf" else "image"
    return {"type": kind, "source": {"type": "base64", "media_type": f.media_type, "data": f.data}}


def to_claude_messages(messages: list[ChatMessage]) -> list[BetaMessageParam]:
    out: list[BetaMessageParam] = []
    for message in messages:
        if message.files:
            # 6.11: files first, then the question about them (Claude reads them in order).
            blocks = [claude_file_block(f) for f in message.files]
            out.append({"role": message.role, "content": [*blocks, {"type": "text", "text": message.content}]})
        else:
            out.append({"role": message.role, "content": message.content})
    return out


def reply_text(response: BetaMessage) -> str:
    if response.stop_reason == "refusal":
        raise LLMError("Claude declined to answer")
    text = "".join(block.text for block in response.content if block.type == "text")
    if not text.strip():
        raise LLMError(f"Claude returned no text (stop_reason={response.stop_reason})")
    if response.stop_reason == "max_tokens":
        logger.warning(
            "Claude's reply was cut off at max_tokens (%s output tokens)",
            response.usage.output_tokens,
        )
    return text


def claude_error(exc: Exception) -> Exception:
    """Map an Anthropic SDK error to our errors (503 / 502 / 504 in main.py)."""
    if isinstance(exc, (anthropic.AuthenticationError, anthropic.PermissionDeniedError)):
        return LLMNotConfiguredError(f"Claude rejected the API key: {exc}")
    if isinstance(exc, anthropic.RateLimitError):
        return LLMError(f"Claude rate limit hit: {exc}")
    if isinstance(exc, anthropic.APIStatusError):
        return LLMError(f"Claude returned HTTP {exc.status_code}: {exc}")
    # APITimeoutError is a child of APIConnectionError, so it must come first.
    if isinstance(exc, anthropic.APITimeoutError):
        return LLMTimeoutError(f"Claude timed out: {exc}")
    if isinstance(exc, anthropic.APIConnectionError):
        return LLMError(f"Could not reach Claude: {exc}")
    return LLMError(f"Claude call failed: {exc}")


class ClaudeClient:
    provider = "anthropic"

    def __init__(self, api_key: str, max_tokens: int, timeout: float, max_attempts: int) -> None:
        self._client = anthropic.AsyncAnthropic(api_key=api_key, timeout=timeout, max_retries=0)
        self._max_tokens = max_tokens
        self._max_attempts = max_attempts

    async def _retrying(self, task: str, attempt_fn):
        """Run `attempt_fn()`, retrying temporary errors with exponential backoff.

        `task` is only used in the log, so retries can be traced to the feature
        that caused them; it is not sent to Claude.
        """
        for attempt in range(1, self._max_attempts + 1):
            try:
                return await attempt_fn()
            except anthropic.APIError as exc:
                if not is_retryable(exc) or attempt == self._max_attempts:
                    raise
                delay = backoff_delay(attempt)
                logger.warning(
                    "task: %s | Claude API call failed (attempt %d/%d): %s. "
                    "Retrying in %.1f seconds...",
                    task,
                    attempt,
                    self._max_attempts,
                    exc,
                    delay,
                )
                await asyncio.sleep(delay)

    async def _create_with_retries(self, *, task: str = "unknown", **request) -> BetaMessage:
        return await self._retrying(task, lambda: self._client.beta.messages.create(**request))

    def _request(self, system: str, messages: list[ChatMessage], model: str, max_tokens: int | None, task: str = ""):
        options = {}
        cache = caches(task)
        claude_messages = to_claude_messages(messages)
        if cache:
            # 10.1: the history up to the last assistant reply is the same on the
            # next turn, so cache it. The newest user turn carries this turn's
            # document excerpts, which the next turn won't repeat.
            last_reply = max((i for i, m in enumerate(claude_messages) if m["role"] == "assistant"), default=None)
            if last_reply is not None:
                mark_for_cache(claude_messages, last_reply)
        # If Claude's safety checks decline, the API retries on a fallback model.
        # Haiku has no server-side fallback, so don't ask for one there.
        if not model.startswith("claude-haiku"):
            options = {"betas": ["server-side-fallback-2026-07-01"], "fallbacks": "default"}
        return dict(
            model=model,
            max_tokens=max_tokens or self._max_tokens,
            system=claude_system(system, cache),
            messages=claude_messages,
            # Chat replies are short; low effort keeps them fast and cheap.
            output_config={"effort": "low"},
            **options,
        )

    async def generate(
        self, system: str, messages: list[ChatMessage], task: str, max_tokens: int | None = None
    ) -> LLMResult:
        """One LLM call. `max_tokens` caps this call's output (default LLM_MAX_TOKENS)."""
        task = task or "unknown"
        model = model_for_task(task, self.provider)
        start = time.perf_counter()
        try:
            response = await self._create_with_retries(
                task=task, **self._request(system, messages, model, max_tokens, task)
            )
        except anthropic.APIError as exc:
            raise claude_error(exc) from exc
        usage = make_usage(
            provider=self.provider,
            task=task,
            model=model,
            input_tokens=response.usage.input_tokens,
            output_tokens=response.usage.output_tokens,
            started=start,
            **claude_cache_tokens(response.usage),
        )
        return LLMResult(text=reply_text(response), usage=usage)

    async def generate_structured(
        self,
        system: str,
        messages: list[ChatMessage],
        tool: dict,
        task: str,
        max_tokens: int | None = None,
    ) -> StructuredResult:
        """One call that must answer by filling `tool` (4.2): structured output."""
        model = model_for_task(task, self.provider)
        request = self._request(system, messages, model, max_tokens, task)
        request["tools"] = [tool]
        request["tool_choice"] = {"type": "tool", "name": tool["name"]}
        start = time.perf_counter()
        try:
            response = await self._create_with_retries(task=task, **request)
        except anthropic.APIError as exc:
            raise claude_error(exc) from exc
        usage = make_usage(
            provider=self.provider,
            task=task,
            model=model,
            input_tokens=response.usage.input_tokens,
            output_tokens=response.usage.output_tokens,
            started=start,
            **claude_cache_tokens(response.usage),
        )
        for block in response.content:
            if block.type == "tool_use" and block.name == tool["name"]:
                return StructuredResult(data=dict(block.input), usage=usage)
        raise LLMError(f"Claude did not fill the {tool['name']} tool (stop_reason={response.stop_reason})")

    async def generate_with_tools(self, system: str, messages: list, tools: list[dict], task: str, max_tokens: int | None = None):
        """One agent step (9.1): the model may answer, or ask for any of `tools`."""
        from app.agent.messages import ToolCall, ToolTurn, to_claude

        model = model_for_task(task, self.provider)
        request = self._request(system, [], model, max_tokens, task)
        request["messages"] = to_claude(messages)
        if caches(task):
            # 10.1: each agent step resends every earlier step; cache up to the newest.
            mark_for_cache(request["messages"], -1)
        request["tools"] = tools
        start = time.perf_counter()
        try:
            response = await self._create_with_retries(task=task, **request)
        except anthropic.APIError as exc:
            raise claude_error(exc) from exc
        usage = make_usage(
            provider=self.provider,
            task=task,
            model=model,
            input_tokens=response.usage.input_tokens,
            output_tokens=response.usage.output_tokens,
            started=start,
            **claude_cache_tokens(response.usage),
        )
        text = "".join(b.text for b in response.content if b.type == "text")
        calls = [ToolCall(b.id, b.name, dict(b.input)) for b in response.content if b.type == "tool_use"]
        return ToolTurn(text=text, tool_calls=calls, usage=usage, stop_reason=response.stop_reason or "")

    async def stream(
        self, system: str, messages: list[ChatMessage], task: str, max_tokens: int | None = None
    ) -> AsyncIterator[StreamEvent]:
        """Stream one reply (Phase 3). Retries only before the first event arrives."""
        task = task or "unknown"
        model = model_for_task(task, self.provider)
        request = self._request(system, messages, model, max_tokens, task)
        start = time.perf_counter()
        first_token: float | None = None
        sent_start = False

        async def open_stream():
            manager = self._client.beta.messages.stream(**request)
            stream = await manager.__aenter__()
            return manager, stream

        try:
            manager, stream = await self._retrying(task, open_stream)
        except anthropic.APIError as exc:
            raise claude_error(exc) from exc
        try:
            async for event in stream:
                if event.type == "message_start":
                    sent_start = True
                    yield stream_start(self.provider, model, event.message.usage.input_tokens)
                elif event.type == "text" and event.text:
                    if not sent_start:
                        sent_start = True
                        yield stream_start(self.provider, model, None)
                    first_token = first_token or time.perf_counter()
                    yield TextDelta(event.text)
            final = await stream.get_final_message()
        except anthropic.APIError as exc:
            raise claude_error(exc) from exc
        finally:
            # Closing the stream stops generation (and billing) when the visitor
            # presses Stop and this generator is closed early.
            await manager.__aexit__(None, None, None)
        usage = make_usage(
            provider=self.provider,
            task=task,
            model=model,
            input_tokens=final.usage.input_tokens,
            output_tokens=final.usage.output_tokens,
            started=start,
            first_token=first_token,
            **claude_cache_tokens(final.usage),
        )
        yield LLMResult(text=reply_text(final), usage=usage)


def build_client(provider: str) -> LLMClient:
    """One provider's client, or LLMNotConfiguredError if its settings are missing."""
    if provider == "anthropic":
        if not settings.llm_api_key:
            raise LLMNotConfiguredError("LLM_API_KEY is not set")
        return ClaudeClient(
            api_key=settings.llm_api_key,
            max_tokens=settings.llm_max_tokens,
            timeout=settings.llm_timeout_seconds,
            max_attempts=settings.llm_max_attempts,
        )
    if provider in ("openai", "ollama"):
        from app.providers.openai_compat import OpenAICompatClient

        return OpenAICompatClient.from_settings(provider)
    if provider == "fake":
        # Runs everything with no key (PC try-outs, the load test). Not for evals.
        from app.providers.fake import FakeClient

        return FakeClient()
    raise LLMNotConfiguredError(f"unsupported LLM provider: {provider!r}")


@lru_cache
def get_llm_client() -> LLMClient:
    """The client for the configured providers: one, or several with fallback (3.9)."""
    providers = settings.provider_order()
    clients: list[LLMClient] = []
    for provider in providers:
        try:
            clients.append(build_client(provider))
        except LLMNotConfiguredError as exc:
            logger.warning("Provider %s skipped: %s", provider, exc)
    if not clients:
        raise LLMNotConfiguredError(f"no usable LLM provider in {providers}")
    from app.tracing import TracedLLM  # 8.4: a span per LLM call

    if len(clients) == 1:
        return TracedLLM(clients[0])
    from app.providers.fallback import FallbackClient

    return TracedLLM(FallbackClient(clients))
