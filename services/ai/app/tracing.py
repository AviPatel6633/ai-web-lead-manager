"""Tracing (step 8.4): OpenTelemetry spans for each request and LLM call.

apps/api sends its trace in the W3C `traceparent` header, so the spans here
join the API's trace: one view of a chat turn from the browser's request to
every model call, with model, tokens, cost and time to first token.

Off unless OTEL_EXPORTER_OTLP_ENDPOINT is set (Jaeger, Grafana Tempo, or
Langfuse's OTLP endpoint). Off, every span is a free no-op.
"""

import logging
import os
from collections.abc import AsyncIterator

from opentelemetry import context, trace
from opentelemetry.sdk.resources import Resource
from opentelemetry.sdk.trace import SpanProcessor, TracerProvider
from opentelemetry.sdk.trace.export import BatchSpanProcessor
from opentelemetry.trace import Status, StatusCode
from opentelemetry.trace.propagation.tracecontext import TraceContextTextMapPropagator

from app.llm import LLMClient, LLMResult, StreamStart, StructuredResult, TextDelta
from app.schemas import ChatMessage, LLMUsage

logger = logging.getLogger(__name__)
tracer = trace.get_tracer("lead-manager-ai")
propagator = TraceContextTextMapPropagator()


def setup(processor: SpanProcessor | None = None) -> bool:
    """Turn tracing on at startup; tests pass an in-memory processor."""
    endpoint = os.environ.get("OTEL_EXPORTER_OTLP_ENDPOINT")
    if processor is None and not endpoint:
        return False
    if processor is None:
        from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter

        processor = BatchSpanProcessor(OTLPSpanExporter())
    name = os.environ.get("OTEL_SERVICE_NAME", "lead-manager-ai")
    provider = TracerProvider(resource=Resource.create({"service.name": name}))
    provider.add_span_processor(processor)
    trace.set_tracer_provider(provider)
    logger.info("Tracing on (%s)", endpoint or "test processor")
    return True


class TracingMiddleware:
    """One span per request, joined to the caller's trace. Plain ASGI, so a
    streamed reply stays inside the span until its last event is sent."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        headers = {k.decode("latin-1"): v.decode("latin-1") for k, v in scope.get("headers", [])}
        parent = propagator.extract(headers)
        token = context.attach(parent)
        status = {"code": 0}

        async def capture(message):
            if message["type"] == "http.response.start":
                status["code"] = message["status"]
            await send(message)

        try:
            with tracer.start_as_current_span(f"{scope['method']} {scope['path']}", kind=trace.SpanKind.SERVER) as span:
                await self.app(scope, receive, capture)
                span.set_attribute("http.response.status_code", status["code"])
                if status["code"] >= 500:
                    span.set_status(Status(StatusCode.ERROR))
        finally:
            context.detach(token)


def usage_attributes(usage: LLMUsage) -> dict:
    """OpenTelemetry GenAI semantic conventions, plus our cost."""
    attrs = {
        "gen_ai.system": usage.provider,
        "gen_ai.request.model": usage.model,
        "gen_ai.usage.input_tokens": usage.input_tokens,
        "gen_ai.usage.output_tokens": usage.output_tokens,
        "llm.cost_usd": usage.cost_usd,
        "llm.latency_ms": usage.latency_ms,
    }
    if usage.time_to_first_token_ms is not None:
        attrs["llm.time_to_first_token_ms"] = usage.time_to_first_token_ms
    return attrs


class TracedLLM:
    """Wraps any LLMClient: each call becomes a span named after its task."""

    def __init__(self, inner: LLMClient) -> None:
        self.inner = inner

    async def generate(self, system: str, messages: list[ChatMessage], task: str, max_tokens: int | None = None) -> LLMResult:
        with tracer.start_as_current_span(f"llm {task}", attributes={"gen_ai.operation.name": task}) as span:
            result = await self.inner.generate(system, messages, task=task, max_tokens=max_tokens)
            span.set_attributes(usage_attributes(result.usage))
            return result

    async def generate_structured(self, system, messages, tool, task, max_tokens=None) -> StructuredResult:
        with tracer.start_as_current_span(f"llm {task}", attributes={"gen_ai.operation.name": task}) as span:
            result = await self.inner.generate_structured(system, messages, tool=tool, task=task, max_tokens=max_tokens)
            span.set_attributes(usage_attributes(result.usage))
            return result

    async def generate_with_tools(self, system, messages, tools, task, max_tokens=None):
        with tracer.start_as_current_span(f"llm {task}", attributes={"gen_ai.operation.name": task}) as span:
            result = await self.inner.generate_with_tools(system, messages, tools=tools, task=task, max_tokens=max_tokens)
            span.set_attributes(usage_attributes(result.usage))
            span.set_attribute("llm.tool_calls", len(result.tool_calls))
            return result

    async def stream(
        self, system: str, messages: list[ChatMessage], task: str, max_tokens: int | None = None
    ) -> AsyncIterator[StreamStart | TextDelta | LLMResult]:
        # A plain span, not the "current" one: a generator can be closed from
        # another context (Stop pressed), where detaching a context would fail.
        span = tracer.start_span(f"llm {task} (stream)", attributes={"gen_ai.operation.name": task})
        try:
            async for event in self.inner.stream(system, messages, task=task, max_tokens=max_tokens):
                if isinstance(event, LLMResult):
                    span.set_attributes(usage_attributes(event.usage))
                yield event
        except GeneratorExit:
            span.set_attribute("llm.stopped_early", True)
            raise
        except Exception as exc:
            span.record_exception(exc)
            span.set_status(Status(StatusCode.ERROR, str(exc)))
            raise
        finally:
            span.end()

    def __getattr__(self, name):
        # Anything else (batch helpers, provider names) goes to the real client.
        return getattr(self.inner, name)
