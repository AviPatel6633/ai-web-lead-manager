"""Per-organization business profile (7.5)."""

from fastapi.testclient import TestClient

from app.llm import LLMResult, StructuredResult, get_llm_client
from app.main import app
from app.prompts import business_section
from app.safety.output import PRICE_FALLBACK
from app.schemas import BusinessProfile, LLMUsage


def usage(task="chat"):
    return LLMUsage(task=task, model="m", input_tokens=1, output_tokens=1, cost_usd=0, latency_ms=1)


class SpyLLM:
    def __init__(self, reply):
        self.reply = reply
        self.system = ""

    async def generate(self, system, messages, task, max_tokens=None):
        self.system = system
        return LLMResult(text=self.reply, usage=usage())

    async def generate_structured(self, system, messages, tool, task, max_tokens=None):
        return StructuredResult({"flagged": False, "category": None}, usage("moderation"))


PROFILE = {
    "name": "Bloom Dental",
    "assistant_name": "Maya",
    "about": "A family dental clinic in Pune.",
    "tone": "warm and simple",
    "questions": ["Is it for a child or an adult?"],
    "products": "Cleaning: Rs 1,500\nWhitening: Rs 9,000",
    "avoid": "Medical diagnosis",
}


def chat(llm, business=PROFILE):
    app.dependency_overrides[get_llm_client] = lambda: llm
    try:
        body = {"messages": [{"role": "user", "content": "Price?"}], "business": business}
        return TestClient(app).post("/chat", json=body).json()
    finally:
        app.dependency_overrides.clear()


def test_the_profile_goes_into_the_system_prompt_after_the_rules():
    llm = SpyLLM("Hi!")
    chat(llm)
    assert "Business: Bloom Dental" in llm.system and "Your name in this chat: Maya" in llm.system
    assert "Also try to learn: Is it for a child or an adult?" in llm.system
    assert llm.system.index("Security rules") < llm.system.index("About the business")


def test_prices_from_the_product_list_may_be_quoted():
    assert chat(SpyLLM("Whitening is Rs 9,000."))["reply"] == "Whitening is Rs 9,000."
    assert chat(SpyLLM("Whitening is Rs 4,000."))["reply"] == PRICE_FALLBACK


def test_an_empty_profile_adds_nothing():
    assert business_section(None) == ""
    assert business_section(BusinessProfile()) == ""
    llm = SpyLLM("Hi!")
    chat(llm, None)
    assert "About the business" not in llm.system


def test_an_ab_variant_uses_its_own_prompt_and_is_recorded():
    llm = SpyLLM("Hi!")
    app.dependency_overrides[get_llm_client] = lambda: llm
    try:
        body = {"messages": [{"role": "user", "content": "Hi"}], "prompt_version": "chat@v3-contact-first"}
        data = TestClient(app).post("/chat", json=body).json()
        unknown = {"messages": [{"role": "user", "content": "Hi"}], "prompt_version": "chat@v99"}
        fallback = TestClient(app).post("/chat", json=unknown).json()
    finally:
        app.dependency_overrides.clear()
    assert data["usage"][-1]["prompt_version"] == "chat@v3-contact-first"
    assert fallback["usage"][-1]["prompt_version"] == "chat@v3"


def test_the_contact_first_variant_differs_only_in_one_rule():
    from app.prompts import CHAT_PROMPTS

    a, b = CHAT_PROMPTS["chat@v3"], CHAT_PROMPTS["chat@v3-contact-first"]
    assert a != b and "Security rules" in b
    assert "ask for their name and the best way to reach them" in b
