"""LLM_PROVIDERS=fake: the product runs end to end with no key."""

import asyncio

from fastapi.testclient import TestClient

from app.config import settings
from app.llm import build_client, get_llm_client
from app.main import app


def test_the_fake_provider_chats_streams_and_extracts(monkeypatch):
    fake = build_client("fake")
    app.dependency_overrides[get_llm_client] = lambda: fake
    try:
        client = TestClient(app)
        chat = client.post("/chat", json={"messages": [{"role": "user", "content": "I'm Asha, I need an online shop"}]}).json()
        assert "budget" in chat["reply"] and chat["usage"][-1]["provider"] == "fake"
        stream = client.post("/chat/stream", json={"messages": [{"role": "user", "content": "Hi"}]}).text
        assert stream.count("event: delta") > 3 and "event: done" in stream
        lead = client.post("/leads/extract", json={"summary": "", "messages": [
            {"role": "user", "content": "I'm Asha from Candle Co, I need an online shop. Budget 2 lakh. asha@candle.example"},
        ]}).json()["lead"]
        assert lead["email"] == "asha@candle.example" and lead["name"] == "Asha"
        assert lead["score"] > 0
    finally:
        app.dependency_overrides.clear()


def test_the_fake_agent_searches_then_answers():
    from app.agent.loop import run_agent
    from app.agent.tools import MemoryBackend

    result = asyncio.run(run_agent(build_client("fake"), MemoryBackend([], {}), "List leads"))
    assert result.steps[0]["tool_calls"][0]["name"] == "search_leads"
    assert "fake model" in result.answer


def test_fake_is_a_named_provider(monkeypatch):
    monkeypatch.setattr(settings, "llm_providers", "fake")
    get_llm_client.cache_clear()
    try:
        assert get_llm_client().inner.provider == "fake"
    finally:
        get_llm_client.cache_clear()
