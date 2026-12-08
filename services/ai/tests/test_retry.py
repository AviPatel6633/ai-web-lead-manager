import asyncio
from types import SimpleNamespace

import anthropic
from anthropic.types.beta import BetaMessage
import httpx
import pytest

from app import llm
from app.llm import ClaudeClient, LLMError, LLMTimeoutError, backoff_delay, is_retryable
from app.schemas import ChatMessage

REQUEST = httpx.Request("POST", "https://api.anthropic.com/v1/messages")


def status_error(code: int) -> anthropic.APIStatusError:
    return anthropic.APIStatusError(
        f"HTTP {code}", response=httpx.Response(code, request=REQUEST), body=None
    )


class FakeMessages:
    """Stands in for the SDK's `beta.messages`: raises the queued errors, then returns a reply."""

    def __init__(self, errors: list[Exception], reply: object = "reply"):
        self.errors = list(errors)
        self.reply = reply
        self.calls = 0
        self.last_request: dict = {}

    async def create(self, **request):
        self.calls += 1
        self.last_request = request
        if self.errors:
            raise self.errors.pop(0)
        return self.reply


def make_client(fake: FakeMessages, max_attempts: int = 3) -> ClaudeClient:
    client = ClaudeClient(api_key="test", max_tokens=100, timeout=1.0, max_attempts=max_attempts)
    client._client = SimpleNamespace(beta=SimpleNamespace(messages=fake))
    return client


@pytest.fixture
def sleeps(monkeypatch):
    """Record backoff waits instead of really sleeping."""
    waits: list[float] = []

    async def fake_sleep(seconds: float) -> None:
        waits.append(seconds)

    monkeypatch.setattr(llm.asyncio, "sleep", fake_sleep)
    return waits


@pytest.mark.parametrize(
    ("error", "expected"),
    [
        (anthropic.APIConnectionError(request=REQUEST), True),
        (anthropic.APITimeoutError(request=REQUEST), True),
        (status_error(408), True),
        (status_error(409), True),
        (status_error(429), True),
        (status_error(500), True),
        (status_error(529), True),
        (status_error(400), False),
        (status_error(401), False),
        (status_error(403), False),
        (status_error(404), False),
        (ValueError("oops"), False),
    ],
)
def test_is_retryable(error, expected):
    assert is_retryable(error) is expected


@pytest.mark.parametrize(
    ("attempt", "low", "high"),
    [(1, 0.25, 0.5), (2, 0.5, 1.0), (3, 1.0, 2.0), (5, 4.0, 8.0), (10, 4.0, 8.0)],
)
def test_backoff_delay_doubles_and_caps(attempt, low, high):
    for _ in range(50):
        assert low <= backoff_delay(attempt) <= high


def test_retries_temporary_errors_then_succeeds(sleeps):
    fake = FakeMessages([status_error(529), anthropic.APIConnectionError(request=REQUEST)])

    result = asyncio.run(make_client(fake)._create_with_retries(model="m"))

    assert result == "reply"
    assert fake.calls == 3
    assert len(sleeps) == 2


def test_retry_warning_names_the_task(sleeps, caplog):
    fake = FakeMessages([status_error(529)])

    with caplog.at_level("WARNING", logger=llm.logger.name):
        asyncio.run(make_client(fake)._create_with_retries(task="extract", model="m"))

    assert "task: extract" in caplog.text
    assert "task" not in fake.last_request


def test_gives_up_after_max_attempts(sleeps):
    fake = FakeMessages([status_error(529)] * 5)

    with pytest.raises(anthropic.APIStatusError):
        asyncio.run(make_client(fake, max_attempts=3)._create_with_retries(model="m"))

    assert fake.calls == 3
    assert len(sleeps) == 2


def test_does_not_retry_bad_api_key(sleeps):
    fake = FakeMessages([status_error(401)])

    with pytest.raises(anthropic.APIStatusError):
        asyncio.run(make_client(fake)._create_with_retries(model="m"))

    assert fake.calls == 1
    assert sleeps == []


def test_generate_turns_final_failure_into_llm_error(sleeps):
    fake = FakeMessages([status_error(529)] * 3)
    messages = [ChatMessage(role="user", content="Hi")]

    with pytest.raises(LLMError):
        asyncio.run(make_client(fake).generate("system", messages, task="chat"))

    assert fake.calls == 3


def test_generate_turns_final_timeout_into_llm_timeout_error(sleeps):
    fake = FakeMessages([anthropic.APITimeoutError(request=REQUEST)] * 3)
    messages = [ChatMessage(role="user", content="Hi")]

    with pytest.raises(LLMTimeoutError):
        asyncio.run(make_client(fake).generate("system", messages, task="chat"))

    assert fake.calls == 3


def test_generate_returns_the_text_and_its_usage(sleeps, monkeypatch):
    monkeypatch.setattr(llm.settings, "llm_models_by_task", {"chat": "claude-haiku-5-5"})
    reply = BetaMessage.model_validate({
        "id": "msg_test",
        "type": "message",
        "role": "assistant",
        "model": "claude-haiku-5-5",
        "content": [{"type": "text", "text": "Hello"}],
        "stop_reason": "end_turn",
        "usage": {"input_tokens": 1000, "output_tokens": 200},
    })
    fake = FakeMessages([], reply=reply)
    messages = [ChatMessage(role="user", content="Hi")]

    result = asyncio.run(make_client(fake).generate("system", messages, task="chat"))

    assert result.text == "Hello"
    assert result.usage.task == "chat"
    assert result.usage.model == "claude-haiku-5-5"
    assert (result.usage.input_tokens, result.usage.output_tokens) == (1000, 200)
    # $0.10 per 1M input tokens and $0.50 per 1M output tokens (PRICES_PER_MTOK).
    assert result.usage.cost_usd == pytest.approx((1000 * 0.1 + 200 * 0.5) / 1_000_000)
    assert result.usage.latency_ms >= 0
