# Phase 5 design: knowledge base (RAG)

- **Step:** 5.0 · **Date:** 21 Dec 2026 · written on `build/complete-product`
- **Goal:** the bot answers visitor questions from the business's own documents, with sources, and says "I don't know" otherwise.

## Ingestion

```mermaid
flowchart LR
  U[POST /api/documents<br/>base64 file, admin] --> S[(uploads/ + documents row)]
  S --> Q[job ingest_document]
  Q --> W[worker]
  W -->|file| P[services/ai /documents/ingest<br/>parse, chunk, embed]
  P -->|chunks + vectors| W
  W --> C[(chunks: content, tsv, vector 1024)]
```

| Decision | Choice | Why |
|---|---|---|
| K1 Parsing | pypdf per page, stdlib HTML parser (drops nav, scripts), Markdown by headings | No heavy dependencies |
| K2 Chunking | heading-based by default (sections, split recursively to ~800 chars, heading kept on each chunk); fixed and recursive kept for comparison | Chunks say what they are about; evals compare all three (5.10) |
| K3 Embeddings | 1,024 dims; Voyage `voyage-3.5` recommended, OpenAI `text-embedding-3-small` possible, a free word-hash fake by default | Runs with no extra key; real quality with one setting |
| K4 Storage | pgvector in the same PostgreSQL, HNSW index with cosine distance | One database to run and back up |
| K5 Duplicates | SHA-256 of the bytes is unique | The same upload twice is one document |

## Retrieval for a chat turn

1. Embed the visitor's message (`/embed`, query mode).
2. Top 20 by vector distance and top 20 by full-text rank (`websearch_to_tsquery`, simple dictionary so Hinglish words still match).
3. Merge with reciprocal rank fusion (k = 60).
4. Rerank the merged 20 (`/rerank`: Voyage `rerank-2.5`, or a free word-overlap stand-in) and keep 5.
5. services/ai numbers the excerpts in the system prompt; the reply cites `[n]`; `messages.citations` stores the chunk ids.

A failed search never blocks a reply. With no documents, nothing is searched.

## Search as a tool (5.11)

`KNOWLEDGE_MODE=tool` (set in both services): services/ai makes one small structured call (`plan_reply`) that decides whether to search and with what query, then calls `POST /api/internal/search` (shared `INTERNAL_TOKEN`). Greetings and contact details then cost no search. Default stays `always`, which is faster for FAQ-heavy sites.

## Queue (5.5)

The job queue gets a second implementation on Redis (`REDIS_URL`), with the same enqueue / claim / complete / fail behaviour (dedupe keys, delayed retries, stuck-job release). Without `REDIS_URL` the PostgreSQL queue from 4.11 is used.

## Evals (5.10)

`services/ai/evals/golden/knowledge/` holds a sample business's documents and 20 questions with the section that answers each. `python -m evals.run_retrieval` reports recall@k and MRR per chunking strategy (and per embedding provider), and with a key, faithfulness of answers judged against the excerpts.
