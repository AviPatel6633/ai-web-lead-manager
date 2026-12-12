import asyncio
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


# In USD per 1M tokens. Check https://docs.anthropic.com pricing before changing models.
PRICES_PER_MTOK = {"claude-haiku-5-5": {"input": 0.1, "output": 0.5}}


def estimate_cost(model: str, input_tokens: int, output_tokens: int) -> float | None:
    prices = PRICES_PER_MTOK.get(model)
    if prices is None:
        logger.warning("No price data for model %s, cannot estimate cost", model)
        return None
    return (input_tokens * prices["input"] + output_tokens * prices["output"]) / 1_000_000


def model_for_task(task: str) -> str:
    model = settings.llm_models_by_task.get(task)
    if model is None:
        logger.warning("No model configured for task %r, using %s", task, settings.llm_model)
        return settings.llm_model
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


class LLMClient(Protocol):
    async def generate(
        self, system: str, messages: list[ChatMessage], task: str, max_tokens: int | None = None
    ) -> LLMResult: ...

    async def generate_tool_call(
        self, system: str, messages: list[ChatMessage], tool: dict, task: str, max_tokens: int | None = None
    ) -> tuple[dict, LLMUsage]: ...


def to_claude_messages(messages: list[ChatMessage]) -> list[BetaMessageParam]:
    return [{"role": message.role, "content": message.content} for message in messages]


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


class ClaudeClient:
    def __init__(self, api_key: str, max_tokens: int, timeout: float, max_attempts: int) -> None:
        self._client = anthropic.AsyncAnthropic(api_key=api_key, timeout=timeout, max_retries=0)
        self._max_tokens = max_tokens
        self._max_attempts = max_attempts

    async def _create_with_retries(self, *, task: str = "unknown", **request) -> BetaMessage:
        """Call Claude, retrying temporary errors with exponential backoff.

        `task` is only used in the log, so retries can be traced to the feature
        that caused them; it is not sent to Claude.
        """
        for attempt in range(1, self._max_attempts + 1):
            try:
                return await self._client.beta.messages.create(**request)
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

    async def generate(
        self, system: str, messages: list[ChatMessage], task: str, max_tokens: int | None = None
    ) -> LLMResult:
        """One LLM call. `max_tokens` caps this call's output (default LLM_MAX_TOKENS)."""
        response, usage = await self._call(
            system,
            messages,
            task,
            max_tokens,
            # Chat replies are short; low effort keeps them fast and cheap.
            output_config={"effort": "low"},
        )
        return LLMResult(text=reply_text(response), usage=usage)

    async def generate_tool_call(
        self, system: str, messages: list[ChatMessage], tool: dict, task: str, max_tokens: int | None = None
    ) -> tuple[dict, LLMUsage]:
        """One call that must answer by filling `tool`; returns the tool's input."""
        response, usage = await self._call(
            system,
            messages,
            task,
            max_tokens,
            tools=[tool],
            tool_choice={"type": "tool", "name": tool["name"]},
        )
        for block in response.content:
            if block.type == "tool_use" and block.name == tool["name"]:
                return dict(block.input), usage
        raise LLMError(f"Claude did not call {tool['name']} (stop_reason={response.stop_reason})")

    async def _call(
        self, system: str, messages: list[ChatMessage], task: str, max_tokens: int | None, **extra
    ) -> tuple[BetaMessage, LLMUsage]:
        task = task or "unknown"
        fallback_options = {}
        model = model_for_task(task)
        # If Claude's safety checks decline, the API retries on a fallback model.
        # Haiku has no server-side fallback, so don't ask for one there.
        if not model.startswith("claude-haiku"):
            fallback_options = {"betas": ["server-side-fallback-2026-07-01"], "fallbacks": "default"}

        start = time.perf_counter()

        try:
            response = await self._create_with_retries(
                task=task,
                model=model,
                max_tokens=max_tokens or self._max_tokens,
                system=system,
                messages=to_claude_messages(messages),
                **extra,
                **fallback_options,
            )
        except (anthropic.AuthenticationError, anthropic.PermissionDeniedError) as exc:
            raise LLMNotConfiguredError(f"Claude rejected the API key: {exc}") from exc
        except anthropic.RateLimitError as exc:
            raise LLMError(f"Claude rate limit hit: {exc}") from exc
        except anthropic.APIStatusError as exc:
            raise LLMError(f"Claude returned HTTP {exc.status_code}: {exc}") from exc
        # APITimeoutError is a child of APIConnectionError, so it must come first.
        except anthropic.APITimeoutError as exc:
            raise LLMTimeoutError(f"Claude timed out: {exc}") from exc
        except anthropic.APIConnectionError as exc:
            raise LLMError(f"Could not reach Claude: {exc}") from exc

        end = time.perf_counter()
        input_tokens = response.usage.input_tokens
        output_tokens = response.usage.output_tokens
        time_taken = (end - start) * 1000
        cost = estimate_cost(model, input_tokens, output_tokens)
        cost_text = f"${cost:.6f}" if cost is not None else "unknown"
        logger.info(
            "task: %s | model: %s | Claude API Usage: "
            "%s input and %s output tokens in %.0f ms (estimate cost %s)",
            task,
            model,
            input_tokens,
            output_tokens,
            time_taken,
            cost_text,
        )
        usage = LLMUsage(
            task=task,
            model=model,
            input_tokens=input_tokens,
            output_tokens=output_tokens,
            # No price for this model: estimate_cost already logged a warning, and
            # the call is saved with cost 0 rather than not at all.
            cost_usd=cost if cost is not None else 0.0,
            latency_ms=round(time_taken),
        )
        return response, usage


@lru_cache
def get_llm_client() -> LLMClient:
    if settings.llm_provider != "anthropic":
        raise LLMNotConfiguredError(f"unsupported LLM_PROVIDER: {settings.llm_provider!r}")
    if not settings.llm_api_key:
        raise LLMNotConfiguredError("LLM_API_KEY is not set")
    return ClaudeClient(
        api_key=settings.llm_api_key,
        max_tokens=settings.llm_max_tokens,
        timeout=settings.llm_timeout_seconds,
        max_attempts=settings.llm_max_attempts,
    )
