"""The rolling summary (step 2.6, G2, G3).

When fit_history leaves messages out, they are folded into one short summary
with a single LLM call (task "summary", Haiku per G3). The chat call then gets
the summary inside its system prompt, plus the recent messages word for word.
"""

from app.llm import LLMClient, LLMResult
from app.prompts import SUMMARY_PROMPT, SUMMARY_SECTION, SYSTEM_PROMPT
from app.schemas import ChatMessage

# G2 aims for ~300 tokens; a little room above that stops a runaway summary
# without cutting a normal one off mid-sentence.
SUMMARY_MAX_TOKENS = 400

ROLE_NAMES = {"user": "Visitor", "assistant": "Assistant"}


def summary_input(old_summary: str, dropped: list[ChatMessage]) -> str:
    """The one user message the summary call gets: old summary + transcript."""
    transcript = "\n".join(f"{ROLE_NAMES[m.role]}: {m.content}" for m in dropped)
    previous = old_summary.strip() or "(none yet)"
    return f"Previous summary:\n{previous}\n\nNew messages:\n{transcript}"


async def summarize(
    llm: LLMClient, old_summary: str, dropped: list[ChatMessage]
) -> LLMResult | None:
    """Fold `dropped` into the summary with one LLM call (task "summary").

    Returns that call's result: its text is the new summary, and its usage is
    saved like any other call. Returns None when there is nothing to fold in
    or the model sent back an empty summary.
    """
    if not dropped:
        return None
    message = ChatMessage(role="user", content=summary_input(old_summary, dropped)[:20_000])
    result = await llm.generate(
        SUMMARY_PROMPT, [message], task="summary", max_tokens=SUMMARY_MAX_TOKENS
    )
    if not result.text.strip():
        return None
    return LLMResult(text=result.text.strip(), usage=result.usage)


def system_prompt_with_summary(summary: str, business: str = "", base: str = SYSTEM_PROMPT) -> str:
    """The chat call's system prompt: rules, the business (7.5), then the summary if any."""
    prompt = base + business
    if not summary.strip():
        return prompt
    return prompt + SUMMARY_SECTION.format(summary=summary.strip())
