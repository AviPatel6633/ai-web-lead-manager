"""10.1 Prompt caching: what is marked for caching, and how it is priced."""

from types import SimpleNamespace

from app.config import settings
from app.llm import (
    CACHE_BREAK,
    ClaudeClient,
    claude_cache_tokens,
    claude_system,
    estimate_cost,
    mark_for_cache,
    plain_system,
)
from app.main import with_knowledge
from app.providers.openai_compat import openai_input, to_openai_messages
from app.schemas import ChatMessage

SYSTEM = "Rules and business" + CACHE_BREAK + "Summary so far"
CHAT = [
    ChatMessage(role="user", content="Hi"),
    ChatMessage(role="assistant", content="Hello! What do you need?"),
    ChatMessage(role="user", content="A website"),
]


def client():
    return ClaudeClient(api_key="test", max_tokens=100, timeout=5, max_attempts=1)


def test_the_stable_part_of_the_system_prompt_is_cached():
    blocks = claude_system(SYSTEM, cache=True)
    assert blocks[0] == {"type": "text", "text": "Rules and business", "cache_control": {"type": "ephemeral"}}
    assert blocks[1] == {"type": "text", "text": "Summary so far"}
    assert claude_system("No break here", cache=True)[0]["text"] == "No break here"
    assert claude_system(SYSTEM, cache=False) == "Rules and business\n\nSummary so far"


def test_other_providers_never_see_the_marker():
    assert "cache-break" not in plain_system(SYSTEM)
    assert to_openai_messages(SYSTEM, CHAT)[0]["content"] == "Rules and business\n\nSummary so far"


def test_a_chat_call_caches_the_history_up_to_the_last_reply():
    request = client()._request(SYSTEM, CHAT, "claude-haiku-5-5", None, task="chat")
    assert request["system"][0]["cache_control"] == {"type": "ephemeral"}
    reply = request["messages"][1]
    assert reply["content"] == [{"type": "text", "text": "Hello! What do you need?", "cache_control": {"type": "ephemeral"}}]
    # The newest turn carries this turn's excerpts, so it is never a breakpoint.
    assert request["messages"][2]["content"] == "A website"


def test_one_off_tasks_are_not_cached(monkeypatch):
    # An extraction call is never repeated: a cache write would cost 25% more for nothing.
    request = client()._request(SYSTEM, CHAT, "claude-haiku-5-5", None, task="extraction")
    assert isinstance(request["system"], str)
    assert request["messages"][1]["content"] == "Hello! What do you need?"
    monkeypatch.setattr(settings, "prompt_cache", False)
    assert isinstance(client()._request(SYSTEM, CHAT, "claude-haiku-5-5", None, task="chat")["system"], str)


def test_mark_for_cache_copies_blocks_and_skips_empty_text():
    messages = [{"role": "user", "content": [{"type": "text", "text": "a"}, {"type": "text", "text": "b"}]}]
    original = messages[0]["content"][1]
    mark_for_cache(messages, -1)
    assert messages[0]["content"][1]["cache_control"] == {"type": "ephemeral"}
    assert "cache_control" not in original
    empty = [{"role": "assistant", "content": ""}]
    mark_for_cache(empty, 0)
    assert empty == [{"role": "assistant", "content": ""}]
    mark_for_cache(empty, 5)  # out of range: nothing happens


def test_cache_reads_cost_a_tenth_and_writes_a_quarter_more():
    # claude-haiku-5-5 input is $0.10 per 1M tokens.
    plain = estimate_cost("claude-haiku-5-5", 10_000, 0)
    assert round(estimate_cost("claude-haiku-5-5", 0, 0, cache_write_tokens=10_000), 9) == round(plain * 1.25, 9)
    assert round(estimate_cost("claude-haiku-5-5", 0, 0, cache_read_tokens=10_000), 9) == round(plain * 0.1, 9)


def test_cache_token_counts_from_each_provider():
    claude = SimpleNamespace(cache_creation_input_tokens=1200, cache_read_input_tokens=None)
    assert claude_cache_tokens(claude) == {"cache_write_tokens": 1200, "cache_read_tokens": 0}
    openai = SimpleNamespace(prompt_tokens=3000, prompt_tokens_details=SimpleNamespace(cached_tokens=2048))
    assert openai_input(openai) == {"input_tokens": 952, "cache_read_tokens": 2048}
    assert openai_input(SimpleNamespace(prompt_tokens=10, prompt_tokens_details=None))["cache_read_tokens"] == 0


def test_excerpts_ride_on_the_newest_visitor_message():
    messages, leftover = with_knowledge(CHAT, "\n\nExcerpts:\n[1] Prices")
    assert leftover == "" and messages[:2] == CHAT[:2]
    assert messages[2].content == "Excerpts:\n[1] Prices\n\nThe visitor's message:\nA website"
    assert with_knowledge(CHAT, "") == (CHAT, "")
    # No visitor message to carry them: they go back to the system prompt.
    assert with_knowledge(CHAT[:2], "Excerpts")[1] == "Excerpts"
