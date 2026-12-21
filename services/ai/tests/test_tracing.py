"""Tracing (8.4): requests join the API's trace; each LLM call is a span."""

import asyncio

from fastapi.testclient import TestClient
from opentelemetry.sdk.trace.export import SimpleSpanProcessor
from opentelemetry.sdk.trace.export.in_memory_span_exporter import InMemorySpanExporter

from app import tracing
from app.llm import LLMResult, StructuredResult, get_llm_client, stream_start, TextDelta
from app.main import app
from app.schemas import ChatMessage, LLMUsage

exporter = InMemorySpanExporter()
tracing.setup(SimpleSpanProcessor(exporter))

TRACE = "4bf92f3577b34da6a3ce929d0e0e4736"
PARENT = "00f067aa0ba902b7"


def usage(task="chat"):
    return LLMUsage(task=task, provider="anthropic", model="claude-haiku-5-5", input_tokens=120, output_tokens=8, cost_usd=0.0001, latency_ms=700)


class FakeLLM:
    async def generate(self, system, messages, task, max_tokens=None):
        return LLMResult(text="Hello!", usage=usage(task))

    async def generate_structured(self, system, messages, tool, task, max_tokens=None):
        return StructuredResult({"flagged": False, "category": None}, usage(task))

    async def stream(self, system, messages, task, max_tokens=None):
        yield stream_start("anthropic", "claude-haiku-5-5", 120)
        yield TextDelta("Hel")
        yield TextDelta("lo!")
        yield LLMResult(text="Hello!", usage=usage(task))


def test_a_chat_request_joins_the_callers_trace_with_an_llm_span():
    exporter.clear()
    app.dependency_overrides[get_llm_client] = lambda: tracing.TracedLLM(FakeLLM())
    try:
        res = TestClient(app).post(
            "/chat",
            json={"messages": [{"role": "user", "content": "Hi"}]},
            headers={"traceparent": f"00-{TRACE}-{PARENT}-01"},
        )
    finally:
        app.dependency_overrides.clear()
    assert res.status_code == 200
    spans = {s.name: s for s in exporter.get_finished_spans()}
    request, llm = spans["POST /chat"], spans["llm chat"]
    assert format(request.context.trace_id, "032x") == TRACE
    assert format(request.parent.span_id, "016x") == PARENT
    assert llm.parent.span_id == request.context.span_id
    assert llm.attributes["gen_ai.request.model"] == "claude-haiku-5-5"
    assert llm.attributes["gen_ai.usage.input_tokens"] == 120
    assert request.attributes["http.response.status_code"] == 200


def test_a_streamed_call_is_one_span_with_its_usage():
    exporter.clear()

    async def consume():
        out = []
        async for event in tracing.TracedLLM(FakeLLM()).stream("s", [ChatMessage(role="user", content="Hi")], task="chat"):
            out.append(event)
        return out

    events = asyncio.run(consume())
    assert len(events) == 4
    (span,) = exporter.get_finished_spans()
    assert span.name == "llm chat (stream)"
    assert span.attributes["gen_ai.usage.output_tokens"] == 8


def test_a_failed_call_is_an_error_span():
    exporter.clear()

    class Broken(FakeLLM):
        async def generate(self, system, messages, task, max_tokens=None):
            raise RuntimeError("provider down")

    try:
        asyncio.run(tracing.TracedLLM(Broken()).generate("s", [], task="summary"))
    except RuntimeError:
        pass
    (span,) = exporter.get_finished_spans()
    assert span.name == "llm summary" and not span.status.is_ok
