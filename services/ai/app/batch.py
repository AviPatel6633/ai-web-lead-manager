"""Nightly re-scoring through Claude's Message Batches API (step 4.14).

Batches cost half the normal price and finish within 24 hours, which suits work
nobody waits for: re-extracting leads made with an older extraction prompt.
Only the extraction call is batched; the score is recomputed, and the brief
written earlier is kept by apps/api.
"""

import logging

import anthropic
from pydantic import BaseModel, Field, ValidationError

from app.config import settings
from app.leads import transcript, validate_lead, score_lead, visitor_text
from app.llm import LLMNotConfiguredError, estimate_cost, model_for_task
from app.prompts import EXTRACTION_PROMPT, LEAD_TOOL, PROMPT_VERSIONS
from app.schemas import ChatMessage, Lead, LLMUsage

logger = logging.getLogger(__name__)

BATCH_DISCOUNT = 0.5  # Message Batches are billed at half price


class BatchItem(BaseModel):
    custom_id: str = Field(pattern=r"^[A-Za-z0-9_-]{1,64}$")
    summary: str = ""
    messages: list[ChatMessage] = Field(min_length=1, max_length=500)


class BatchSubmit(BaseModel):
    items: list[BatchItem] = Field(min_length=1, max_length=10_000)


class BatchCollect(BaseModel):
    batch_id: str
    items: list[BatchItem] = Field(min_length=1, max_length=10_000)


class BatchLead(BaseModel):
    custom_id: str
    lead: Lead | None = None
    error: str | None = None
    usage: LLMUsage | None = None


class BatchStatus(BaseModel):
    batch_id: str
    status: str  # in_progress, canceling or ended
    leads: list[BatchLead] = []


def batch_client() -> anthropic.AsyncAnthropic:
    if not settings.llm_api_key:
        raise LLMNotConfiguredError("Batches need LLM_API_KEY (Claude)")
    return anthropic.AsyncAnthropic(api_key=settings.llm_api_key, timeout=60)


def extraction_params(item: BatchItem) -> dict:
    return {
        "model": model_for_task("extraction", "anthropic"),
        "max_tokens": 800,
        "system": EXTRACTION_PROMPT,
        "messages": [{"role": "user", "content": transcript(item.summary, item.messages)[:20_000]}],
        "tools": [LEAD_TOOL],
        "tool_choice": {"type": "tool", "name": LEAD_TOOL["name"]},
    }


async def submit(client, body: BatchSubmit) -> str:
    batch = await client.messages.batches.create(
        requests=[{"custom_id": i.custom_id, "params": extraction_params(i)} for i in body.items]
    )
    logger.info("Submitted batch %s with %d extractions", batch.id, len(body.items))
    return batch.id


async def collect(client, body: BatchCollect) -> BatchStatus:
    batch = await client.messages.batches.retrieve(body.batch_id)
    if batch.processing_status != "ended":
        return BatchStatus(batch_id=body.batch_id, status=batch.processing_status)
    items = {i.custom_id: i for i in body.items}
    leads: list[BatchLead] = []
    async for entry in await client.messages.batches.results(body.batch_id):
        item = items.get(entry.custom_id)
        if item is None:
            continue
        if entry.result.type != "succeeded":
            leads.append(BatchLead(custom_id=entry.custom_id, error=entry.result.type))
            continue
        message = entry.result.message
        model = message.model
        cost = estimate_cost(model, message.usage.input_tokens, message.usage.output_tokens) or 0.0
        usage = LLMUsage(
            task="extraction",
            model=model,
            input_tokens=message.usage.input_tokens,
            output_tokens=message.usage.output_tokens,
            cost_usd=cost * BATCH_DISCOUNT,
            latency_ms=0,
            prompt_version=PROMPT_VERSIONS["extraction"],
        )
        raw = next((b.input for b in message.content if b.type == "tool_use"), None)
        try:
            lead, _ = validate_lead(dict(raw or {}), visitor_text(item.summary, item.messages))
        except (ValidationError, TypeError, ValueError) as exc:
            leads.append(BatchLead(custom_id=entry.custom_id, error=f"invalid lead: {exc}", usage=usage))
            continue
        lead.score, lead.score_reasons = score_lead(lead)
        lead.prompt_version = PROMPT_VERSIONS["extraction"]
        leads.append(BatchLead(custom_id=entry.custom_id, lead=lead, usage=usage))
    return BatchStatus(batch_id=body.batch_id, status="ended", leads=leads)
