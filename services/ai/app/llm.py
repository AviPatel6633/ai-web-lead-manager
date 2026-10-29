import logging
from functools import lru_cache
from typing import Protocol

import anthropic
from anthropic.types.beta import BetaMessage, BetaMessageParam

from app.config import settings
from app.schemas import ChatMessage

logger = logging.getLogger(__name__)


class LLMError(Exception):
    """The LLM provider failed or returned nothing usable."""


class LLMNotConfiguredError(Exception):
    """The LLM provider or API key is missing or rejected."""


class LLMClient(Protocol):
    async def generate(self, system: str, messages: list[ChatMessage]) -> str: ...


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
    def __init__(self, api_key: str, model: str, max_tokens: int) -> None:
        self._client = anthropic.AsyncAnthropic(api_key=api_key)
        self._model = model
        self._max_tokens = max_tokens

    async def generate(self, system: str, messages: list[ChatMessage]) -> str:
        fallback_options = {}
        # If Claude's safety checks decline, the API retries on a fallback model.
        # Haiku has no server-side fallback, so don't ask for one there.
        if not self._model.startswith("claude-haiku"):
            fallback_options = {"betas": ["server-side-fallback-2026-07-01"], "fallbacks": "default"}

        try:
            response = await self._client.beta.messages.create(
                model=self._model,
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

        return reply_text(response)


@lru_cache
def get_llm_client() -> LLMClient:
    if settings.llm_provider != "anthropic":
        raise LLMNotConfiguredError(f"unsupported LLM_PROVIDER: {settings.llm_provider!r}")
    if not settings.llm_api_key:
        raise LLMNotConfiguredError("LLM_API_KEY is not set")
    return ClaudeClient(
        api_key=settings.llm_api_key,
        model=settings.llm_model,
        max_tokens=settings.llm_max_tokens,
    )
