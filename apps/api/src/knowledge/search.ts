// Hybrid search (5.6-5.8): vector + keyword, merged by reciprocal rank fusion,
// then reranked. The query embedding and the rerank come from services/ai.
import { traceHeaders, withSpan } from "../telemetry/tracing.js";
import type { Config } from "../config.js";
import type { Pool } from "../db/pool.js";
import type { CallUsage } from "../chat/repository.js";
import { keywordSearch, vectorSearch, type ChunkHit } from "./repository.js";

export interface SearchDeps {
  config: Config;
  db: Pool;
  fetch: typeof fetch;
}

export interface SearchResult {
  chunks: ChunkHit[];
  usage: CallUsage[];
  // The query's embedding: 10.2 reuses it to look up the FAQ answer cache.
  vector?: number[];
}

const CANDIDATES = 20;

// Score = sum over lists of 1 / (60 + rank): an item ranked well in both wins.
export function reciprocalRankFusion(lists: ChunkHit[][], k = 60): ChunkHit[] {
  const scores = new Map<string, { hit: ChunkHit; score: number }>();
  for (const list of lists) {
    list.forEach((hit, i) => {
      const entry = scores.get(hit.id) ?? { hit, score: 0 };
      entry.score += 1 / (k + i + 1);
      scores.set(hit.id, entry);
    });
  }
  return [...scores.values()].sort((a, b) => b.score - a.score).map((e) => ({ ...e.hit, score: e.score }));
}

async function ai(deps: SearchDeps, path: string, body: unknown): Promise<any> {
  const res = await deps.fetch(`${deps.config.aiServiceUrl}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...traceHeaders() },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`AI service ${path} returned ${res.status}`);
  return res.json();
}

export function hybridSearch(deps: SearchDeps, orgId: string, query: string, k = 5): Promise<SearchResult> {
  return withSpan("knowledge search", { "org.id": orgId, "search.k": k }, async (span) => {
    const result = await searchOnce(deps, orgId, query, k);
    span.setAttribute("search.results", result.chunks.length);
    return result;
  });
}

async function searchOnce(deps: SearchDeps, orgId: string, query: string, k: number): Promise<SearchResult> {
  const usage: CallUsage[] = [];
  const embedded = await ai(deps, "/embed", { texts: [query], input_type: "query" });
  usage.push(...(embedded.usage ?? []));
  const [byVector, byKeyword] = await Promise.all([
    vectorSearch(deps.db, orgId, embedded.vectors[0], CANDIDATES),
    keywordSearch(deps.db, orgId, query, CANDIDATES),
  ]);
  const fused = reciprocalRankFusion([byVector, byKeyword]).slice(0, CANDIDATES);
  const vector = embedded.vectors[0] as number[];
  if (fused.length <= 1) return { chunks: fused.slice(0, k), usage, vector };
  const reranked = await ai(deps, "/rerank", { query, documents: fused.map((c) => c.content), top_k: k });
  usage.push(...(reranked.usage ?? []));
  const chunks = (reranked.results as Array<{ index: number; score: number }>)
    .filter((r) => fused[r.index])
    .map((r) => ({ ...fused[r.index]!, score: r.score }));
  return { chunks, usage, vector };
}
