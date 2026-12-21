"""Step 5.10 (and 5.3, 10.7): retrieval evals on a sample knowledge base.

    cd services/ai
    python -m evals.run_retrieval                    # every chunking strategy, EMBEDDING_PROVIDER from .env
    python -m evals.run_retrieval --faithfulness     # also answer each question and judge it (needs a key)
    python -m evals.run_retrieval --compare-embedders   # 10.7: every embedding model with a key set

Prints recall@1, recall@5 and MRR per chunking strategy: a question counts as
found when a chunk from its expected document section comes back. The search
is the same as in apps/api (vector + keyword, reciprocal rank fusion, rerank),
done in memory so no database is needed.
"""

import argparse
import asyncio
import json
import math
from pathlib import Path

from app.config import settings
from app.knowledge.chunking import STRATEGIES, Chunk, chunk
from app.knowledge.embeddings import Embedder, embed_batched, get_embedder, words
from app.knowledge.parsing import parse
from app.knowledge.rerank import rerank
from app.knowledge.vectors import reciprocal_rank_fusion, top_k

HERE = Path(__file__).resolve().parent / "golden" / "knowledge"


def load_docs() -> list[tuple[str, list]]:
    return [(p.name, parse(p.name, p.read_bytes())) for p in sorted(HERE.glob("*.md"))]


def load_questions() -> list[dict]:
    return [json.loads(line) for line in (HERE / "questions.jsonl").read_text(encoding="utf-8").splitlines() if line.strip()]


def keyword_rank(query: str, chunks: list[Chunk], k: int) -> list[int]:
    """A small BM25-like keyword score, standing in for PostgreSQL full text."""
    q = set(words(query))
    n = len(chunks)
    df = {w: sum(1 for c in chunks if w in set(words(c.content))) for w in q}
    scored = []
    for i, c in enumerate(chunks):
        terms = words(c.content)
        score = sum(math.log(1 + n / (1 + df[w])) for w in q if w in terms)
        if score > 0:
            scored.append((i, score))
    scored.sort(key=lambda p: p[1], reverse=True)
    return [i for i, _ in scored[:k]]


class Index:
    def __init__(self, entries: list[tuple[str, Chunk]], vectors: list[list[float]], embedder: Embedder):
        self.entries = entries
        self.vectors = vectors
        self.embedder = embedder

    @classmethod
    async def build(cls, strategy: str, embedder: Embedder, size: int = 300) -> "Index":
        entries = [(doc.title, c) for _, doc in load_docs() for c in chunk(doc, strategy, size)]
        vectors, _ = await embed_batched(embedder, [c.content for _, c in entries], "document")
        return cls(entries, vectors, embedder)

    async def search(self, query: str, k: int = 5, vector_only: bool = False) -> list[tuple[str, Chunk]]:
        qv, _ = await self.embedder.embed([query], "query")
        if vector_only:
            # 10.7: the embedding model alone, without keywords or rerank to rescue it.
            return [self.entries[i] for i, _ in top_k(qv[0], self.vectors, k)]
        by_vector = [str(i) for i, _ in top_k(qv[0], self.vectors, 20)]
        by_keyword = [str(i) for i in keyword_rank(query, [c for _, c in self.entries], 20)]
        fused = [int(i) for i, _ in reciprocal_rank_fusion([by_vector, by_keyword])][:20]
        order, _ = await rerank(query, [self.entries[i][1].content for i in fused], k)
        return [self.entries[fused[i]] for i, _ in order]


def hit(question: dict, result: tuple[str, Chunk]) -> bool:
    title, c = result
    if title != question["doc"]:
        return False
    if c.heading is not None:
        return c.heading == question["heading"]
    # fixed / recursive chunks carry no heading: look for the heading's text inside
    return question["heading"].lower() in c.content.lower()


async def evaluate(strategy: str, embedder: Embedder, k: int = 5, size: int = 300, vector_only: bool = False) -> dict:
    index = await Index.build(strategy, embedder, size)
    questions = load_questions()
    r1 = rk = mrr = 0.0
    for q in questions:
        results = await index.search(q["q"], k, vector_only)
        ranks = [n for n, res in enumerate(results, start=1) if hit(q, res)]
        if ranks:
            rk += 1
            mrr += 1 / ranks[0]
            r1 += ranks[0] == 1
    n = len(questions)
    return {"strategy": strategy, "chunks": len(index.entries), "recall@1": r1 / n, f"recall@{k}": rk / n, "mrr": mrr / n}


FAITHFUL_PROMPT = """\
You check an answer against the excerpts it was given. faithful is true only if \
every factual claim in the answer is supported by the excerpts (saying "I don't \
know" is faithful). List any claim that is not supported. Fill in check_answer.
"""
FAITHFUL_TOOL = {
    "name": "check_answer",
    "description": "Is the answer supported by the excerpts?",
    "input_schema": {
        "type": "object",
        "properties": {"faithful": {"type": "boolean"}, "unsupported": {"type": "array", "items": {"type": "string"}}},
        "required": ["faithful", "unsupported"],
    },
}


