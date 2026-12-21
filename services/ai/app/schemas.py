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
    # Which provider answered (3.7): anthropic, openai or ollama.
    provider: str = "anthropic"
    model: str
    input_tokens: int
    output_tokens: int
    cost_usd: float
    latency_ms: int
    # Streamed calls only (3.6, 10.3): how long until the first token arrived.
    time_to_first_token_ms: int | None = None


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
