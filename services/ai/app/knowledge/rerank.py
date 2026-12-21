"""Reranking (step 5.8): a second, slower look at the top candidates.

Search finds 20 candidates fast; the reranker reads the question and each
candidate together and orders them better. RERANK_PROVIDER:
- voyage: rerank-2.5 (a cross-encoder model, paid per token)
- lexical (default): word overlap with the question, free; a stand-in
- none: keep the search order
"""

import math
import time

import httpx

from app.config import settings
from app.knowledge.embeddings import words
from app.llm import LLMError, estimate_cost
from app.schemas import LLMUsage


async def rerank(query: str, documents: list[str], top_k: int) -> tuple[list[tuple[int, float]], LLMUsage | None]:
    provider = settings.rerank_provider
    if provider == "none" or not documents:
        return [(i, 0.0) for i in range(min(top_k, len(documents)))], None
    if provider == "voyage" and settings.voyage_api_key:
        return await voyage_rerank(query, documents, top_k)
    return lexical_rerank(query, documents, top_k), None


def lexical_rerank(query: str, documents: list[str], top_k: int) -> list[tuple[int, float]]:
    q = set(words(query))
    scored = []
    for i, doc in enumerate(documents):
        d = words(doc)
        overlap = sum(1 for w in set(d) if w in q)
        scored.append((i, overlap / math.sqrt(len(set(d)) + 1)))
    scored.sort(key=lambda p: p[1], reverse=True)
    return scored[:top_k]


async def voyage_rerank(query: str, documents: list[str], top_k: int):
    started = time.perf_counter()
    model = "rerank-2.5"
    async with httpx.AsyncClient(timeout=30) as http:
        try:
            r = await http.post(
                "https://api.voyageai.com/v1/rerank",
                headers={"Authorization": f"Bearer {settings.voyage_api_key}"},
                json={"query": query, "documents": documents, "model": model, "top_k": top_k},
            )
        except httpx.HTTPError as exc:
            raise LLMError(f"Could not reach Voyage: {exc}") from exc
    if r.status_code >= 400:
        raise LLMError(f"Voyage rerank returned HTTP {r.status_code}")
    body = r.json()
    tokens = body.get("usage", {}).get("total_tokens", 0)
    usage = LLMUsage(
        task="rerank", provider="voyage", model=model, input_tokens=tokens, output_tokens=0,
        cost_usd=estimate_cost(model, tokens, 0) or 0.0,
        latency_ms=round((time.perf_counter() - started) * 1000),
    )
    return [(d["index"], d["relevance_score"]) for d in body["data"]], usage