async def faithfulness(strategy: str, embedder: Embedder) -> float:
    from app.knowledge.answer import knowledge_prompt
    from app.llm import get_llm_client
    from app.prompts import SYSTEM_PROMPT
    from app.schemas import ChatMessage, KnowledgeChunk

    llm = get_llm_client()
    index = await Index.build(strategy, embedder)
    ok = 0
    questions = load_questions()
    for q in questions:
        found = await index.search(q["q"], 5)
        chunks = [KnowledgeChunk(id=str(n), title=t, heading=c.heading, content=c.content) for n, (t, c) in enumerate(found)]
        answer = await llm.generate(SYSTEM_PROMPT + knowledge_prompt(chunks, True), [ChatMessage(role="user", content=q["q"])], task="chat")
        excerpts = "\n\n".join(c.content for c in chunks)
        verdict = await llm.generate_structured(
            FAITHFUL_PROMPT,
            [ChatMessage(role="user", content=f"Excerpts:\n{excerpts}\n\nQuestion: {q['q']}\nAnswer: {answer.text}")],
            tool=FAITHFUL_TOOL, task="judge", max_tokens=300,
        )
        ok += bool(verdict.data.get("faithful"))
        print(f"| {q['q']} | {'faithful' if verdict.data.get('faithful') else 'UNSUPPORTED: ' + '; '.join(verdict.data.get('unsupported', []))} |")
    return ok / len(questions)


# 10.7: the embedding models compared. A model whose key is missing is skipped.
EMBEDDERS = [
    ("fake", "hashed-bag-of-words"),
    ("voyage", "voyage-3.5"),
    ("voyage", "voyage-3.5-lite"),
    ("openai", "text-embedding-3-small"),
    ("openai", "text-embedding-3-large"),
]


async def compare_embedders(k: int, size: int, strategy: str = "heading") -> list[dict]:
    import time

    from app.llm import LLMNotConfiguredError

    rows = []
    for provider, model in EMBEDDERS:
        try:
            embedder = get_embedder(provider, model)
        except LLMNotConfiguredError as exc:
            rows.append({"model": model, "skipped": str(exc)})
            continue
        start = time.perf_counter()
        texts = [c.content for _, doc in load_docs() for c in chunk(doc, strategy, size)]
        _, usages = await embed_batched(embedder, texts, "document")
        index_s = time.perf_counter() - start
        alone = await evaluate(strategy, embedder, k, size, vector_only=True)
        hybrid = await evaluate(strategy, embedder, k, size)
        tokens = sum(u.input_tokens for u in usages)
        cost = sum(u.cost_usd for u in usages)
        rows.append({
            "model": model, "alone": alone, "hybrid": hybrid, "index_s": index_s,
            # what embedding 1M tokens of documents costs with this model
            "cost_per_mtok": cost / tokens * 1_000_000 if tokens else 0.0,
        })
    return rows


def print_comparison(rows: list[dict], k: int) -> None:
    print(f"| model | recall@{k} alone | MRR alone | recall@{k} hybrid | MRR hybrid | $ per 1M tokens | time to index |")
    print("|---|---|---|---|---|---|---|")
    for r in rows:
        if "skipped" in r:
            print(f"| {r['model']} | skipped: {r['skipped']} | | | | | |")
            continue
        a, h = r["alone"], r["hybrid"]
        print(
            f"| {r['model']} | {a[f'recall@{k}']:.0%} | {a['mrr']:.2f} | {h[f'recall@{k}']:.0%} | {h['mrr']:.2f} "
            f"| ${r['cost_per_mtok']:.3f} | {r['index_s']:.1f} s |"
        )


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--compare-embedders", action="store_true", help="10.7: compare embedding models")
    parser.add_argument("--faithfulness", action="store_true")
    parser.add_argument("--k", type=int, default=5)
    parser.add_argument("--size", type=int, default=300, help="chunk size in characters (the sample docs are short)")
    args = parser.parse_args()
    if args.compare_embedders:
        print_comparison(asyncio.run(compare_embedders(args.k, args.size)), args.k)
        return
    embedder = get_embedder()
    print(f"Embeddings: {settings.embedding_provider} · rerank: {settings.rerank_provider}\n")
    print(f"| strategy | chunks | recall@1 | recall@{args.k} | MRR |\n|---|---|---|---|---|")
    for strategy in STRATEGIES:
        r = asyncio.run(evaluate(strategy, embedder, args.k, args.size))
        print(f"| {strategy} | {r['chunks']} | {r['recall@1']:.0%} | {r[f'recall@{args.k}']:.0%} | {r['mrr']:.2f} |")
    if args.faithfulness:
        print(f"\nFaithfulness (heading chunks): {asyncio.run(faithfulness('heading', embedder)):.0%}")


if __name__ == "__main__":
    main()
