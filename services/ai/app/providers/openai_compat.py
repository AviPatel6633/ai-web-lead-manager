"""OpenAI (3.7) and Ollama (3.8) behind the same LLMClient protocol.

Ollama serves an OpenAI-compatible API on http://localhost:11434/v1, so one
client covers both; only the base URL, key and model map differ.
"""

import json
import time
from collections.abc import AsyncIterator

import openai

from app.config import settings
from app.llm import (
    LLMError,
    LLMNotConfiguredError,
    LLMResult,
    LLMTimeoutError,
    StreamEvent,
    StructuredResult,
    TextDelta,
    make_usage,
    plain_system,
    model_for_task,
    stream_start,
)
from app.schemas import ChatMessage


def openai_error(provider: str, exc: Exception) -> Exception:
    if isinstance(exc, (openai.AuthenticationError, openai.PermissionDeniedError)):
        return LLMNotConfiguredError(f"{provider} rejected the API key: {exc}")
    if isinstance(exc, openai.APITimeoutError):
        return LLMTimeoutError(f"{provider} timed out: {exc}")
    if isinstance(exc, openai.APIStatusError):
        return LLMError(f"{provider} returned HTTP {exc.status_code}: {exc}")
    return LLMError(f"Could not reach {provider}: {exc}")


def openai_file_part(f) -> dict:
    url = f"data:{f.media_type};base64,{f.data}"
    if f.media_type == "application/pdf":
        return {"type": "file", "file": {"filename": "attachment.pdf", "file_data": url}}
    return {"type": "image_url", "image_url": {"url": url}}


def openai_content(m: ChatMessage):
    if not m.files:
        return m.content
    return [*(openai_file_part(f) for f in m.files), {"type": "text", "text": m.content}]


def to_openai_messages(system: str, messages: list[ChatMessage]) -> list[dict]:
    return [{"role": "system", "content": plain_system(system)}] + [
        {"role": m.role, "content": openai_content(m)} for m in messages
    ]


def openai_input(usage) -> dict[str, int]:
    """10.1: OpenAI caches long prompts by itself and counts the cached part
    inside prompt_tokens; split it out so it is priced as a cache read."""
    if not usage:
        return {"input_tokens": 0, "cache_read_tokens": 0}
    details = getattr(usage, "prompt_tokens_details", None)
    cached = (getattr(details, "cached_tokens", None) or 0) if details else 0
    return {"input_tokens": usage.prompt_tokens - cached, "cache_read_tokens": cached}


