"""Lead extraction and scoring (Phase 4 core, sellable v1).

Extraction is one LLM call that must fill the save_lead tool, so the answer is
always structured. Scoring is plain rules, so the same lead always gets the
same score and the sales team can see why.
"""

import logging
import re

from pydantic import ValidationError

from app.llm import LLMClient, LLMError
from app.prompts import EXTRACTION_PROMPT, LEAD_TOOL
from app.schemas import ChatMessage, ClientProfile, Lead, LLMUsage

logger = logging.getLogger(__name__)

EMAIL = re.compile(r"[^@\s]+@[^@\s]+\.[^@\s]+")
EXTRACTION_MAX_TOKENS = 800


def transcript(summary: str, messages: list[ChatMessage]) -> str:
    lines = []
    if summary.strip():
        lines.append(f"Summary of the earlier chat:\n{summary.strip()}\n")
    for m in messages:
        lines.append(f"{'Visitor' if m.role == 'user' else 'Assistant'}: {m.content}")
    return "\n".join(lines)


def _clean(value: object) -> str | None:
    if not isinstance(value, str):
        return None
    value = value.strip()
    if not value or value.lower() in {"null", "none", "n/a", "unknown"}:
        return None
    return value[:500]


def validate_lead(raw: dict, visitor_text: str) -> Lead:
    """Turn the tool's input into a Lead, dropping contact details the visitor never typed."""
    fields = {k: _clean(raw.get(k)) for k in
              ["name", "email", "phone", "company", "need", "budget", "timeline", "location"]}
    # Hallucination guard: an email or phone must appear in what the visitor wrote.
    if fields["email"] and (not EMAIL.fullmatch(fields["email"]) or fields["email"].lower() not in visitor_text.lower()):
        fields["email"] = None
    if fields["phone"]:
        digits = re.sub(r"\D", "", fields["phone"])
        visitor_digits = re.sub(r"\D", "", visitor_text)
        if len(digits) < 6 or digits not in visitor_digits:
            fields["phone"] = None
    intent = raw.get("intent") if raw.get("intent") in ("hot", "warm", "cold") else "cold"
    summary = _clean(raw.get("summary")) or ""
    lead = Lead(**fields, intent=intent, summary=summary)
    lead.score = score_lead(lead)
    return lead


def score_lead(lead: Lead) -> int:
    """0-100 from simple rules: contact details, need, budget, timeline, intent."""
    score = 0
    if lead.email or lead.phone:
        score += 30
    if lead.name:
        score += 10
    if lead.need:
        score += 20
    if lead.budget:
        score += 15
    if lead.timeline:
        score += 10
    score += {"hot": 15, "warm": 8, "cold": 0}[lead.intent]
    return min(score, 100)


async def extract_lead(
    llm: LLMClient, client: ClientProfile | None, summary: str, messages: list[ChatMessage]
) -> tuple[Lead, list[LLMUsage]]:
    """One extraction call, retried once if the answer doesn't validate."""
    business = f"The business is {client.business_name}.\n\n" if client else ""
    request = ChatMessage(role="user", content=business + transcript(summary, messages))
    visitor_text = summary + "\n" + "\n".join(m.content for m in messages if m.role == "user")
    usage: list[LLMUsage] = []
    last_error: Exception | None = None
    for _ in range(2):
        raw, call_usage = await llm.generate_tool_call(
            EXTRACTION_PROMPT, [request], tool=LEAD_TOOL, task="extraction", max_tokens=EXTRACTION_MAX_TOKENS
        )
        usage.append(call_usage)
        try:
            return validate_lead(raw, visitor_text), usage
        except (ValidationError, TypeError, ValueError) as exc:
            logger.warning("Extraction returned an invalid lead, retrying: %s", exc)
            last_error = exc
    raise LLMError(f"Extraction failed twice: {last_error}")
