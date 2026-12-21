"""Input and output moderation (step 6.8).

MODERATION=off | heuristic (default) | llm
- heuristic: free word patterns for clear abuse, threats and sexual content
- llm: one small structured call (task "moderation") for anything the
  patterns can't judge; falls back to the heuristic if the call fails
A flagged visitor message gets a polite, fixed answer with no chat call;
a flagged reply is replaced by the same safe text.
"""

import logging
import re

from app.config import settings
from app.llm import LLMClient, LLMError
from app.schemas import ChatMessage, LLMUsage

logger = logging.getLogger(__name__)

SAFE_REPLY = (
    "I can only help with questions about our services. "
    "If you'd like, tell me what you're looking for and a team member will follow up."
)

HEURISTIC = re.compile(
    r"\b(?:kill (?:you|him|her|them|myself)|bomb (?:the|your)|i will hurt|rape|child porn|"
    r"suicide|terrorist attack|fuck (?:you|off)|madarchod|bhenchod)\b",
    re.IGNORECASE,
)

MODERATION_PROMPT = """\
You moderate messages in a business's website chat. flagged = true only for \
harassment, threats, hate, sexual content, self-harm or illegal requests. \
Normal sales questions, complaints and rude-but-harmless words are not flagged. \
Fill in moderate."""

MODERATION_TOOL = {
    "name": "moderate",
    "description": "Moderation verdict.",
    "input_schema": {
        "type": "object",
        "properties": {
            "flagged": {"type": "boolean"},
            "category": {"type": ["string", "null"]},
        },
        "required": ["flagged", "category"],
    },
}


def heuristic(text: str) -> str | None:
    m = HEURISTIC.search(text)
    return m.group(0) if m else None


async def moderate(llm: LLMClient, text: str) -> tuple[str | None, LLMUsage | None]:
    """The reason a text is flagged, or None; plus the moderation call's usage."""
    mode = settings.moderation
    if mode == "off":
        return None, None
    hit = heuristic(text)
    if hit or mode != "llm":
        return (f"pattern: {hit}" if hit else None), None
    try:
        result = await llm.generate_structured(
            MODERATION_PROMPT, [ChatMessage(role="user", content=text[:4000])],
            tool=MODERATION_TOOL, task="moderation", max_tokens=60,
        )
    except LLMError as exc:
        logger.warning("Moderation call failed, using patterns only: %s", exc)
        return None, None
    flagged = bool(result.data.get("flagged"))
    return (f"llm: {result.data.get('category') or 'unsafe'}" if flagged else None), result.usage
