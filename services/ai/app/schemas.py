from typing import Literal

from pydantic import BaseModel, Field, model_validator


class ChatMessage(BaseModel):
    role: Literal["user", "assistant"]
    # apps/api limits what a visitor types to 4,000 characters (step 2.4). Saved
    # replies can be longer (max_tokens 1024 is ~4,000+ characters), and they come
    # back in every later request, so this limit is wider.
    content: str = Field(min_length=1, max_length=20_000)
    # The message's size in tokens, as saved by apps/api (G4): exact for replies,
    # characters / 4 for visitor messages. Optional so older callers still work.
    tokens: int | None = Field(default=None, ge=0)


class ChatRequest(BaseModel):
    # The rolling summary of everything before `messages` (step 2.6); empty until then.
    summary: str = Field(default="", max_length=20_000)
    # apps/api sends every message after the summary (D7), so this is a safety
    # limit, not the budget: fit_history (2.5) decides what reaches the LLM.
    messages: list[ChatMessage] = Field(min_length=1, max_length=500)

    @model_validator(mode="after")
    def check_turn_order(self) -> "ChatRequest":
        if self.messages[0].role != "user":
            raise ValueError("the first message must come from the user")
        if self.messages[-1].role != "user":
            raise ValueError("the last message must come from the user")
        return self


class LLMUsage(BaseModel):
    """One LLM call: what apps/api saves as a row in llm_calls (D1, D5)."""

    task: str
    model: str
    input_tokens: int
    output_tokens: int
    cost_usd: float
    latency_ms: int


class SummaryUpdate(BaseModel):
    """A new rolling summary (2.6), returned only when one was written."""

    text: str
    # How many of the request's messages, from the start, the summary now
    # covers. apps/api moves conversations.summary_through to the last of them.
    covers: int = Field(ge=1)


class ChatResponse(BaseModel):
    reply: str
    # Every LLM call this request made, so apps/api can save their cost (D5).
    usage: list[LLMUsage]
    summary: SummaryUpdate | None = None


class ClientProfile(BaseModel):
    """One client business's chat settings, sent by apps/api with every call.

    Everything here is set by the business owner in the admin page; it is still
    treated as data in the prompt (wrapped in tags), never as instructions that
    can override the safety rules.
    """

    business_name: str = Field(min_length=1, max_length=200)
    assistant_name: str = Field(default="", max_length=100)
    # e.g. "warm and professional", "short and friendly"
    tone: str = Field(default="", max_length=300)
    # What the business does and who it serves, one or two sentences.
    description: str = Field(default="", max_length=2_000)
    # The questions to work into the chat, in order of importance.
    questions: list[str] = Field(default_factory=list, max_length=15)
    # The business's own FAQ text: the only facts the assistant may state.
    faq: str = Field(default="", max_length=30_000)
    # What the visitor should do next once qualified (book a call, etc.).
    call_to_action: str = Field(default="", max_length=500)


class ChatRequestWithClient(ChatRequest):
    client: ClientProfile | None = None


class ExtractRequest(BaseModel):
    client: ClientProfile | None = None
    summary: str = Field(default="", max_length=20_000)
    messages: list[ChatMessage] = Field(min_length=1, max_length=500)


class Lead(BaseModel):
    """The structured lead pulled out of one conversation (Phase 4 lead schema)."""

    name: str | None = None
    email: str | None = None
    phone: str | None = None
    company: str | None = None
    need: str | None = None
    budget: str | None = None
    timeline: str | None = None
    location: str | None = None
    intent: Literal["hot", "warm", "cold"] = "cold"
    # A 10-second read for the sales team.
    summary: str = ""
    # 0-100, rule-based (same input, same score).
    score: int = Field(default=0, ge=0, le=100)


class ExtractResponse(BaseModel):
    lead: Lead
    usage: list[LLMUsage]
