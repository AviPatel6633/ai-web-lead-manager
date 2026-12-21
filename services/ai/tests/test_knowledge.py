"""Knowledge base pieces in services/ai (Phase 5): vectors, parsing, chunking,
embeddings, rerank, grounded answers with citations, and search as a tool."""

import asyncio
import base64

import pytest
from fastapi.testclient import TestClient

from app import main as main_module
from app.config import settings
from app.knowledge import parsing
from app.knowledge.answer import citations, knowledge_prompt
from app.knowledge.chunking import chunk, fixed, recursive
from app.knowledge.embeddings import FakeEmbedder, embed_batched
from app.knowledge.rerank import lexical_rerank
from app.knowledge.vectors import cosine, reciprocal_rank_fusion, top_k
from app.llm import LLMResult, StructuredResult, get_llm_client
from app.main import app
from app.schemas import KnowledgeChunk, LLMUsage

client = TestClient(app)


# --- 5.1 vectors ---

def test_cosine_and_top_k():
    assert cosine([1, 0], [2, 0]) == pytest.approx(1)
    assert cosine([1, 0], [0, 3]) == pytest.approx(0)
    assert cosine([1, 1], [-1, -1]) == pytest.approx(-1)
    assert [i for i, _ in top_k([1, 0], [[0, 1], [1, 0.1], [1, 1]], 2)] == [1, 2]


def test_reciprocal_rank_fusion_rewards_items_ranked_well_in_both_lists():
    fused = reciprocal_rank_fusion([["a", "b", "c"], ["b", "c", "a"]])
    assert fused[0][0] == "b"


# --- 5.2 parsing ---

def test_markdown_sections_follow_headings():
    doc = parsing.parse("faq.md", b"# Bloom Dental\nIntro.\n## Prices\nCleaning costs 1500.\n## Hours\nMon-Sat 9-7.")
    assert doc.title == "Bloom Dental"
    assert [s.heading for s in doc.sections] == ["Bloom Dental", "Prices", "Hours"]


def test_html_drops_scripts_and_navigation():
    html = b"<html><head><title>Plans</title></head><body><nav>Menu</nav><h2>Starter</h2><p>Rs 999 a month</p><script>x()</script></body></html>"
    doc = parsing.parse("plans.html", html)
    assert doc.title == "Plans"
    assert doc.sections[0].heading == "Starter" and "999" in doc.sections[0].text
    assert "Menu" not in doc.text and "x()" not in doc.text


def minimal_pdf(text: str) -> bytes:
    stream = f"BT /F1 12 Tf 72 720 Td ({text}) Tj ET".encode()
    objs = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
        b"<< /Length " + str(len(stream)).encode() + b" >>\nstream\n" + stream + b"\nendstream",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]
    out, offsets = b"%PDF-1.4\n", []
    for n, body in enumerate(objs, start=1):
        offsets.append(len(out))
        out += f"{n} 0 obj\n".encode() + body + b"\nendobj\n"
    xref = len(out)
    out += f"xref\n0 {len(objs) + 1}\n0000000000 65535 f \n".encode()
    out += b"".join(f"{o:010d} 00000 n \n".encode() for o in offsets)
    out += f"trailer << /Size {len(objs) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF".encode()
    return out


def test_pdf_text_is_read_per_page():
    doc = parsing.parse("menu.pdf", minimal_pdf("Free delivery above 500"))
    assert doc.sections[0].heading == "Page 1"
    assert "Free delivery above 500" in doc.text


def test_unknown_file_types_are_refused():
    with pytest.raises(parsing.UnsupportedDocument):
        parsing.parse("photo.jpg", b"...")


# --- 5.3 chunking ---

LONG = ("Our clinic offers cleaning, whitening and braces. " * 30).strip()


def test_fixed_chunks_have_the_size_and_overlap():
    pieces = fixed("x" * 2000, size=800, overlap=100)
    assert [len(p) for p in pieces] == [800, 800, 600]


def test_recursive_chunks_end_on_sentence_boundaries():
    pieces = recursive(LONG, size=300)
    assert all(len(p) <= 300 for p in pieces)
    assert all(p.endswith(".") for p in pieces)


def test_heading_chunks_keep_their_heading():
    doc = parsing.parse("faq.md", f"## Prices\nCleaning costs 1500.\n## Services\n{LONG}".encode())
    pieces = chunk(doc, "heading", size=400)
    assert pieces[0].content.startswith("Prices\n")
    assert all(p.heading == "Services" and p.content.startswith("Services\n") for p in pieces[1:])
    assert [p.ord for p in pieces] == list(range(len(pieces)))


# --- 5.4 embeddings, 5.8 rerank ---

