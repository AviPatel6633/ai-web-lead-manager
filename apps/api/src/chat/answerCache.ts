// 10.2 FAQ answer cache. Many chats open with the same question ("Do you
// deliver to Surat?", "What does a website cost?"). When a new chat opens with
// a question asked before, in the same words or close in meaning, the earlier
// answer is sent again with no LLM call: no cost, and the reply comes at once.
//
// Only a chat's first question is cached: later answers depend on what the
// visitor said before. Questions with contact details are never cached, and an
// answer the guardrails flagged is never stored. Answers expire after
// ANSWER_CACHE_DAYS, and go at once when the business's documents or profile
// change (triggers in migration 010).
import type { Db } from "../db/pool.js";
import { toVector } from "../knowledge/repository.js";
import { redact } from "../security/redact.js";

export interface CacheKey {
  orgId: string;
  websiteId: string | null;
  promptVersion: string | null;
}

export interface CachedAnswer {
  id: string;
  reply: string;
  citations: string[];
  // "exact" (same words) or the cosine similarity of the closest earlier question.
  match: "exact" | number;
}

const MAX_QUESTION = 300;

// Lower case, single spaces, no punctuation at either end.
export function normalizeQuestion(text: string): string {
  return text
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[\s"'¿¡.,!?;:()-]+|[\s"'.,!?;:()-]+$/g, "");
}

// A question worth caching: short, and with nothing personal in it.
export function cacheableQuestion(text: string): boolean {
  const norm = normalizeQuestion(text);
  if (norm.length < 3 || text.length > MAX_QUESTION) return false;
  if (text.startsWith("[Attached file:")) return false;
  return redact(text) === text;
}

export async function findAnswer(
  db: Db,
  key: CacheKey,
  question: string,
  vector: number[] | null,
  minSimilarity: number,
): Promise<CachedAnswer | null> {
  const scope = `org_id = $1 and website_id is not distinct from $2 and prompt_version is not distinct from $3
                 and expires_at > now()`;
  const params = [key.orgId, key.websiteId, key.promptVersion];
  let hit: CachedAnswer | null = null;
  const exact = await db.query<{ id: string; reply: string; citations: string[] }>(
    `select id, reply, citations from answer_cache where ${scope} and question_norm = $4
     order by created_at desc limit 1`,
    [...params, normalizeQuestion(question)],
  );
  if (exact.rows[0]) hit = { ...exact.rows[0], match: "exact" };
  else if (vector) {
    const near = await db.query<{ id: string; reply: string; citations: string[]; similarity: number }>(
      `select id, reply, citations, 1 - (embedding <=> $4::vector) as similarity
       from answer_cache where ${scope} and embedding is not null
       order by embedding <=> $4::vector limit 1`,
      [...params, toVector(vector)],
    );
    const row = near.rows[0];
    if (row && Number(row.similarity) >= minSimilarity) {
      hit = { id: row.id, reply: row.reply, citations: row.citations, match: Number(row.similarity) };
    }
  }
  if (hit) await db.query("update answer_cache set hits = hits + 1, last_hit_at = now() where id = $1", [hit.id]);
  return hit;
}

export async function saveAnswer(
  db: Db,
  key: CacheKey,
  question: string,
  vector: number[] | null,
  reply: string,
  citations: string[],
  days: number,
): Promise<void> {
  await db.query(
    `insert into answer_cache (org_id, website_id, prompt_version, question, question_norm, embedding, reply, citations, expires_at)
     values ($1, $2, $3, $4, $5, $6::vector, $7, $8, now() + make_interval(days => $9))`,
    [
      key.orgId, key.websiteId, key.promptVersion, question, normalizeQuestion(question),
      vector ? toVector(vector) : null, reply, JSON.stringify(citations), days,
    ],
  );
}
