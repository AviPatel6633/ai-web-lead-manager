"""Vector maths for retrieval (step 5.1): cosine similarity and top-k, by hand.

PostgreSQL's pgvector does this in the database (`<=>` is cosine distance);
this module is the same idea in Python, used by the retrieval evals and the
semantic cache tests, and as the readable reference.
"""

import math


def dot(a: list[float], b: list[float]) -> float:
    return sum(x * y for x, y in zip(a, b, strict=True))


def norm(a: list[float]) -> float:
    return math.sqrt(dot(a, a))


def cosine(a: list[float], b: list[float]) -> float:
    """1 = same direction, 0 = unrelated, -1 = opposite. Length doesn't matter."""
    na, nb = norm(a), norm(b)
    if na == 0 or nb == 0:
        return 0.0
    return dot(a, b) / (na * nb)


def top_k(query: list[float], vectors: list[list[float]], k: int) -> list[tuple[int, float]]:
    """The k most similar vectors: (index, similarity), best first."""
    scored = [(i, cosine(query, v)) for i, v in enumerate(vectors)]
    scored.sort(key=lambda pair: pair[1], reverse=True)
    return scored[:k]


def reciprocal_rank_fusion(rankings: list[list[str]], k: int = 60) -> list[tuple[str, float]]:
    """Merge several ranked id lists (step 5.7): score = sum of 1 / (k + rank)."""
    scores: dict[str, float] = {}
    for ranking in rankings:
        for rank, item in enumerate(ranking, start=1):
            scores[item] = scores.get(item, 0.0) + 1.0 / (k + rank)
    return sorted(scores.items(), key=lambda pair: pair[1], reverse=True)
