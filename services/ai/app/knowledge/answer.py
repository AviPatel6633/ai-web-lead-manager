"""Answers grounded in the knowledge base, with citations (5.9), and the
model deciding when to search (5.11)."""

import logging
import re

import httpx

from app.config import settings
from app.llm import LLMClient, LLMError
from app.prompts import (
    KNOWLEDGE_SECTION,
    NO_KNOWLEDGE_RULE,
    PROMPT_VERSIONS,
    SEARCH_DECISION_PROMPT,
    SEARCH_TOOL,
)
from app.schemas import ChatMessage, KnowledgeChunk, LLMUsage

logger = logging.getLogger(__name__)


def knowledge_prompt(chunks: list[KnowledgeChunk], searched: bool) -> str:
    """The part of the system prompt that carries the excerpts and the rules."""
    if not chunks:
        return NO_KNOWLEDGE_RULE if searched else ""
    excerpts = "\n\n".join(
        f"[{n}] {c.title}{' > ' + c.heading if c.heading else ''}\n{c.content}"
        for n, c in enumerate(chunks, start=1)
    )
    return KNOWLEDGE_SECTION.format(excerpts=excerpts)


def citations(reply: str, chunks: list[KnowledgeChunk]) -> list[str]:
    """Chunk ids the reply cites with [n], in order of first use."""
    seen: list[str] = []
    for m in re.finditer(r"\[(\d{1,2})\]", reply):
        n = int(m.group(1))
        if 1 <= n <= len(chunks) and chunks[n - 1].id not in seen:
            seen.append(chunks[n - 1].id)
    return seen


async def decide_search(llm: LLMClient, messages: list[ChatMessage]) -> tuple[str | None, LLMUsage]:
    """5.11: one small structured call decides whether (and what) to search."""
    recent = messages[-4:]
    content = "\n".join(f"{'Visitor' if m.role == 'user' else 'Assistant'}: {m.content}" for m in recent)
    result = await llm.generate_structured(
        SEARCH_DECISION_PROMPT, [ChatMessage(role="user", content=content)], tool=SEARCH_TOOL,
        task="chat", max_tokens=100,
    )
    usage = result.usage.model_copy(update={"prompt_version": PROMPT_VERSIONS["search_decision"]})
    query = result.data.get("query") if result.data.get("search") else None
    return (query.strip() if isinstance(query, str) and query.strip() else None), usage


async def search_callback(scope: str | None, query: str, k: int = 5) -> list[KnowledgeChunk]:
    """Ask apps/api to search (it owns the database, D5). Scoped to one website/org."""
    if not settings.api_internal_url:
        raise LLMError("API_INTERNAL_URL is not set, so the model can't search")
    from opentelemetry import propagate, trace

    headers = {"x-internal-token": settings.internal_token}
    propagate.inject(headers)  # 8.4: the API's search joins this trace
    span = trace.get_tracer("lead-manager-ai").start_span("knowledge search (tool)", attributes={"search.k": k})
    async with httpx.AsyncClient(timeout=15) as http:
        try:
            r = await http.post(
                f"{settings.api_internal_url.rstrip('/')}/api/internal/search",
                headers=headers,
                json={"scope": scope, "query": query, "k": k},
            )
        except httpx.HTTPError as exc:
            span.end()
            raise LLMError(f"Search callback failed: {exc}") from exc
    span.set_attribute("http.response.status_code", r.status_code)
    span.end()
    if r.status_code >= 400:
        raise LLMError(f"Search callback returned HTTP {r.status_code}")
    return [KnowledgeChunk(**c) for c in r.json().get("chunks", [])]
