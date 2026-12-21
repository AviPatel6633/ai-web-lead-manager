"""OpenAI / Ollama client (3.7, 3.8), fallback and circuit breaker (3.9)."""

import asyncio
from types import SimpleNamespace

import pytest

from app.config import settings
from app.llm import LLMError, LLMResult, LLMTimeoutError, StreamStart, TextDelta, model_for_task
from app.providers.fallback import CircuitBreaker, FallbackClient
from app.providers.openai_compat import OpenAICompatClient
from app.schemas import ChatMessage, LLMUsage

HI = [ChatMessage(role="user", content="Hi")]


# --- OpenAI-compatible client ---


class FakeCompletions:
    def __init__(self, reply="Hello", chunks=None):
        self.reply = reply
        self.chunks = chunks
        self.last = {}

    async def create(self, **request):
        self.last = request
        if request.get("stream"):
            async def gen():
                for c in self.chunks:
                    yield c
            return gen()
        return SimpleNamespace(
            choices=[SimpleNamespace(message=SimpleNamespace(content=self.reply))],
            usage=SimpleNamespace(prompt_tokens=100, completion_tokens=20),
        )


def compat(provider: str, completions: FakeCompletions) -> OpenAICompatClient:
    fake = SimpleNamespace(chat=SimpleNamespace(completions=completions))
    return OpenAICompatClient(provider, fake, max_tokens=256)


def test_openai_generate_sends_the_system_prompt_first_and_returns_usage(monkeypatch):
    monkeypatch.setattr(settings, "llm_prices_per_mtok", {"gpt-5-mini": {"input": 0.25, "output": 2.0}})
    completions = FakeCompletions()
    result = asyncio.run(compat("openai", completions).generate("be nice", HI, task="chat"))
    assert completions.last["messages"][0] == {"role": "system", "content": "be nice"}
    assert completions.last["model"] == "gpt-5-mini"
    assert completions.last["max_completion_tokens"] == 256
    assert result.text == "Hello"
    assert result.usage.provider == "openai"
    assert result.usage.cost_usd == pytest.approx((100 * 0.25 + 20 * 2.0) / 1_000_000)


def test_ollama_uses_max_tokens_and_its_own_model_and_costs_nothing():
    completions = FakeCompletions()
    result = asyncio.run(compat("ollama", completions).generate("s", HI, task="chat"))
    assert completions.last["model"] == "llama3.2"
    assert completions.last["max_tokens"] == 256
    assert result.usage.provider == "ollama"
    assert result.usage.cost_usd == 0.0


def test_openai_stream_yields_deltas_then_usage():
    chunk = lambda text, usage=None: SimpleNamespace(  # noqa: E731
        choices=[SimpleNamespace(delta=SimpleNamespace(content=text))] if text else [], usage=usage
    )
    completions = FakeCompletions(
        chunks=[chunk("Hel"), chunk("lo"), chunk(None, SimpleNamespace(prompt_tokens=7, completion_tokens=2))]
    )

    async def collect():
        return [e async for e in compat("openai", completions).stream("s", HI, task="chat")]

    events = asyncio.run(collect())
    assert isinstance(events[0], StreamStart) and events[0].provider == "openai"
    assert [e.text for e in events if isinstance(e, TextDelta)] == ["Hel", "lo"]
    assert events[-1].text == "Hello"
    assert (events[-1].usage.input_tokens, events[-1].usage.output_tokens) == (7, 2)
    assert completions.last["stream_options"] == {"include_usage": True}


def test_model_for_task_reads_each_providers_map(monkeypatch):
    monkeypatch.setattr(settings, "openai_models_by_task", {"summary": "gpt-small"})
    assert model_for_task("summary", "openai") == "gpt-small"
    assert model_for_task("chat", "openai") == settings.openai_model


# --- fallback and circuit breaker ---


def usage(provider: str) -> LLMUsage:
    return LLMUsage(task="chat", provider=provider, model="m", input_tokens=1, output_tokens=1,
                    cost_usd=0, latency_ms=1)


class FakeProvider:
    def __init__(self, name, fail=0, error=LLMError("down"), fail_after_tokens=None):
        self.provider = name
        self.fail = fail
        self.error = error
        self.fail_after_tokens = fail_after_tokens
        self.calls = 0

    async def generate(self, system, messages, task, max_tokens=None):
        self.calls += 1
        if self.calls <= self.fail:
            raise self.error
        return LLMResult(text=f"from {self.provider}", usage=usage(self.provider))

    async def stream(self, system, messages, task, max_tokens=None):
        self.calls += 1
        yield StreamStart(self.provider, "m", 1, 0, 0)
        if self.calls <= self.fail and self.fail_after_tokens is None:
            raise self.error
        yield TextDelta(f"from {self.provider}")
        if self.fail_after_tokens is not None:
            raise self.error
        yield LLMResult(text=f"from {self.provider}", usage=usage(self.provider))


class Clock:
    def __init__(self):
        self.now = 1000.0

    def __call__(self):
        return self.now


