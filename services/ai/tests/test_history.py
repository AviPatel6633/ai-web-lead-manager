"""Tests for step 2.5 (I CODE): app/history.py.

They are marked "expected to fail" so CI stays green until you write the code.
Delete the `pytestmark` line when you start, then run:

    pytest tests/test_history.py

Task, rules and hints: practice/phase-2/2.5-token-budget/README.md
"""

import pytest
from fastapi.testclient import TestClient

from app.config import settings
from app.history import estimate_tokens, fit_history, message_tokens
from app.llm import LLMResult, get_llm_client
from app.main import app
from app.schemas import ChatMessage, LLMUsage

pytestmark = pytest.mark.xfail(reason="Step 2.5 is I CODE: delete this line when you start", strict=False)


def turns(*sizes: int | None, contents: list[str] | None = None) -> list[ChatMessage]:
    """Messages taking turns user, assistant, user... with these saved token counts."""
    return [
        ChatMessage(
            role="user" if i % 2 == 0 else "assistant",
            content=contents[i] if contents else f"message {i}",
            tokens=size,
        )
        for i, size in enumerate(sizes)
    ]


def numbers(messages: list[ChatMessage]) -> list[str]:
    return [m.content for m in messages]


# --- estimate_tokens and message_tokens (G4) ---


@pytest.mark.parametrize(
    ("text", "tokens"),
    [("", 0), ("abcd", 1), ("abcde", 2), ("Hello there", 3), ("x" * 400, 100)],
)
def test_estimate_tokens_is_characters_over_4_rounded_up(text, tokens):
    assert estimate_tokens(text) == tokens


def test_message_tokens_uses_the_saved_count():
    message = ChatMessage(role="assistant", content="x" * 100, tokens=7)
    assert message_tokens(message) == 7


def test_message_tokens_estimates_when_there_is_no_saved_count():
    message = ChatMessage(role="user", content="x" * 100)
    assert message_tokens(message) == 25


def test_message_tokens_keeps_a_saved_count_of_zero():
    # 0 is a real count. `message.tokens or ...` would wrongly estimate here.
    message = ChatMessage(role="assistant", content="x" * 100, tokens=0)
    assert message_tokens(message) == 0


# --- fit_history (G1) ---


def test_keeps_everything_when_it_fits():
    messages = turns(100, 100, 100)
    fitted = fit_history("", messages, budget=4000)
    assert fitted.kept == messages
    assert fitted.dropped == []


def test_exactly_on_the_budget_still_fits():
    messages = turns(100, 100, 100)
    fitted = fit_history("", messages, budget=300)
    assert fitted.kept == messages


def test_drops_the_oldest_messages_first():
    messages = turns(100, 100, 100, 100, 100)
    fitted = fit_history("", messages, budget=300)
    assert numbers(fitted.kept) == ["message 2", "message 3", "message 4"]
    assert numbers(fitted.dropped) == ["message 0", "message 1"]


def test_dropped_plus_kept_is_the_original_list():
    messages = turns(50, 80, 120, 30, 200, 10, 90)
    fitted = fit_history("", messages, budget=333)
    assert fitted.dropped + fitted.kept == messages


def test_the_summary_counts_towards_the_budget():
    messages = turns(100, 100, 100, 100, 100)
    summary = "x" * 400  # about 100 tokens, leaving 200 for messages
    fitted = fit_history(summary, messages, budget=300)
    # message 3 and 4 would fit, but the kept part must start with the visitor
    assert numbers(fitted.kept) == ["message 4"]


def test_the_kept_part_starts_with_a_visitor_message():
    messages = turns(100, 100, 100, 100, 100)
    fitted = fit_history("", messages, budget=450)  # 4 fit: messages 1-4
    assert fitted.kept[0].role == "user"
    assert numbers(fitted.kept) == ["message 2", "message 3", "message 4"]


def test_always_keeps_the_newest_message_even_if_too_big():
    messages = turns(10, 10, 5000)
    fitted = fit_history("", messages, budget=4000)
    assert numbers(fitted.kept) == ["message 2"]
    assert numbers(fitted.dropped) == ["message 0", "message 1"]


def test_does_not_skip_a_big_message_to_keep_older_ones():
    # message 1 doesn't fit, so message 0 goes too, even though it's tiny:
    # sending message 0 without message 1 would leave a hole in the chat.
    messages = turns(1, 500, 1, 1, 1)
    fitted = fit_history("", messages, budget=100)
    assert numbers(fitted.kept) == ["message 2", "message 3", "message 4"]
    assert numbers(fitted.dropped) == ["message 0", "message 1"]


def test_estimates_messages_without_a_saved_count():
    messages = turns(None, None, None, contents=["x" * 400, "x" * 400, "x" * 400])  # 100 each
    fitted = fit_history("", messages, budget=250)
    assert len(fitted.kept) == 1  # two would be 200, but the kept part must start with the visitor


def test_does_not_change_the_list_it_was_given():
    messages = turns(100, 100, 100, 100, 100)
    before = list(messages)
    fit_history("", messages, budget=300)
    assert messages == before


# --- the /chat route uses it (wiring in app/main.py) ---


class RecordingLLM:
    def __init__(self) -> None:
        self.calls: list[tuple[str, list[ChatMessage], str]] = []

    async def generate(self, system, messages, task, max_tokens=None) -> LLMResult:
        self.calls.append((system, messages, task))
        usage = LLMUsage(task=task, model="claude-haiku-5-5", input_tokens=1, output_tokens=1,
                         cost_usd=0.0, latency_ms=1)
        return LLMResult(text="Noted.", usage=usage)


def test_the_chat_route_sends_only_the_messages_that_fit(monkeypatch):
    monkeypatch.setattr(settings, "history_token_budget", 300)
    llm = RecordingLLM()
    app.dependency_overrides[get_llm_client] = lambda: llm
    try:
        body = {"messages": [m.model_dump() for m in turns(100, 100, 100, 100, 100)]}
        response = TestClient(app).post("/chat", json=body)
    finally:
        app.dependency_overrides.clear()

    assert response.status_code == 200
    chat_calls = [call for call in llm.calls if call[2] == "chat"]
    assert numbers(chat_calls[0][1]) == ["message 2", "message 3", "message 4"]
