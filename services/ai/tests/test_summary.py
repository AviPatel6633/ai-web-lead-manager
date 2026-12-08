"""Tests for step 2.6 (I CODE): app/summary.py and SUMMARY_PROMPT in app/prompts.py.

They are marked "expected to fail" so CI stays green until you write the code.
Do 2.5 first. Delete the `pytestmark` line when you start, then run:

    pytest tests/test_summary.py

Task, rules and hints: practice/phase-2/2.6-rolling-summary/README.md
"""

import asyncio

import pytest
from fastapi.testclient import TestClient

from app.config import settings
from app.llm import LLMError, LLMResult, get_llm_client
from app.main import app
from app.prompts import SUMMARY_PROMPT, SYSTEM_PROMPT
from app.schemas import ChatMessage, LLMUsage
from app.summary import summarize, system_prompt_with_summary

pytestmark = pytest.mark.xfail(reason="Step 2.6 is I CODE: delete this line when you start", strict=False)

NEW_SUMMARY = "Visitor: Asha. Needs a shop website, budget about 2 lakh, wants it by March."


class FakeLLM:
    """Answers the summary call with NEW_SUMMARY and the chat call with a reply."""

    def __init__(self, fail_task: str | None = None) -> None:
        self.fail_task = fail_task
        self.calls: list[dict] = []

    async def generate(self, system, messages, task, max_tokens=None) -> LLMResult:
        self.calls.append({"system": system, "messages": messages, "task": task, "max_tokens": max_tokens})
        if task == self.fail_task:
            raise LLMError("Claude returned HTTP 529")
        usage = LLMUsage(task=task, model="claude-haiku-5-5", input_tokens=500, output_tokens=60,
                         cost_usd=0.00008, latency_ms=700)
        return LLMResult(text=NEW_SUMMARY if task == "summary" else "Great, noted.", usage=usage)


def turns(*sizes: int) -> list[ChatMessage]:
    return [
        ChatMessage(role="user" if i % 2 == 0 else "assistant", content=f"message {i}", tokens=size)
        for i, size in enumerate(sizes)
    ]


def everything_sent(call: dict) -> str:
    return call["system"] + "\n" + "\n".join(m.content for m in call["messages"])


# --- summarize ---


def test_summarize_makes_one_summary_call_and_returns_it():
    llm = FakeLLM()
    result = asyncio.run(summarize(llm, "", turns(100, 100)))
    assert [call["task"] for call in llm.calls] == ["summary"]
    assert result is not None
    assert result.text == NEW_SUMMARY
    assert result.usage.task == "summary"


def test_summarize_sends_the_old_summary_and_every_dropped_message():
    llm = FakeLLM()
    old = "Visitor is called Asha."
    dropped = [
        ChatMessage(role="user", content="I need an online shop"),
        ChatMessage(role="assistant", content="What's your budget?"),
        ChatMessage(role="user", content="About 2 lakh"),
    ]
    asyncio.run(summarize(llm, old, dropped))
    sent = everything_sent(llm.calls[0])
    for text in [old, "I need an online shop", "What's your budget?", "About 2 lakh"]:
        assert text in sent


def test_the_summary_call_caps_its_length():
    # G2: at most ~300 tokens. A cap a little above that stops a runaway summary
    # without cutting a normal one off mid-sentence.
    llm = FakeLLM()
    asyncio.run(summarize(llm, "", turns(100, 100)))
    max_tokens = llm.calls[0]["max_tokens"]
    assert max_tokens is not None and 300 <= max_tokens <= 500


@pytest.mark.parametrize("fact", ["need", "budget", "timeline", "name", "contact"])
def test_the_summary_prompt_asks_to_keep_the_lead_facts(fact):
    assert fact in SUMMARY_PROMPT.lower()


# --- system_prompt_with_summary ---


def test_no_summary_means_the_plain_system_prompt():
    assert system_prompt_with_summary("") == SYSTEM_PROMPT


def test_a_summary_is_added_to_the_system_prompt():
    prompt = system_prompt_with_summary(NEW_SUMMARY)
    assert prompt.startswith(SYSTEM_PROMPT)
    assert NEW_SUMMARY in prompt


# --- the /chat route (wiring in app/main.py) ---


@pytest.fixture
def post_chat(monkeypatch):
    monkeypatch.setattr(settings, "history_token_budget", 300)

    def post(llm: FakeLLM, messages: list[ChatMessage], summary: str = ""):
        app.dependency_overrides[get_llm_client] = lambda: llm
        try:
            body = {"summary": summary, "messages": [m.model_dump() for m in messages]}
            return TestClient(app).post("/chat", json=body)
        finally:
            app.dependency_overrides.clear()

    return post


def test_a_long_chat_returns_a_new_summary_and_both_calls(post_chat):
    llm = FakeLLM()
    response = post_chat(llm, turns(100, 100, 100, 100, 100))  # messages 0 and 1 don't fit
    body = response.json()
    assert response.status_code == 200
    assert body["summary"] == {"text": NEW_SUMMARY, "covers": 2}
    assert [u["task"] for u in body["usage"]] == ["summary", "chat"]
    chat_call = llm.calls[-1]
    assert NEW_SUMMARY in chat_call["system"]


def test_a_short_chat_makes_no_summary_call(post_chat):
    llm = FakeLLM()
    response = post_chat(llm, turns(10, 10, 10))
    assert response.json()["summary"] is None
    assert [call["task"] for call in llm.calls] == ["chat"]


def test_the_saved_summary_reaches_the_chat_call(post_chat):
    llm = FakeLLM()
    post_chat(llm, turns(10, 10, 10), summary="Visitor is called Asha.")
    assert "Visitor is called Asha." in llm.calls[-1]["system"]


def test_a_failed_summary_call_still_gets_a_reply(post_chat):
    llm = FakeLLM(fail_task="summary")
    response = post_chat(llm, turns(100, 100, 100, 100, 100))
    assert response.status_code == 200
    assert response.json()["reply"] == "Great, noted."
    assert response.json()["summary"] is None
