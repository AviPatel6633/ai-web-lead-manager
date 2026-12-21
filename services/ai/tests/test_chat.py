import pytest
from anthropic.types.beta import BetaMessage
from fastapi.testclient import TestClient

from app.config import settings
from app.llm import (
    LLMError,
    LLMNotConfiguredError,
    LLMResult,
    LLMTimeoutError,
    get_llm_client,
    model_for_task,
    reply_text,
)
from app.main import app
from app.prompts import SYSTEM_PROMPT
from app.schemas import ChatMessage, LLMUsage

client = TestClient(app)


def fake_usage(task: str, input_tokens: int = 100, output_tokens: int = 20) -> LLMUsage:
    return LLMUsage(
        task=task,
        model="claude-haiku-5-5",
        input_tokens=input_tokens,
        output_tokens=output_tokens,
        cost_usd=0.00002,
        latency_ms=900,
    )


class FakeLLM:
    """Stands in for Claude so tests are fast, free and need no API key."""

    def __init__(self, reply: str = "Hi! What can I help you with?", error: Exception | None = None):
        self.reply = reply
        self.error = error
        self.calls: list[tuple[str, list[ChatMessage], str]] = []

    async def generate(
        self, system: str, messages: list[ChatMessage], task: str, max_tokens: int | None = None
    ) -> LLMResult:
        self.calls.append((system, messages, task))
        if self.error:
            raise self.error
        return LLMResult(text=self.reply, usage=fake_usage(task))


@pytest.fixture
def use_llm():
    """Swap the real LLM client for a fake one during a test."""

    def install(llm):
        app.dependency_overrides[get_llm_client] = lambda: llm
        return llm

    yield install
    app.dependency_overrides.clear()


def say(content: str) -> dict:
    return {"messages": [{"role": "user", "content": content}]}


def claude_response(
    content: list[dict], stop_reason: str = "end_turn", output_tokens: int = 1
) -> BetaMessage:
    return BetaMessage.model_validate({
        "id": "msg_test",
        "type": "message",
        "role": "assistant",
        "model": "claude-opus-5-5",
        "content": content,
        "stop_reason": stop_reason,
        "usage": {"input_tokens": 1, "output_tokens": output_tokens},
    })


def test_chat_returns_llm_reply_and_its_usage(use_llm):
    llm = use_llm(FakeLLM(reply="Hello there"))

    response = client.post("/chat", json=say("Hi"))

    assert response.status_code == 200
    assert response.json() == {
        "reply": "Hello there",
        "usage": [{**fake_usage("chat").model_dump(), "prompt_version": "chat@v2"}],
        "summary": None,  # a short chat writes no summary (2.6)
        "citations": [],
        "safety": [],
    }
    system, messages, task = llm.calls[0]
    assert system == SYSTEM_PROMPT
    assert messages == [ChatMessage(role="user", content="Hi")]
    assert task == "chat"


def test_chat_accepts_token_counts_and_an_empty_summary(use_llm):
    llm = use_llm(FakeLLM())

    response = client.post(
        "/chat",
        json={"summary": "", "messages": [{"role": "user", "content": "Hi", "tokens": 1}]},
    )

    assert response.status_code == 200
    assert llm.calls[0][1] == [ChatMessage(role="user", content="Hi", tokens=1)]


def test_chat_accepts_long_saved_replies(use_llm):
    # A saved reply can be longer than the 4,000 characters a visitor may type.
    use_llm(FakeLLM())
    long_reply = "x" * 6000

    response = client.post(
        "/chat",
        json={"messages": [
            {"role": "user", "content": "Tell me everything"},
            {"role": "assistant", "content": long_reply},
            {"role": "user", "content": "Thanks"},
        ]},
    )

    assert response.status_code == 200


def test_chat_rejects_empty_messages(use_llm):
    use_llm(FakeLLM())

    response = client.post("/chat", json={"messages": []})

    assert response.status_code == 422


@pytest.mark.parametrize("roles", [["assistant", "user"], ["user", "assistant"]])
def test_chat_rejects_conversation_not_starting_and_ending_with_user(use_llm, roles):
    use_llm(FakeLLM())

    response = client.post(
        "/chat",
        json={"messages": [{"role": role, "content": "text"} for role in roles]},
    )

    assert response.status_code == 422


def test_chat_returns_502_when_llm_fails(use_llm):
    use_llm(FakeLLM(error=LLMError("boom")))

    response = client.post("/chat", json=say("Hi"))

    assert response.status_code == 502
    assert response.json() == {"detail": "LLM request failed"}


def test_chat_returns_504_when_llm_times_out(use_llm):
    use_llm(FakeLLM(error=LLMTimeoutError("slow")))

    response = client.post("/chat", json=say("Hi"))

    assert response.status_code == 504
    assert response.json() == {"detail": "LLM request timed out"}


def test_chat_returns_503_when_llm_not_configured(use_llm):
    use_llm(FakeLLM(error=LLMNotConfiguredError("bad key")))

    response = client.post("/chat", json=say("Hi"))

    assert response.status_code == 503
    assert response.json() == {"detail": "LLM is not configured"}


def test_reply_text_joins_text_blocks_and_skips_others():
    response = claude_response([
        {"type": "thinking", "thinking": "", "signature": "sig"},
        {"type": "text", "text": "Hello "},
        {"type": "text", "text": "there"},
    ])

    assert reply_text(response) == "Hello there"


def test_reply_text_raises_on_refusal():
    with pytest.raises(LLMError):
        reply_text(claude_response([], stop_reason="refusal"))


def test_reply_text_raises_on_empty_reply():
    with pytest.raises(LLMError):
        reply_text(claude_response([{"type": "text", "text": "  "}]))


def test_reply_text_returns_partial_reply_and_warns_when_cut_off(caplog):
    response = claude_response(
        [{"type": "text", "text": "Our Starter plan costs"}],
        stop_reason="max_tokens",
        output_tokens=20,
    )

    assert reply_text(response) == "Our Starter plan costs"
    assert "cut off at max_tokens (20 output tokens)" in caplog.text
    assert caplog.records[0].levelname == "WARNING"


def test_reply_text_does_not_warn_on_normal_reply(caplog):
    reply_text(claude_response([{"type": "text", "text": "Hi"}]))

    assert caplog.records == []


@pytest.fixture
def fake_models(monkeypatch):
    """Point the task map and the default model at fake names for one test."""
    monkeypatch.setattr(settings, "llm_models_by_task", {"chat": "model-a"})
    monkeypatch.setattr(settings, "llm_model", "model-default")


def test_model_for_task_uses_the_task_map(fake_models, caplog):
    assert model_for_task("chat") == "model-a"
    assert caplog.records == []


def test_model_for_task_falls_back_to_default_and_warns(fake_models, caplog):
    assert model_for_task("extract") == "model-default"
    assert "'extract'" in caplog.text
    assert "model-default" in caplog.text
    assert caplog.records[0].levelname == "WARNING"
