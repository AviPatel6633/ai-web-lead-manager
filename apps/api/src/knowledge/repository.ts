// Documents and chunks in PostgreSQL + pgvector (Phase 5).
import type { Pool, PoolClient } from "../db/pool.js";

type Db = Pool | PoolClient;

export interface DocumentRow {
  id: string;
  title: string;
  filename: string;
  source_type: string;
  status: "pending" | "processing" | "ready" | "failed";
  error: string | null;
  chunk_strategy: string;
  chunk_count: number;
  created_at: Date;
}

export interface ChunkHit {
  id: string;
  document_id: string;
  title: string;
  heading: string | null;
  content: string;
  score: number;
}

// pgvector takes a vector as text: '[0.1,0.2,...]'.
export function toVector(v: number[]): string {
  return `[${v.join(",")}]`;
}

// Returns the document id, and whether it is new (same bytes = same document).
export async function createDocument(
  db: Db,
  d: { orgId: string; filename: string; sourceType: string; storagePath: string; contentHash: string; strategy: string },
): Promise<{ id: string; created: boolean }> {
  const res = await db.query<{ id: string; created: boolean }>(
    `insert into documents (org_id, filename, title, source_type, storage_path, content_hash, chunk_strategy)
     values ($6, $1, $1, $2, $3, $4, $5)
     on conflict (org_id, content_hash) do update set updated_at = documents.updated_at
     returning id, (xmax = 0) as created`,
    [d.filename, d.sourceType, d.storagePath, d.contentHash, d.strategy, d.orgId],
  );
  return res.rows[0]!;
}

export async function getDocument(db: Db, id: string) {
  const res = await db.query<DocumentRow & { storage_path: string; org_id: string }>(
    "select * from documents where id = $1",
    [id],
  );
  return res.rows[0] ?? null;
}

export async function listDocuments(db: Db, orgId: string): Promise<DocumentRow[]> {
  const res = await db.query<DocumentRow>(
    `select id, title, filename, source_type, status, error, chunk_strategy, chunk_count, created_at
     from documents where org_id = $1 order by created_at desc`,
    [orgId],
  );
  return res.rows;
}

export async function setDocumentStatus(db: Db, id: string, status: DocumentRow["status"], error: string | null = null) {
  await db.query("update documents set status = $2, error = $3, updated_at = now() where id = $1", [id, status, error]);
}

export interface NewChunk {
  ord: number;
  heading: string | null;
  content: string;
  tokens: number;
  embedding: number[];
}

// Replaces a document's chunks (re-ingesting is safe). Run inside a transaction.
export async function replaceChunks(db: Db, documentId: string, title: string, chunks: NewChunk[]): Promise<void> {
  await db.query("delete from chunks where document_id = $1", [documentId]);
  for (const c of chunks) {
    await db.query(
      `insert into chunks (document_id, ord, heading, content, tokens, embedding)
       values ($1, $2, $3, $4, $5, $6::vector)`,
      [documentId, c.ord, c.heading, c.content, c.tokens, toVector(c.embedding)],
    );
  }
  await db.query(
    "update documents set title = $2, chunk_count = $3, status = 'ready', error = null, updated_at = now() where id = $1",
    [documentId, title, chunks.length],
  );
}

// 7.4: every search is for one organization; retrieval never crosses tenants.
export async function hasKnowledge(db: Db, orgId: string): Promise<boolean> {
  const res = await db.query("select 1 from chunks where org_id = $1 limit 1", [orgId]);
  return (res.rowCount ?? 0) > 0;
}

// 5.6: nearest chunks by cosine distance (`<=>`), using the HNSW index.
export async function vectorSearch(db: Db, orgId: string, embedding: number[], k: number): Promise<ChunkHit[]> {
  const res = await db.query<ChunkHit>(
    `select c.id::text, c.document_id, d.title, c.heading, c.content,
            1 - (c.embedding <=> $1::vector) as score
     from chunks c join documents d on d.id = c.document_id
     where d.status = 'ready' and c.org_id = $3
     order by c.embedding <=> $1::vector
     limit $2`,
    [toVector(embedding), k, orgId],
  );
  return res.rows;
}

// 5.7: keyword search with PostgreSQL full text (exact words, names, codes).
export async function keywordSearch(db: Db, orgId: string, query: string, k: number): Promise<ChunkHit[]> {
  const res = await db.query<ChunkHit>(
    `select c.id::text, c.document_id, d.title, c.heading, c.content,
            ts_rank(c.tsv, q) as score
     from chunks c join documents d on d.id = c.document_id,
          websearch_to_tsquery('simple', $1) q
     where d.status = 'ready' and c.tsv @@ q and c.org_id = $3
     order by score desc
     limit $2`,
    [query, k, orgId],
  );
  return res.rows;
}
