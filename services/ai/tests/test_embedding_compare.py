"""10.7: comparing embedding models on the retrieval evals."""

import asyncio

from app.config import settings
from app.knowledge.embeddings import FakeEmbedder, VoyageEmbedder, get_embedder
from evals import run_retrieval


def test_get_embedder_by_name(monkeypatch):
    assert isinstance(get_embedder("fake", None), FakeEmbedder)
    monkeypatch.setattr(settings, "voyage_api_key", "key")
    voyage = get_embedder("voyage", "voyage-3.5-lite")
    assert isinstance(voyage, VoyageEmbedder) and voyage.model == "voyage-3.5-lite"


def test_compare_runs_every_model_with_a_key_and_skips_the_rest(monkeypatch, capsys):
    monkeypatch.setattr(settings, "voyage_api_key", "")
    monkeypatch.setattr(settings, "openai_api_key", "")
    rows = asyncio.run(run_retrieval.compare_embedders(5, 300))
    ran = [r for r in rows if "skipped" not in r]
    assert [r["model"] for r in ran] == ["hashed-bag-of-words"]
    assert len(rows) == len(run_retrieval.EMBEDDERS)
    # The embedding model alone can't beat the full hybrid search on MRR.
    assert ran[0]["alone"]["mrr"] <= ran[0]["hybrid"]["mrr"]
    run_retrieval.print_comparison(rows, 5)
    assert "skipped" in capsys.readouterr().out
