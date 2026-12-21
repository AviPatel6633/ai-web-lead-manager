"""A fake LLM provider: the whole product runs with no API key (Phase 10).

LLM_PROVIDERS=fake makes services/ai answer every task with canned, plausible
output and a small, steady delay, so you can click through the dashboard,
try the widget, run the load test (10.4) and the background jobs on a PC
without spending anything. It is not for evals: its answers mean nothing.

- chat: a short reply that asks the next lead question; cites [1] when
  excerpts were given; streams word by word
- structured tasks (extraction, moderation, search decision...): fills the
  forced tool from the visitor's own words with simple patterns
- the assistant (agent): one search, then an answer
"""

import asyncio
import re
import time
from collections.abc import AsyncIterator

from app.llm import LLMResult, StreamStart, StructuredResult, TextDelta, make_usage, stream_start
from app.schemas import ChatMessage

MODEL = "fake-model"
DELAY_S = 0.15
WORD_DELAY_S = 0.02

EMAIL = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+")
PHONE = re.compile(r"\+?\d[\d\s-]{8,}\d")
BUDGET = re.compile(r"(?:rs\.?|₹|inr|\$)\s?[\d,.]+(?:\s?(?:lakh|k|crore))?|\d[\d,.]*\s?(?:lakh|lakhs|crore|k|rupees)\b", re.I)
NAME = re.compile(r"\b(?:i am|i'm|this is|my name is)\s+([A-Z][a-z]+)", re.I)


def tokens(text: str) -> int:
    return max(1, len(text) // 4)


def own_words(text: str) -> str:
    # 10.1: document excerpts ride on the newest visitor message; skip them.
    return text.split("The visitor's message:\n", 1)[-1]


def visitor_text(messages: list) -> str:
    texts = [own_words(getattr(m, "content", "") or getattr(m, "text", "")) for m in messages if getattr(m, "role", "") == "user"]
    # Extraction sends the chat as one transcript ("Visitor: ..." lines): keep the visitor's lines.
    lines = [line[len("Visitor: "):] for t in texts for line in t.splitlines() if line.startswith("Visitor: ")]
    return "\n".join(lines) if lines else "\n".join(texts)


def chat_reply(system: str, messages: list[ChatMessage]) -> str:
    said = visitor_text(messages)
    cites = " [1]" if "[1]" in system or "[1]" in said else ""
    if not EMAIL.search(said) and not PHONE.search(said) and len(messages) >= 3:
        return f"Thanks, that helps{cites}. What's the best email or phone number for our team to reach you?"
    if not BUDGET.search(said):
        return f"Happy to help with that{cites}. Do you have a budget range in mind?"
    if "when" not in said.lower() and not re.search(r"\b(by|before|next|this)\b", said, re.I):
        return f"Great{cites}. When would you like this done?"
    return f"Thank you! I've noted everything{cites}, and the team will be in touch soon."


def fill_tool(tool: dict, messages: list[ChatMessage], task: str) -> dict:
    said = visitor_text(messages)
    props = tool.get("input_schema", {}).get("properties", {})
    out: dict = {}
    email, phone, budget, name = EMAIL.search(said), PHONE.search(said), BUDGET.search(said), NAME.search(said)
    first = said.splitlines()[0] if said else ""
    found = {
        "name": name.group(1) if name else None,
        "email": email.group(0) if email else None,
        "phone": phone.group(0) if phone else None,
        "budget": budget.group(0) if budget else None,
        "need": first[:120] or None,
        "company": None,
        "timeline": None,
        "flagged": False,
        "category": None,
        "search": True,
        "query": first[:80],
        "intent": "high" if (email or phone) and budget else "medium" if budget or email else "low",
        "confidence": 0.7,
        "summary": " ".join(
            x for x in [
                f"{name.group(1)} wants:" if name else "A visitor wants:", first[:100],
                f"Budget {budget.group(0)}." if budget else "", "(Written by the fake model.)",
            ] if x
        ),
        "reasoning": "Filled by the fake provider from the visitor's words.",
        "score": 4,
        "reason": "Fake grade: connect a real key for real evals.",
        "brief": f"Visitor asked: {first[:100]}",
    }
    for key, spec in props.items():
        if "enum" in spec:
            # Keep to the tool's choices (intent: high/medium/low or buy/pricing/...).
            out[key] = found.get(key) if found.get(key) in spec["enum"] else spec["enum"][0]
        elif key in found:
            out[key] = found[key]
        elif spec.get("type") == "array":
            out[key] = []
        elif spec.get("type") == "object":
            out[key] = {}
        elif spec.get("type") == "boolean":
            out[key] = False
        elif spec.get("type") in ("number", "integer"):
            out[key] = 0
        else:
            out[key] = None
    # Quotes must be the visitor's own words (4.3): give each filled field its match.
    if "quotes" in props:
        out["quotes"] = {k: str(found[k]) if found.get(k) else None for k in ("name", "company", "email", "phone", "need", "budget", "timeline")}
    return out


class FakeClient:
    provider = "fake"

    async def generate(self, system: str, messages: list[ChatMessage], task: str, max_tokens: int | None = None) -> LLMResult:
        start = time.perf_counter()
        await asyncio.sleep(DELAY_S)
        text = chat_reply(system, messages) if task == "chat" else f"Summary: {visitor_text(messages)[:300]}"
        usage = make_usage(
            provider="fake", task=task, model=MODEL, input_tokens=tokens(system) + sum(tokens(m.content) for m in messages),
            output_tokens=tokens(text), started=start,
        )
        return LLMResult(text=text, usage=usage)

    async def generate_structured(self, system, messages, tool, task, max_tokens=None) -> StructuredResult:
        start = time.perf_counter()
        await asyncio.sleep(DELAY_S)
        data = fill_tool(tool, messages, task)
        usage = make_usage(provider="fake", task=task, model=MODEL, input_tokens=tokens(system), output_tokens=50, started=start)
        return StructuredResult(data=data, usage=usage)

    async def stream(self, system: str, messages: list[ChatMessage], task: str, max_tokens: int | None = None) -> AsyncIterator[StreamStart | TextDelta | LLMResult]:
        start = time.perf_counter()
        await asyncio.sleep(DELAY_S)
        text = chat_reply(system, messages)
        yield stream_start("fake", MODEL, tokens(system))
        first = None
        for word in re.findall(r"\S+\s*", text):
            first = first or time.perf_counter()
            yield TextDelta(word)
            await asyncio.sleep(WORD_DELAY_S)
        usage = make_usage(provider="fake", task=task, model=MODEL, input_tokens=tokens(system), output_tokens=tokens(text), started=start, first_token=first)
        yield LLMResult(text=text, usage=usage)

    async def generate_with_tools(self, system, messages, tools, task, max_tokens=None):
        from app.agent.messages import ToolCall, ToolTurn

        start = time.perf_counter()
        await asyncio.sleep(DELAY_S)
        searched = any(m.role == "tool" for m in messages)
        calls = [] if searched else [ToolCall("fake-1", "search_leads", {"limit": 5})]
        text = "Here is what I found. (This is the fake model: connect a real key for real work.)" if searched else ""
        usage = make_usage(provider="fake", task=task, model=MODEL, input_tokens=tokens(system), output_tokens=30, started=start)
        return ToolTurn(text=text, tool_calls=calls, usage=usage, stop_reason="end_turn" if searched else "tool_use")