class OpenAICompatClient:
    def __init__(self, provider: str, client, max_tokens: int) -> None:
        self.provider = provider
        self._client = client
        self._max_tokens = max_tokens

    @classmethod
    def from_settings(cls, provider: str) -> "OpenAICompatClient":
        if provider == "openai":
            if not settings.openai_api_key:
                raise LLMNotConfiguredError("OPENAI_API_KEY is not set")
            client = openai.AsyncOpenAI(
                api_key=settings.openai_api_key,
                base_url=settings.openai_base_url or None,
                timeout=settings.llm_timeout_seconds,
                max_retries=settings.llm_max_attempts - 1,
            )
        else:  # ollama: no key, local server
            client = openai.AsyncOpenAI(
                api_key="ollama",
                base_url=settings.ollama_base_url,
                timeout=settings.llm_timeout_seconds,
                max_retries=settings.llm_max_attempts - 1,
            )
        return cls(provider, client, settings.llm_max_tokens)

    def _limit(self, max_tokens: int | None) -> dict:
        # OpenAI's newer models take max_completion_tokens; Ollama takes max_tokens.
        key = "max_completion_tokens" if self.provider == "openai" else "max_tokens"
        return {key: max_tokens or self._max_tokens}

    async def generate(
        self, system: str, messages: list[ChatMessage], task: str, max_tokens: int | None = None
    ) -> LLMResult:
        model = model_for_task(task, self.provider)
        start = time.perf_counter()
        try:
            response = await self._client.chat.completions.create(
                model=model, messages=to_openai_messages(system, messages), **self._limit(max_tokens)
            )
        except openai.APIError as exc:
            raise openai_error(self.provider, exc) from exc
        text = (response.choices[0].message.content or "") if response.choices else ""
        if not text.strip():
            raise LLMError(f"{self.provider} returned no text")
        usage = make_usage(
            provider=self.provider,
            task=task,
            model=model,
            output_tokens=response.usage.completion_tokens if response.usage else 0,
            **openai_input(response.usage),
            started=start,
        )
        return LLMResult(text=text, usage=usage)

    async def generate_structured(
        self,
        system: str,
        messages: list[ChatMessage],
        tool: dict,
        task: str,
        max_tokens: int | None = None,
    ) -> StructuredResult:
        model = model_for_task(task, self.provider)
        start = time.perf_counter()
        function = {
            "name": tool["name"],
            "description": tool.get("description", ""),
            "parameters": tool["input_schema"],
        }
        try:
            response = await self._client.chat.completions.create(
                model=model,
                messages=to_openai_messages(system, messages),
                tools=[{"type": "function", "function": function}],
                tool_choice={"type": "function", "function": {"name": tool["name"]}},
                **self._limit(max_tokens),
            )
        except openai.APIError as exc:
            raise openai_error(self.provider, exc) from exc
        usage = make_usage(
            provider=self.provider,
            task=task,
            model=model,
            output_tokens=response.usage.completion_tokens if response.usage else 0,
            **openai_input(response.usage),
            started=start,
        )
        calls = response.choices[0].message.tool_calls if response.choices else None
        if not calls:
            raise LLMError(f"{self.provider} did not fill the {tool['name']} tool")
        try:
            data = json.loads(calls[0].function.arguments)
        except json.JSONDecodeError as exc:
            # Bad JSON is worth one more try (4.3), so it is an LLMError, not a crash.
            raise LLMError(f"{self.provider} returned invalid JSON: {exc}") from exc
        return StructuredResult(data=data, usage=usage)

    async def generate_with_tools(self, system: str, messages: list, tools: list[dict], task: str, max_tokens: int | None = None):
        """One agent step (9.1) with OpenAI-style function calling."""
        from app.agent.messages import ToolCall, ToolTurn, to_openai

        model = model_for_task(task, self.provider)
        start = time.perf_counter()
        functions = [
            {"type": "function", "function": {"name": t["name"], "description": t.get("description", ""), "parameters": t["input_schema"]}}
            for t in tools
        ]
        try:
            response = await self._client.chat.completions.create(
                model=model, messages=to_openai(system, messages), tools=functions, **self._limit(max_tokens)
            )
        except openai.APIError as exc:
            raise openai_error(self.provider, exc) from exc
        usage = make_usage(
            provider=self.provider,
            task=task,
            model=model,
            output_tokens=response.usage.completion_tokens if response.usage else 0,
            **openai_input(response.usage),
            started=start,
        )
        message = response.choices[0].message if response.choices else None
        calls = []
        for c in (message.tool_calls or []) if message else []:
            try:
                args = json.loads(c.function.arguments or "{}")
            except json.JSONDecodeError:
                args = {"_invalid_json": c.function.arguments}  # the loop reports it back to the model (9.2)
            calls.append(ToolCall(c.id, c.function.name, args))
        finish = response.choices[0].finish_reason if response.choices else ""
        return ToolTurn(text=(message.content or "") if message else "", tool_calls=calls, usage=usage, stop_reason=finish or "")

    async def stream(
        self, system: str, messages: list[ChatMessage], task: str, max_tokens: int | None = None
    ) -> AsyncIterator[StreamEvent]:
        model = model_for_task(task, self.provider)
        start = time.perf_counter()
        first_token: float | None = None
        parts: list[str] = []
        input_tokens = output_tokens = cached = 0
        try:
            stream = await self._client.chat.completions.create(
                model=model,
                messages=to_openai_messages(system, messages),
                stream=True,
                stream_options={"include_usage": True},
                **self._limit(max_tokens),
            )
        except openai.APIError as exc:
            raise openai_error(self.provider, exc) from exc
        yield stream_start(self.provider, model, None)
        try:
            async for chunk in stream:
                if chunk.usage:
                    input_tokens = chunk.usage.prompt_tokens
                    output_tokens = chunk.usage.completion_tokens
                    cached = openai_input(chunk.usage)["cache_read_tokens"]
                for choice in chunk.choices or []:
                    piece = choice.delta.content if choice.delta else None
                    if piece:
                        first_token = first_token or time.perf_counter()
                        parts.append(piece)
                        yield TextDelta(piece)
        except openai.APIError as exc:
            raise openai_error(self.provider, exc) from exc
        finally:
            close = getattr(stream, "close", None)
            if close is not None:
                await close()
        text = "".join(parts)
        if not text.strip():
            raise LLMError(f"{self.provider} returned no text")
        usage = make_usage(
            provider=self.provider,
            task=task,
            model=model,
            input_tokens=input_tokens - cached,
            output_tokens=output_tokens,
            started=start,
            first_token=first_token,
            cache_read_tokens=cached,
        )
        yield LLMResult(text=text, usage=usage)
