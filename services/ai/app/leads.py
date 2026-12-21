"""Lead extraction, validation, scoring and the sales brief (Phase 4, steps 4.2-4.5).

1. extract (4.2): one forced tool call fills save_lead, so the answer is structured.
2. validate (4.3): every field needs the visitor's own words as a quote, and the
   quote must really be in what the visitor wrote; emails and phones must appear
   too. Anything else is dropped. Bad structure gets one retry.
3. score (4.4): plain rules, so the same lead always gets the same score.
4. brief (4.5): a second call writes the 10-second summary and the reasoning.
"""

import json
import logging
import re

from pydantic import ValidationError

from app.llm import LLMClient, LLMError
from app.prompts import (
    EXTRACTION_PROMPT,
    LEAD_FIELDS,
    LEAD_SUMMARY_PROMPT,
    LEAD_SUMMARY_TOOL,
    LEAD_TOOL,
    PROMPT_VERSIONS,
)
from app.schemas import ChatMessage, Lead, LLMUsage

logger = logging.getLogger(__name__)

EXTRACTION_MAX_TOKENS = 800
BRIEF_MAX_TOKENS = 400
EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")

# (points, reason) per rule. They add up to 100.
SCORE_RULES = {
    "contact": (30, "Left an email or phone number"),
    "name": (10, "Gave their name"),
    "need": (20, "Described what they need"),
    "budget": (15, "Shared a budget"),
    "timeline": (10, "Shared a timeline"),
}
INTENT_POINTS = {"high": 15, "medium": 8, "low": 3, "none": 0}


def transcript(summary: str, messages: list[ChatMessage]) -> str:
    lines = []
    if summary.strip():
        lines.append(f"Summary of the earlier chat:\n{summary.strip()}\n")
    for m in messages:
        lines.append(f"{'Visitor' if m.role == 'user' else 'Assistant'}: {m.content}")
    return "\n".join(lines)


def visitor_text(summary: str, messages: list[ChatMessage]) -> str:
    """What the visitor wrote (plus the summary of older turns, which only holds their facts)."""
    return "\n".join([summary, *(m.content for m in messages if m.role == "user")])