def test_fake_embeddings_put_shared_words_close():
    vectors, usage = asyncio.run(embed_batched(FakeEmbedder(), [
        "What are your clinic hours?", "Clinic hours: Monday to Saturday", "We sell candles",
    ], "document"))
    assert len(vectors[0]) == 1024
    assert cosine(vectors[0], vectors[1]) > cosine(vectors[0], vectors[2])
    assert usage[0].task == "embedding" and usage[0].cost_usd == 0


def test_lexical_rerank_prefers_the_document_that_shares_words():
    order = lexical_rerank("price of teeth cleaning", ["Our hours are 9 to 7", "Teeth cleaning price: 1500"], 2)
    assert order[0][0] == 1


# --- 5.9 grounded answers ---

CHUNKS = [
    KnowledgeChunk(id="11", title="Price list", heading="Cleaning", content="Cleaning costs Rs 1,500."),
    KnowledgeChunk(id="12", title="Price list", heading="Whitening", content="Whitening costs Rs 6,000."),
]


def test_the_prompt_numbers_the_excerpts_and_sets_the_rules():
    prompt = knowledge_prompt(CHUNKS, searched=True)
    assert "[1] Price list > Cleaning" in prompt and "[2] Price list > Whitening" in prompt
    assert "don't know" in prompt
    assert "don't know" in knowledge_prompt([], searched=True)
    assert knowledge_prompt([], searched=False) == ""


def test_citations_map_markers_to_chunk_ids():
    assert citations("Cleaning is Rs 1,500 [1]. Whitening [2], again [1], bogus [7].", CHUNKS) == ["11", "12"]


def usage(task="chat"):
    return LLMUsage(task=task, model="m", input_tokens=1, output_tokens=1, cost_usd=0, latency_ms=1)


class RecordingLLM:
    def __init__(self, decide=None):
        self.systems = []
        self.decide = decide

    async def generate(self, system, messages, task, max_tokens=None):
        self.systems.append(system)
        self.last_messages = messages
        return LLMResult(text="Cleaning costs Rs 1,500 [1].", usage=usage())

    async def generate_structured(self, system, messages, tool, task, max_tokens=None):
        return StructuredResult(self.decide, usage())


def post(llm, body):
    app.dependency_overrides[get_llm_client] = lambda: llm
    try:
        return client.post("/chat", json=body)
    finally:
        app.dependency_overrides.clear()


def test_chat_with_context_cites_its_sources():
    llm = RecordingLLM()
    body = {"messages": [{"role": "user", "content": "How much is cleaning?"}],
            "context": [c.model_dump() for c in CHUNKS]}
    data = post(llm, body).json()
    # 10.1: the excerpts ride on the newest visitor message, not the system prompt.
    assert "[1] Price list > Cleaning" in llm.last_messages[-1].content
    assert "The visitor's message:\nHow much is cleaning?" in llm.last_messages[-1].content
    assert data["citations"] == ["11"]


def test_tool_mode_searches_only_when_the_model_asks(monkeypatch):
    monkeypatch.setattr(settings, "knowledge_mode", "tool")
    searched = []

    async def fake_search(scope, query, k=5):
        searched.append((scope, query))
        return CHUNKS

    monkeypatch.setattr(main_module, "search_callback", fake_search)
    body = {"messages": [{"role": "user", "content": "How much is cleaning?"}], "search_scope": "site-1"}
    data = post(RecordingLLM(decide={"search": True, "query": "cleaning price"}), body).json()
    assert searched == [("site-1", "cleaning price")]
    assert data["citations"] == ["11"]
    assert [u["prompt_version"] for u in data["usage"]] == ["search_decision@v1", "chat@v3"]

    searched.clear()
    post(RecordingLLM(decide={"search": False, "query": None}), {**body, "messages": [{"role": "user", "content": "Hi!"}]})
    assert searched == []


# --- the ingest endpoint ---

def test_ingest_parses_chunks_and_embeds():
    md = b"# Bloom Dental\n## Prices\nCleaning costs 1500.\n## Hours\nMon-Sat 9-7."
    r = client.post("/documents/ingest", json={"filename": "faq.md", "content_base64": base64.b64encode(md).decode()})
    assert r.status_code == 200
    data = r.json()
    assert data["title"] == "Bloom Dental"
    assert [c["heading"] for c in data["chunks"]] == ["Prices", "Hours"]
    assert len(data["chunks"][0]["embedding"]) == 1024
    assert data["usage"][0]["provider"] == "fake"


def test_ingest_refuses_unknown_types():
    r = client.post("/documents/ingest", json={"filename": "a.exe", "content_base64": "AAAA"})
    assert r.status_code == 415


def test_embed_and_rerank_endpoints():
    assert len(client.post("/embed", json={"texts": ["hours"]}).json()["vectors"][0]) == 1024
    r = client.post("/rerank", json={"query": "cleaning price", "documents": ["hours", "cleaning price 1500"], "top_k": 1})
    assert r.json()["results"][0]["index"] == 1
