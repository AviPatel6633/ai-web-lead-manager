from typing import Literal

from pydantic import BaseModel, Field, model_validator


ATTACHMENT_TYPES = ("image/png", "image/jpeg", "image/webp", "image/gif", "application/pdf")


class FileBlock(BaseModel):
    """An image or PDF sent to the model with a message (6.11), base64 encoded."""

    media_type: Literal["image/png", "image/jpeg", "image/webp", "image/gif", "application/pdf"]
    data: str = Field(min_length=1)


class ChatMessage(BaseModel):
    role: Literal["user", "assistant"]
    # apps/api limits what a visitor types to 4,000 characters (step 2.4). Saved
    # replies can be longer (max_tokens 1024 is ~4,000+ characters), and they come
    # back in every later request, so this limit is wider.
    content: str = Field(min_length=1, max_length=20_000)
    # The message's size in tokens, as saved by apps/api (G4): exact for replies,
    # characters / 4 for visitor messages. Optional so older callers still work.
    tokens: int | None = Field(default=None, ge=0)
    # 6.11: files shown to the model with this message (used by /attachments/read).
    files: list[FileBlock] = Field(default_factory=list, exclude=True)


class KnowledgeChunk(BaseModel):
    """A piece of the business's own documents, found by search (Phase 5)."""

    id: str
    title: str = ""
    heading: str | None = None
    content: str = Field(max_length=8_000)


class BusinessProfile(BaseModel):
    """7.5: who the bot speaks for, set per organization (and website) in the dashboard."""

    name: str = Field(default="", max_length=200)
    assistant_name: str | None = Field(default=None, max_length=60)
    about: str = Field(default="", max_length=2000)
    tone: str = Field(default="", max_length=300)
    questions: list[str] = Field(default_factory=list, max_length=10)
    # Products or services with prices. A price listed here may be quoted (6.10).
    products: str = Field(default="", max_length=5000)
    avoid: str = Field(default="", max_length=1500)


class ChatRequest(BaseModel):
    business: BusinessProfile | None = None
    # 8.7: the chat prompt version for this conversation (an A/B test's variant).
    # Unknown or missing = the current default.
    prompt_version: str | None = Field(default=None, max_length=60)
    # Knowledge base (5.9): chunks apps/api already found for this turn ("always" mode).
    context: list[KnowledgeChunk] = Field(default_factory=list, max_length=20)
    # "tool" mode (5.11): the model may search; apps/api's search callback is scoped by this.
    search_scope: str | None = None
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
    # Which provider answered (3.7): anthropic, openai or ollama.
    provider: str = "anthropic"
    model: str
    input_tokens: int
    output_tokens: int
    cost_usd: float
    latency_ms: int
    # Streamed calls only (3.6, 10.3): how long until the first token arrived.
    time_to_first_token_ms: int | None = None
    # 10.1 prompt caching: input tokens written to / read from the cache. They
    # are not in input_tokens (which counts only uncached input).
    cache_write_tokens: int = 0
    cache_read_tokens: int = 0
    # Which prompt version made this call (4.6).
    prompt_version: str | None = None


class SummaryUpdate(BaseModel):
    """A new rolling summary (2.6), returned only when one was written."""

    text: str
    # How many of the request's messages, from the start, the summary now
    # covers. apps/api moves conversations.summary_through to the last of them.
    covers: int = Field(ge=1)


class SafetyFlag(BaseModel):
    """A guardrail hit (6.6-6.10); apps/api saves it in safety_events."""

    kind: Literal["input_flagged", "output_flagged", "injection", "indirect_injection", "invented_price", "off_topic"]
    detail: dict = Field(default_factory=dict)


class ChatResponse(BaseModel):
    reply: str
    # Every LLM call this request made, so apps/api can save their cost (D5).
    usage: list[LLMUsage]
    summary: SummaryUpdate | None = None
    # Knowledge chunks the reply cites with [n] markers (5.9), by chunk id.
    citations: list[str] = Field(default_factory=list)
    # Guardrail hits for this turn (Phase 6).
    safety: list[SafetyFlag] = Field(default_factory=list)


# --- Leads (Phase 4) ---

class ExtractRequest(BaseModel):
    """POST /leads/extract: one conversation (summary + every message after it)."""

    summary: str = Field(default="", max_length=20_000)
    messages: list[ChatMessage] = Field(min_length=1, max_length=500)


class Lead(BaseModel):
    """A structured, scored lead (4.1). Missing facts stay None, never invented."""

    name: str | None = None
    company: str | None = None
    email: str | None = None
    phone: str | None = None
    need: str | None = None
    budget: str | None = None
    timeline: str | None = None
    intent: Literal["high", "medium", "low", "none"] = "none"
    confidence: float = Field(default=0.0, ge=0, le=1)
    # Each filled field with the visitor's own words that show it (4.3).
    source_quotes: dict[str, str] = Field(default_factory=dict)
    score: int = Field(default=0, ge=0, le=100)
    score_reasons: list[str] = Field(default_factory=list)
    summary: str = ""
    reasoning: str = ""
    prompt_version: str = ""


class ExtractResponse(BaseModel):
    lead: Lead
    usage: list[LLMUsage]


class AttachmentRequest(BaseModel):
    filename: str = Field(min_length=1, max_length=200)
    media_type: Literal["image/png", "image/jpeg", "image/webp", "image/gif", "application/pdf"]
    # 5 MB of file is ~6.7 MB of base64.
    data: str = Field(min_length=1, max_length=7_000_000)


class AttachmentResponse(BaseModel):
    text: str
    # "text" when a PDF's own text was enough; "model" when the LLM read the file.
    method: Literal["text", "model"]
    usage: list[LLMUsage]
    safety: list[SafetyFlag] = []