def normalize(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip().lower()


def clean(value: object) -> str | None:
    if not isinstance(value, str):
        return None
    value = value.strip()
    if not value or value.lower() in {"null", "none", "n/a", "unknown", "not provided"}:
        return None
    return value[:500]


def validate_lead(raw: dict, said: str) -> tuple[Lead, list[str]]:
    """Check the tool's input against the chat (4.3). Returns the lead and dropped fields.

    Raises ValidationError / TypeError / ValueError when the structure is wrong,
    which the caller retries once.
    """
    if not isinstance(raw, dict):
        raise TypeError("tool input is not an object")
    quotes_raw = raw.get("quotes") or {}
    if not isinstance(quotes_raw, dict):
        raise TypeError("quotes is not an object")
    said_norm = normalize(said)
    said_digits = re.sub(r"\D", "", said)
    fields: dict[str, str | None] = {}
    quotes: dict[str, str] = {}
    dropped: list[str] = []

    for field in LEAD_FIELDS:
        value = clean(raw.get(field))
        if value is None:
            fields[field] = None
            continue
        quote = clean(quotes_raw.get(field))
        ok = quote is not None and normalize(quote) in said_norm
        if field == "email":
            ok = ok and bool(EMAIL.match(value)) and value.lower() in said.lower()
        if field == "phone":
            digits = re.sub(r"\D", "", value)
            ok = ok and len(digits) >= 6 and digits in said_digits
        if ok:
            fields[field] = value
            quotes[field] = quote  # type: ignore[assignment]
        else:
            fields[field] = None
            dropped.append(field)

    lead = Lead(
        **fields,
        intent=raw.get("intent", "none"),
        confidence=float(raw.get("confidence", 0)),
        source_quotes=quotes,
    )
    return lead, dropped


def score_lead(lead: Lead) -> tuple[int, list[str]]:
    """0-100 from fixed rules (4.4). Same input, same score, with the reasons."""
    score, reasons = 0, []
    checks = {
        "contact": bool(lead.email or lead.phone),
        "name": bool(lead.name),
        "need": bool(lead.need),
        "budget": bool(lead.budget),
        "timeline": bool(lead.timeline),
    }
    for rule, passed in checks.items():
        if passed:
            points, reason = SCORE_RULES[rule]
            score += points
            reasons.append(f"+{points} {reason}")
    intent_points = INTENT_POINTS[lead.intent]
    if intent_points:
        score += intent_points
        reasons.append(f"+{intent_points} Intent: {lead.intent}")
    return min(score, 100), reasons


def tagged(usage: LLMUsage, task: str) -> LLMUsage:
    return usage.model_copy(update={"prompt_version": PROMPT_VERSIONS[task]})


async def extract_fields(
    llm: LLMClient, summary: str, messages: list[ChatMessage]
) -> tuple[Lead, list[LLMUsage]]:
    """Steps 4.2 + 4.3: structured extraction, checked against the chat, one retry."""
    request = [ChatMessage(role="user", content=transcript(summary, messages)[:20_000])]
    said = visitor_text(summary, messages)
    usage: list[LLMUsage] = []
    last_error: Exception | None = None
    for attempt in (1, 2):
        try:
            result = await llm.generate_structured(
                EXTRACTION_PROMPT, request, tool=LEAD_TOOL, task="extraction",
                max_tokens=EXTRACTION_MAX_TOKENS,
            )
        except LLMError as exc:
            # Invalid JSON from a provider arrives here; it gets the same one retry.
            if attempt == 2:
                raise
            last_error = exc
            logger.warning("Extraction call failed, retrying once: %s", exc)
            continue
        usage.append(tagged(result.usage, "extraction"))
        try:
            lead, dropped = validate_lead(result.data, said)
        except (ValidationError, TypeError, ValueError) as exc:
            last_error = exc
            logger.warning("Extraction returned an invalid lead (attempt %d): %s", attempt, exc)
            continue
        if dropped:
            logger.info("Dropped fields not found in the visitor's words: %s", ", ".join(dropped))
        return lead, usage
    raise LLMError(f"Extraction failed twice: {last_error}")


async def write_brief(
    llm: LLMClient, lead: Lead, summary: str, messages: list[ChatMessage]
) -> tuple[str, str, LLMUsage]:
    """Step 4.5: the 10-second summary and the reasoning, from a second call."""
    facts = lead.model_dump(include={*LEAD_FIELDS, "intent", "score", "score_reasons"})
    content = (
        f"Lead fields:\n{json.dumps(facts, ensure_ascii=False, indent=1)}\n\n"
        f"Chat:\n{transcript(summary, messages)}"
    )[:20_000]
    result = await llm.generate_structured(
        LEAD_SUMMARY_PROMPT,
        [ChatMessage(role="user", content=content)],
        tool=LEAD_SUMMARY_TOOL,
        task="lead_summary",
        max_tokens=BRIEF_MAX_TOKENS,
    )
    data = result.data if isinstance(result.data, dict) else {}
    return (
        clean(data.get("summary")) or "",
        clean(data.get("reasoning")) or "",
        tagged(result.usage, "lead_summary"),
    )


async def build_lead(
    llm: LLMClient, summary: str, messages: list[ChatMessage]
) -> tuple[Lead, list[LLMUsage]]:
    """The whole pipeline: extract, validate, score, brief."""
    lead, usage = await extract_fields(llm, summary, messages)
    lead.score, lead.score_reasons = score_lead(lead)
    lead.prompt_version = PROMPT_VERSIONS["extraction"]
    try:
        lead.summary, lead.reasoning, brief_usage = await write_brief(llm, lead, summary, messages)
        usage.append(brief_usage)
    except LLMError as exc:
        # The fields and score are what matter; a lead without a brief is still a lead.
        logger.warning("Brief call failed, saving the lead without it: %s", exc)
    return lead, usage