@pytest.fixture
def breaker_settings(monkeypatch):
    monkeypatch.setattr(settings, "circuit_failure_threshold", 2)
    monkeypatch.setattr(settings, "circuit_cooldown_seconds", 30.0)


def test_fallback_uses_the_second_provider_when_the_first_fails(breaker_settings):
    a, b = FakeProvider("anthropic", fail=1), FakeProvider("openai")
    result = asyncio.run(FallbackClient([a, b]).generate("s", HI, task="chat"))
    assert result.text == "from openai"


def test_timeouts_also_fall_back(breaker_settings):
    a, b = FakeProvider("anthropic", fail=1, error=LLMTimeoutError("slow")), FakeProvider("openai")
    assert asyncio.run(FallbackClient([a, b]).generate("s", HI, task="chat")).text == "from openai"


def test_all_providers_failing_raises_the_last_error(breaker_settings):
    a, b = FakeProvider("anthropic", fail=9), FakeProvider("openai", fail=9, error=LLMTimeoutError("t"))
    with pytest.raises(LLMTimeoutError):
        asyncio.run(FallbackClient([a, b]).generate("s", HI, task="chat"))


def test_an_open_circuit_skips_the_provider_until_the_cooldown_ends(breaker_settings):
    clock = Clock()
    a, b = FakeProvider("anthropic", fail=2), FakeProvider("openai")
    client = FallbackClient([a, b], clock=clock)
    for _ in range(2):
        asyncio.run(client.generate("s", HI, task="chat"))
    assert client.breakers[0].state == "open"
    asyncio.run(client.generate("s", HI, task="chat"))
    assert a.calls == 2  # skipped while open
    clock.now += 31
    assert client.breakers[0].state == "half-open"
    assert asyncio.run(client.generate("s", HI, task="chat")).text == "from anthropic"
    assert client.breakers[0].state == "closed"


def test_a_failed_half_open_trial_opens_the_circuit_again():
    clock = Clock()
    breaker = CircuitBreaker("x", threshold=3, cooldown=10, clock=clock)
    for _ in range(3):
        breaker.failure()
    clock.now += 11
    assert breaker.state == "half-open"
    breaker.failure()
    assert breaker.state == "open"


def collect(client) -> list:
    async def run():
        return [e async for e in client.stream("s", HI, task="chat")]
    return asyncio.run(run())


def test_stream_falls_back_before_the_first_token(breaker_settings):
    a, b = FakeProvider("anthropic", fail=1), FakeProvider("openai")
    events = collect(FallbackClient([a, b]))
    starts = [e for e in events if isinstance(e, StreamStart)]
    assert [s.provider for s in starts] == ["openai"]  # the failed start is never sent
    assert events[-1].text == "from openai"


def test_stream_does_not_fall_back_after_a_token_was_sent(breaker_settings):
    a, b = FakeProvider("anthropic", fail_after_tokens=1), FakeProvider("openai")
    with pytest.raises(LLMError):
        collect(FallbackClient([a, b]))
    assert b.calls == 0


# --- structured output (4.2) ---

TOOL = {"name": "save_lead", "description": "d", "input_schema": {"type": "object"}}


def test_claude_structured_forces_the_tool_and_returns_its_input():
    from app.llm import ClaudeClient

    class Msgs:
        async def create(self, **request):
            self.request = request
            return SimpleNamespace(
                stop_reason="tool_use",
                content=[SimpleNamespace(type="tool_use", name="save_lead", input={"name": "Asha"})],
                usage=SimpleNamespace(input_tokens=50, output_tokens=10),
            )

    msgs = Msgs()
    client = ClaudeClient(api_key="k", max_tokens=100, timeout=1, max_attempts=1)
    client._client = SimpleNamespace(beta=SimpleNamespace(messages=msgs))
    result = asyncio.run(client.generate_structured("s", HI, tool=TOOL, task="extraction"))
    assert result.data == {"name": "Asha"}
    assert msgs.request["tool_choice"] == {"type": "tool", "name": "save_lead"}
    assert result.usage.task == "extraction"


def test_openai_structured_parses_the_function_arguments():
    class Completions:
        async def create(self, **request):
            self.request = request
            call = SimpleNamespace(function=SimpleNamespace(arguments='{"name": "Asha"}'))
            return SimpleNamespace(
                choices=[SimpleNamespace(message=SimpleNamespace(tool_calls=[call]))],
                usage=SimpleNamespace(prompt_tokens=5, completion_tokens=3),
            )

    comp = Completions()
    result = asyncio.run(compat("openai", comp).generate_structured("s", HI, tool=TOOL, task="extraction"))
    assert result.data == {"name": "Asha"}
    assert comp.request["tool_choice"]["function"]["name"] == "save_lead"


def test_openai_bad_json_is_an_llm_error():
    class Completions:
        async def create(self, **request):
            call = SimpleNamespace(function=SimpleNamespace(arguments="{not json"))
            return SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(tool_calls=[call]))], usage=None)

    with pytest.raises(LLMError, match="invalid JSON"):
        asyncio.run(compat("openai", Completions()).generate_structured("s", HI, tool=TOOL, task="extraction"))
