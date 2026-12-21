"""Embeddings (step 5.4): text in, 1,024 numbers out, so similar meanings land close.

EMBEDDING_PROVIDER picks the model:
- voyage (recommended with Claude): voyage-3.5, separate query/document modes
- openai: text-embedding-3-small at 1,024 dimensions
- fake (default): a hashed bag of words. No key and no cost, so the app and the
  tests run anywhere, but it only matches shared words, not meanings.
"""

import hashlib
import logging
import math
import re
import time
from typing import Protocol

import httpx

from app.config import settings
from app.llm import LLMError, LLMNotConfiguredError, estimate_cost
from app.schemas import LLMUsage

logger = logging.getLogger(__name__)
DIMENSIONS = 1024


class Embedder(Protocol):
    provider: str
    model: str

    async def embed(self, texts: list[str], input_type: str) -> tuple[list[list[float]], LLMUsage]: ...


def embedding_usage(provider: str, model: str, tokens: int, started: float) -> LLMUsage:
    cost = estimate_cost(model, tokens, 0) or 0.0
    return LLMUsage(
        task="embedding", provider=provider, model=model, input_tokens=tokens, output_tokens=0,
        cost_usd=cost, latency_ms=round((time.perf_counter() - started) * 1000),
    )


def words(text: str) -> list[str]:
    return re.findall(r"\w+", text.lower())


class FakeEmbedder:
    provider = "fake"
    model = "hashed-bag-of-words"

    async def embed(self, texts: list[str], input_type: str) -> tuple[list[list[float]], LLMUsage]:
        started = time.perf_counter()
        vectors = []
        for text in texts:
            v = [0.0] * DIMENSIONS
            for w in words(text):
                h = int.from_bytes(hashlib.blake2b(w.encode(), digest_size=4).digest(), "big")
                v[h % DIMENSIONS] += 1.0
            n = math.sqrt(sum(x * x for x in v)) or 1.0
            vectors.append([x / n for x in v])
        tokens = sum(math.ceil(len(t) / 4) for t in texts)
        return vectors, embedding_usage(self.provider, self.model, tokens, started)


class VoyageEmbedder:
    provider = "voyage"

    def __init__(self, api_key: str, model: str, http: httpx.AsyncClient | None = None):
        self.model = model
        self._key = api_key
        self._http = http or httpx.AsyncClient(timeout=30)

    async def embed(self, texts: list[str], input_type: str) -> tuple[list[list[float]], LLMUsage]:
        started = time.perf_counter()
        try:
            r = await self._http.post(
                "https://api.voyageai.com/v1/embeddings",
                headers={"Authorization": f"Bearer {self._key}"},
                json={"input": texts, "model": self.model, "input_type": input_type,
                      "output_dimension": DIMENSIONS},
            )
        except httpx.HTTPError as exc:
            raise LLMError(f"Could not reach Voyage: {exc}") from exc
        if r.status_code in (401, 403):
            raise LLMNotConfiguredError("Voyage rejected the API key")
        if r.status_code >= 400:
            raise LLMError(f"Voyage returned HTTP {r.status_code}: {r.text[:200]}")
        body = r.json()
        vectors = [d["embedding"] for d in sorted(body["data"], key=lambda d: d["index"])]
        tokens = body.get("usage", {}).get("total_tokens", 0)
        return vectors, embedding_usage(self.provider, self.model, tokens, started)


class OpenAIEmbedder:
    provider = "openai"

    def __init__(self, api_key: str, model: str):
        import openai

        self.model = model
        self._client = openai.AsyncOpenAI(api_key=api_key, timeout=30)

    async def embed(self, texts: list[str], input_type: str) -> tuple[list[list[float]], LLMUsage]:
        import openai

        started = time.perf_counter()
        try:
            r = await self._client.embeddings.create(model=self.model, input=texts, dimensions=DIMENSIONS)
        except openai.APIError as exc:
            raise LLMError(f"OpenAI embeddings failed: {exc}") from exc
        return [d.embedding for d in r.data], embedding_usage(
            self.provider, self.model, r.usage.total_tokens, started
        )


def get_embedder(provider: str | None = None, model: str | None = None) -> Embedder:
    """The configured embedder, or another one by name (10.7 compares them)."""
    if provider is None:
        provider, model = settings.embedding_provider, settings.embedding_model or None
    if provider == "voyage":
        if not settings.voyage_api_key:
            raise LLMNotConfiguredError("EMBEDDING_PROVIDER=voyage needs VOYAGE_API_KEY")
        return VoyageEmbedder(settings.voyage_api_key, model or "voyage-3.5")
    if provider == "openai":
        if not settings.openai_api_key:
            raise LLMNotConfiguredError("EMBEDDING_PROVIDER=openai needs OPENAI_API_KEY")
        return OpenAIEmbedder(settings.openai_api_key, model or "text-embedding-3-small")
    if provider != "fake":
        raise LLMNotConfiguredError(f"unknown EMBEDDING_PROVIDER {provider!r}")
    return FakeEmbedder()


async def embed_batched(embedder: Embedder, texts: list[str], input_type: str, batch: int = 64):
    """Embed many texts in batches (APIs cap the inputs per request)."""
    vectors: list[list[float]] = []
    usages: list[LLMUsage] = []
    for i in range(0, len(texts), batch):
        v, u = await embedder.embed(texts[i:i + batch], input_type)
        vectors.extend(v)
        usages.append(u)
    if not usages:
        return vectors, []
    total = usages[0].model_copy(update={
        "input_tokens": sum(u.input_tokens for u in usages),
        "cost_usd": sum(u.cost_usd for u in usages),
        "latency_ms": sum(u.latency_ms for u in usages),
    })
    return vectors, [total]
