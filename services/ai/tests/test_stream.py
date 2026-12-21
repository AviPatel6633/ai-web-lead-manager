"""Streaming replies over SSE (step 3.3) and their usage (3.6)."""

import json
from types import SimpleNamespace

import asyncio
import pytest
from fastapi.testclient import TestClient

from app.llm import (
    ClaudeClient,
    LLMError,
    LLMResult,
    LLMTimeoutError,
    StreamStart,
    TextDelta,
    get_llm_client,
)
from app.main import app
from app.schemas import ChatMessage, LLMUsage


def usage(task="chat", provider="anthropic") -> LLMUsage:
    return LLMUsage(task=task, provider=provider, model="claude-haiku-5-5", input_tokens=10,
                    output_tokens=5, cost_usd=0.0000035, latency_ms=50, time_to_first_token_ms=20)


class StreamingLLM:
    def __init__(self, pieces=("Hel", "lo!"), fail_after: int | None = None, error=LLMError("boom")):
        self.pieces = pieces
        self.fail_after = fail_after
        self.error = error

    async def generate(self, system, messages, task, max_tokens=None):
        return LLMResult(text="".join(self.pieces), usage=usage(task))

    async def stream(self, system, messages, task, max_tokens=None):
        yield StreamStart("anthropic", "claude-haiku-5-5", 10, 0.1, 0.5)
        for i, piece in enumerate(self.pieces):
            if self.fail_after is not None and i == self.fail_after:
                raise self.error
            yield TextDelta(piece)
        yield LLMResult(text="".join(self.pieces), usage=usage(task))


class GenerateOnlyLLM:
    async def generate(self, system, messages, task, max_tokens=None):
        return LLMResult(text="Whole reply.", usage=usage(task))


def parse_sse(text: str) -> list[tuple[str, dict]]:
    events = []
    for block in text.strip().split("\n\n"):
        lines = dict(line.split(": ", 1) for line in block.splitlines())
        events.append((lines["event"], json.loads(lines["data"])))
    return events


def post_stream(llm) -> list[tuple[str, dict]]:
    app.dependency_overrides[get_llm_client] = lambda: llm
    try:
        body = {"messages": [{"role": "user", "content": "Hi"}]}
        response = TestClient(app).post("/chat/stream", json=body)
    finally:
        app.dependency_overrides.clear()
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/event-stream")
    return parse_sse(response.text)


def test_stream_sends_start_then_deltas_then_done():
    events = post_stream(StreamingLLM())
    assert [name for name, _ in events] == ["start", "delta", "delta", "done"]
    assert events[0][1]["input_tokens"] == 10
    assert events[0][1]["price_output_per_mtok"] == 0.5
    assert "".join(d["text"] for name, d in events if name == "delta") == "Hello!"
    done = events[-1][1]
    assert done["reply"] == "Hello!"
    assert done["usage"][0]["provider"] == "anthropic"
    assert done["usage"][0]["time_to_first_token_ms"] == 20


def test_a_client_without_stream_sends_the_whole_reply_as_one_delta():
    events = post_stream(GenerateOnlyLLM())
    assert [name for name, _ in events] == ["start", "delta", "done"]
    assert events[1][1] == {"text": "Whole reply."}


def test_an_error_mid_stream_becomes_an_error_event():
    events = post_stream(StreamingLLM(pieces=("a", "b", "c"), fail_after=2))
    assert [name for name, _ in events] == ["start", "delta", "delta", "error"]
    assert events[-1][1] == {"status": 502, "detail": "LLM request failed"}


def test_a_timeout_is_a_504_error_event():
    events = post_stream(StreamingLLM(fail_after=0, error=LLMTimeoutError("slow")))
    assert events[-1] == ("error", {"status": 504, "detail": "LLM request timed out"})


# --- ClaudeClient.stream against a fake SDK stream ---


class FakeStream:
    def __init__(self, events, final):
        self.events = events
        self.final = final
        self.closed = False

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        self.closed = True

    def __aiter__(self):
        async def gen():
            for e in self.events:
                yield e
        return gen()

    async def get_final_message(self):
        return self.final


def test_claude_stream_yields_start_deltas_and_usage():
    final = SimpleNamespace(
        stop_reason="end_turn",
        content=[SimpleNamespace(type="text", text="Hi there")],
        usage=SimpleNamespace(input_tokens=1000, output_tokens=200),
    )
    fake = FakeStream(
        [
            SimpleNamespace(type="message_start", message=SimpleNamespace(usage=SimpleNamespace(input_tokens=1000))),
            SimpleNamespace(type="text", text="Hi "),
            SimpleNamespace(type="text", text="there"),
        ],
        final,
    )
    client = ClaudeClient(api_key="test", max_tokens=100, timeout=1.0, max_attempts=1)
    client._client = SimpleNamespace(beta=SimpleNamespace(messages=SimpleNamespace(stream=lambda **r: fake)))

    async def collect():
        return [e async for e in client.stream("system", [ChatMessage(role="user", content="Hi")], task="chat")]

    events = asyncio.run(collect())
    assert isinstance(events[0], StreamStart) and events[0].input_tokens == 1000
    assert [e.text for e in events if isinstance(e, TextDelta)] == ["Hi ", "there"]
    result = events[-1]
    assert isinstance(result, LLMResult) and result.text == "Hi there"
    assert result.usage.cost_usd == pytest.approx((1000 * 0.1 + 200 * 0.5) / 1_000_000)
    assert result.usage.time_to_first_token_ms is not None
    assert fake.closed
