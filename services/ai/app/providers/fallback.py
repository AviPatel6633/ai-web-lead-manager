"""Provider fallback with a circuit breaker per provider (step 3.9, Phase 3 F2-F4).

Calls go to the first provider whose circuit is closed. On LLMError or
LLMTimeoutError the next provider is tried. In a stream, fallback happens only
before the first token reaches the visitor; after that the error goes through.
"""

import logging
import time
from collections.abc import AsyncIterator, Callable

from app.config import settings
from app.llm import LLMClient, LLMError, LLMResult, StreamEvent, StructuredResult, TextDelta
from app.schemas import ChatMessage

logger = logging.getLogger(__name__)


class CircuitBreaker:
    """closed -> (N failures in a row) -> open for `cooldown` s -> half-open trial."""

    def __init__(
        self,
        name: str,
        threshold: int,
        cooldown: float,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self.name = name
        self.threshold = threshold
        self.cooldown = cooldown
        self.clock = clock
        self.failures = 0
        self.opened_at: float | None = None

    @property
    def state(self) -> str:
        if self.opened_at is None:
            return "closed"
        if self.clock() - self.opened_at >= self.cooldown:
            return "half-open"
        return "open"

    def allows(self) -> bool:
        return self.state != "open"

    def success(self) -> None:
        if self.opened_at is not None:
            logger.info("Provider %s recovered; circuit closed", self.name)
        self.failures = 0
        self.opened_at = None

    def failure(self) -> None:
        self.failures += 1
        if self.state == "half-open" or self.failures >= self.threshold:
            self.opened_at = self.clock()
            logger.warning(
                "Provider %s failed %d time(s) in a row; skipping it for %.0f s",
                self.name,
                self.failures,
                self.cooldown,
            )


class FallbackClient:
    provider = "fallback"

    def __init__(self, clients: list[LLMClient], clock: Callable[[], float] = time.monotonic):
        self.clients = clients
        self.breakers = [
            CircuitBreaker(
                getattr(c, "provider", f"provider{i}"),
                settings.circuit_failure_threshold,
                settings.circuit_cooldown_seconds,
                clock,
            )
            for i, c in enumerate(clients)
        ]

    def _candidates(self):
        usable = [(c, b) for c, b in zip(self.clients, self.breakers) if b.allows()]
        # Every circuit open: still try them all rather than fail without trying.
        return usable or list(zip(self.clients, self.breakers))

    async def generate(
        self, system: str, messages: list[ChatMessage], task: str, max_tokens: int | None = None
    ) -> LLMResult:
        last: Exception | None = None
        for client, breaker in self._candidates():
            try:
                result = await client.generate(system, messages, task=task, max_tokens=max_tokens)
            except LLMError as exc:  # LLMTimeoutError is a child of LLMError
                breaker.failure()
                logger.warning("Provider %s failed for task %s: %s", breaker.name, task, exc)
                last = exc
                continue
            breaker.success()
            return result
        raise last or LLMError("no provider available")

    async def generate_with_tools(self, system, messages, tools, task, max_tokens=None):
        last: Exception | None = None
        for client, breaker in self._candidates():
            try:
                result = await client.generate_with_tools(system, messages, tools=tools, task=task, max_tokens=max_tokens)
            except LLMError as exc:
                breaker.failure()
                logger.warning("Provider %s failed for task %s: %s", breaker.name, task, exc)
                last = exc
                continue
            breaker.success()
            return result
        raise last or LLMError("no provider available")

    async def generate_structured(
        self,
        system: str,
        messages: list[ChatMessage],
        tool: dict,
        task: str,
        max_tokens: int | None = None,
    ) -> StructuredResult:
        last: Exception | None = None
        for client, breaker in self._candidates():
            try:
                result = await client.generate_structured(
                    system, messages, tool=tool, task=task, max_tokens=max_tokens
                )
            except LLMError as exc:
                breaker.failure()
                logger.warning("Provider %s failed for task %s: %s", breaker.name, task, exc)
                last = exc
                continue
            breaker.success()
            return result
        raise last or LLMError("no provider available")

    async def stream(
        self, system: str, messages: list[ChatMessage], task: str, max_tokens: int | None = None
    ) -> AsyncIterator[StreamEvent]:
        last: Exception | None = None
        for client, breaker in self._candidates():
            sent_text = False
            held = []  # events before the first token: dropped if this provider fails
            try:
                async for event in client.stream(system, messages, task=task, max_tokens=max_tokens):
                    if isinstance(event, TextDelta) and not sent_text:
                        sent_text = True
                        for early in held:
                            yield early
                    if isinstance(event, LLMResult) and not sent_text:
                        for early in held:
                            yield early
                        held = []
                        yield event
                    elif sent_text:
                        yield event
                    else:
                        held.append(event)
            except LLMError as exc:
                breaker.failure()
                logger.warning("Provider %s failed mid-stream for task %s: %s", breaker.name, task, exc)
                if sent_text:
                    raise
                last = exc
                continue
            breaker.success()
            return
        raise last or LLMError("no provider available")
