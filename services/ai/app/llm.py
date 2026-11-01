import logging
from functools import lru_cache
from typing import Protocol
import time

import anthropic
from anthropic.types.beta import BetaMessage, BetaMessageParam

from app.config import settings
from app.schemas import ChatMessage


logger = logging.getLogger(__name__)


PRICES_PER_MTOK = {"claude-haiku-5-5": {"input": 0.1, "output": 0.5}}  # in USD per 1M tokens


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


class LLMError(Exception):
    """The LLM provider failed or returned nothing usable."""


class LLMNotConfiguredError(Exception):
    """The LLM provider or API key is missing or rejected."""


class LLMClient(Protocol):
    async def generate(self, system: str, messages: list[ChatMessage], task: str) -> str: ...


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
    def __init__(self, api_key: str, max_tokens: int) -> None:
        self._client = anthropic.AsyncAnthropic(api_key=api_key)
        self._max_tokens = max_tokens

    async def generate(self, system: str, messages: list[ChatMessage], task: str) -> str:
        task = task or "unknown"
        fallback_options = {}
        model = model_for_task(task)
        # If Claude's safety checks decline, the API retries on a fallback model.
        # Haiku has no server-side fallback, so don't ask for one there.
        if not model.startswith("claude-haiku"):
            fallback_options = {"betas": ["server-side-fallback-2026-07-01"], "fallbacks": "default"}

        start = time.perf_counter()

        try:
            response = await self._client.beta.messages.create(
                model=model,
                max_tokens=self._max_tokens,
                system=system,
                messages=to_claude_messages(messages),
                # Chat replies are short; low effort keeps them fast and cheap.
                output_config={"effort": "low"},
                **fallback_options,
            )
        except (anthropic.AuthenticationError, anthropic.PermissionDeniedError) as exc:
            raise LLMNotConfiguredError(f"Claude rejected the API key: {exc}") from exc
        except anthropic.RateLimitError as exc:
            raise LLMError(f"Claude rate limit hit: {exc}") from exc
        except anthropic.APIStatusError as exc:
            raise LLMError(f"Claude returned HTTP {exc.status_code}: {exc}") from exc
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
        return reply_text(response)


@lru_cache
def get_llm_client() -> LLMClient:
    if settings.llm_provider != "anthropic":
        raise LLMNotConfiguredError(f"unsupported LLM_PROVIDER: {settings.llm_provider!r}")
    if not settings.llm_api_key:
        raise LLMNotConfiguredError("LLM_API_KEY is not set")
    return ClaudeClient(
        api_key=settings.llm_api_key,
        max_tokens=settings.llm_max_tokens,
    )
