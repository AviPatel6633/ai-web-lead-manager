"""Lead extraction, validation, scoring and brief (Phase 4, steps 4.2-4.6)."""

import asyncio

import pytest
from fastapi.testclient import TestClient

from app.leads import build_lead, score_lead, validate_lead
from app.llm import LLMError, StructuredResult, get_llm_client
from app.main import app
from app.schemas import ChatMessage, Lead, LLMUsage

CHAT = [
    ChatMessage(role="user", content="Hi, I'm Asha from Candle Co. I need an online shop."),
    ChatMessage(role="assistant", content="Lovely! What's your budget and timeline?"),
    ChatMessage(role="user", content="About 2 lakh, before Diwali. Email asha@candle.co or call 98765 43210."),
]
SAID = "\n".join(m.content for m in CHAT if m.role == "user")

GOOD = {
    "name": "Asha", "company": "Candle Co", "email": "asha@candle.co", "phone": "98765 43210",
    "need": "An online shop", "budget": "about 2 lakh", "timeline": "before Diwali",
    "intent": "high", "confidence": 0.9,
    "quotes": {
        "name": "I'm Asha", "company": "from Candle Co", "email": "asha@candle.co",
        "phone": "98765 43210", "need": "I need an online shop", "budget": "About 2 lakh",
        "timeline": "before Diwali",
    },
}


def usage(task: str) -> LLMUsage:
    return LLMUsage(task=task, model="m", input_tokens=10, output_tokens=5, cost_usd=0.0, latency_ms=1)


class FakeLLM:
    def __init__(self, answers: list, brief_fails: bool = False):
        self.answers = list(answers)
        self.brief_fails = brief_fails
        self.tasks: list[str] = []

    async def generate_structured(self, system, messages, tool, task, max_tokens=None):
        self.tasks.append(task)
        if task == "lead_summary":
            if self.brief_fails:
                raise LLMError("down")
            return StructuredResult({"summary": "Asha wants a shop.", "reasoning": "Ready to buy."}, usage(task))
        answer = self.answers.pop(0)
        if isinstance(answer, Exception):
            raise answer
        return StructuredResult(answer, usage(task))


def test_a_lead_with_every_quote_found_keeps_every_field():
    lead, dropped = validate_lead(GOOD, SAID)
    assert dropped == []
    assert lead.email == "asha@candle.co" and lead.budget == "about 2 lakh"
    assert lead.source_quotes["timeline"] == "before Diwali"


def test_a_field_whose_quote_is_not_in_the_chat_is_dropped():
    raw = {**GOOD, "budget": "5 lakh", "quotes": {**GOOD["quotes"], "budget": "budget is 5 lakh"}}
    lead, dropped = validate_lead(raw, SAID)
    assert lead.budget is None and dropped == ["budget"]


def test_a_field_without_a_quote_is_dropped():
    raw = {**GOOD, "quotes": {k: v for k, v in GOOD["quotes"].items() if k != "name"}}
    lead, dropped = validate_lead(raw, SAID)
    assert lead.name is None and "name" in dropped


def test_an_invented_email_or_phone_is_dropped_even_with_a_quote():
    raw = {**GOOD, "email": "asha@gmail.com", "phone": "11111 22222",
           "quotes": {**GOOD["quotes"], "email": "Email asha@candle.co", "phone": "call 98765 43210"}}
    lead, dropped = validate_lead(raw, SAID)
    assert lead.email is None and lead.phone is None
    assert set(dropped) == {"email", "phone"}


def test_null_like_words_count_as_missing():
    lead, _ = validate_lead({**GOOD, "company": "N/A"}, SAID)
    assert lead.company is None


def test_quote_matching_ignores_case_and_spacing():
    raw = {**GOOD, "quotes": {**GOOD["quotes"], "need": "i  need AN online\nshop"}}
    lead, _ = validate_lead(raw, SAID)
    assert lead.need == "An online shop"


def test_a_bad_intent_is_a_structure_error():
    with pytest.raises(ValueError):
        validate_lead({**GOOD, "intent": "very hot"}, SAID)


@pytest.mark.parametrize(
    ("lead", "score"),
    [
        (Lead(), 0),
        (Lead(email="a@b.co", name="A", need="x", budget="y", timeline="z", intent="high"), 100),
        (Lead(phone="98765", need="x", intent="medium"), 58),
        (Lead(need="x", intent="low"), 23),
    ],
)
def test_the_score_follows_the_rules(lead, score):
    assert score_lead(lead)[0] == score


def test_the_same_lead_always_gets_the_same_score_and_reasons():
    lead = Lead(email="a@b.co", need="x", intent="medium")
    assert score_lead(lead) == score_lead(lead) == (58, [
        "+30 Left an email or phone number", "+20 Described what they need", "+8 Intent: medium",
    ])


def test_build_lead_extracts_scores_and_writes_the_brief():
    llm = FakeLLM([GOOD])
    lead, calls = asyncio.run(build_lead(llm, "", CHAT))
    assert lead.score == 100
    assert lead.summary == "Asha wants a shop." and lead.reasoning == "Ready to buy."
    assert lead.prompt_version == "extraction@v1"
    assert [(u.task, u.prompt_version) for u in calls] == [
        ("extraction", "extraction@v1"), ("lead_summary", "lead_summary@v1"),
    ]


def test_bad_structure_gets_one_retry():
    llm = FakeLLM([{"intent": "maybe"}, GOOD])
    lead, calls = asyncio.run(build_lead(llm, "", CHAT))
    assert lead.name == "Asha"
    assert llm.tasks == ["extraction", "extraction", "lead_summary"]
    assert len(calls) == 3  # both extraction calls cost money and are saved


def test_invalid_json_from_a_provider_is_retried_too():
    llm = FakeLLM([LLMError("invalid JSON"), GOOD])
    lead, _ = asyncio.run(build_lead(llm, "", CHAT))
    assert lead.email == "asha@candle.co"


def test_two_bad_answers_fail():
    llm = FakeLLM([{"intent": "maybe"}, {"intent": "maybe"}])
    with pytest.raises(LLMError):
        asyncio.run(build_lead(llm, "", CHAT))


def test_a_failed_brief_still_returns_the_lead():
    lead, calls = asyncio.run(build_lead(FakeLLM([GOOD], brief_fails=True), "", CHAT))
    assert lead.score == 100 and lead.summary == ""
    assert [u.task for u in calls] == ["extraction"]


def test_facts_from_the_saved_summary_count_as_said():
    lead, dropped = validate_lead(
        {**GOOD, "quotes": {**GOOD["quotes"], "budget": "budget about 2 lakh"}},
        "Visitor Asha, budget about 2 lakh.\n" + SAID,
    )
    assert lead.budget == "about 2 lakh" and "budget" not in dropped


def test_the_extract_endpoint():
    app.dependency_overrides[get_llm_client] = lambda: FakeLLM([GOOD])
    try:
        body = {"messages": [m.model_dump() for m in CHAT]}
        response = TestClient(app).post("/leads/extract", json=body)
    finally:
        app.dependency_overrides.clear()
    assert response.status_code == 200
    data = response.json()
    assert data["lead"]["score"] == 100
    assert data["lead"]["source_quotes"]["phone"] == "98765 43210"
    assert [u["task"] for u in data["usage"]] == ["extraction", "lead_summary"]
