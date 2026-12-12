"""The rolling summary (step 2.6, G2, G3).

One extra LLM call (task "summary") folds the messages that no longer fit the
budget into a short summary that keeps the lead facts. The summary goes in the
system prompt under "Earlier in this conversation". Tests: tests/test_summary.py.
"""

from app.llm import LLMClient, LLMResult
from app.prompts import SUMMARY_PROMPT, SYSTEM_PROMPT
from app.schemas import ChatMessage

# G2: summaries stay under ~300 tokens; the cap only stops a runaway one.
SUMMARY_MAX_TOKENS = 400


async def summarize(
    llm: LLMClient, old_summary: str, dropped: list[ChatMessage]
) -> LLMResult | None:
    """Fold `dropped` into the summary with one LLM call (task "summary").

    Returns that call's result: its text is the new summary, and its usage is
    saved like any other call.
    """
    lines = []
    if old_summary.strip():
        lines.append(f"Summary so far:\n{old_summary.strip()}\n")
    lines.append("New messages to fold in:")
    for m in dropped:
        who = "Visitor" if m.role == "user" else "Assistant"
        lines.append(f"{who}: {m.content}")
    request = ChatMessage(role="user", content="\n".join(lines))
    return await llm.generate(SUMMARY_PROMPT, [request], task="summary", max_tokens=SUMMARY_MAX_TOKENS)


def system_prompt_with_summary(summary: str, base: str = SYSTEM_PROMPT) -> str:
    """The chat call's system prompt, with the summary in it when there is one."""
    if not summary.strip():
        return base
    return f"{base}\n## Earlier in this conversation\n{summary.strip()}\n"
