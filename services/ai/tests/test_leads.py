"""Lead extraction, validation and scoring, and the /extract route."""

import asyncio

from fastapi.testclient import TestClient

from app.leads import extract_lead, score_lead, validate_lead
from app.llm import LLMResult, get_llm_client
from app.main import app
from app.schemas import ChatMessage, ClientProfile, Lead, LLMUsage

VISITOR = "Hi, I'm Sam from Acme. We need a new website, budget about $5k, by March. sam@acme.com or +1 415 555 0100"


def usage(task: str) -> LLMUsage:
    return LLMUsage(task=task, model="claude-haiku-5-5", input_tokens=300, output_tokens=80,
                    cost_usd=0.00007, latency_ms=600)


class ToolLLM:
    def __init__(self, answers: list[dict]) -> None:
        self.answers = answers
        self.calls: list[dict] = []

    async def generate(self, system, messages, task, max_tokens=None) -> LLMResult:
        return LLMResult(text="ok", usage=usage(task))

    async def generate_tool_call(self, system, messages, tool, task, max_tokens=None):
        self.calls.append({"system": system, "messages": messages, "tool": tool, "task": task})
        return self.answers.pop(0), usage(task)


GOOD = {
    "name": "Sam", "email": "sam@acme.com", "phone": "+1 415 555 0100", "company": "Acme",
    "need": "A new website", "budget": "about $5k", "timeline": "by March", "location": None,
    "intent": "hot", "summary": "Sam from Acme wants a new website by March, about $5k.",
}


def test_validate_keeps_details_the_visitor_typed():
    lead = validate_lead(GOOD, VISITOR)
    assert lead.email == "sam@acme.com"
    assert lead.phone == "+1 415 555 0100"
    assert lead.score == 100


def test_validate_drops_an_email_the_visitor_never_typed():
    lead = validate_lead({**GOOD, "email": "sam@invented.com"}, VISITOR)
    assert lead.email is None


def test_validate_drops_a_phone_the_visitor_never_typed():
    lead = validate_lead({**GOOD, "phone": "+44 20 7946 0000"}, VISITOR)
    assert lead.phone is None


def test_validate_turns_placeholder_words_into_null_and_bad_intent_into_cold():
    lead = validate_lead({"name": "unknown", "need": " ", "intent": "very hot", "summary": "x"}, "hello")
    assert lead.name is None and lead.need is None
    assert lead.intent == "cold"


def test_score_is_the_same_for_the_same_lead_and_counts_each_fact():
    lead = Lead(need="website", intent="warm")
    assert score_lead(lead) == score_lead(lead) == 28
    assert score_lead(Lead()) == 0


def test_extract_lead_makes_one_extraction_call_with_the_transcript():
    llm = ToolLLM([GOOD])
    messages = [ChatMessage(role="user", content=VISITOR), ChatMessage(role="assistant", content="Thanks!")]
    lead, calls = asyncio.run(extract_lead(llm, ClientProfile(business_name="Demo Co"), "", messages))
    assert lead.name == "Sam"
    assert [c.task for c in calls] == ["extraction"]
    sent = llm.calls[0]["messages"][0].content
    assert "Visitor: " + VISITOR in sent and "Demo Co" in sent
    assert llm.calls[0]["tool"]["name"] == "save_lead"


def test_extract_route_returns_the_lead_and_usage():
    llm = ToolLLM([GOOD])
    app.dependency_overrides[get_llm_client] = lambda: llm
    try:
        body = {"messages": [{"role": "user", "content": VISITOR}]}
        response = TestClient(app).post("/extract", json=body)
    finally:
        app.dependency_overrides.clear()
    assert response.status_code == 200
    data = response.json()
    assert data["lead"]["company"] == "Acme"
    assert data["lead"]["score"] == 100
    assert data["usage"][0]["task"] == "extraction"
