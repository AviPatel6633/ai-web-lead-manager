// The MCP server (9.5): leads and conversations for an AI assistant such as
// Claude Desktop or Claude Code, through the Model Context Protocol.
//
// One server serves one organization, and every read runs under row-level
// security for it (Phase 7), so a connected assistant can't see another
// business's data. It is read-only on purpose: anything that changes data or
// reaches a visitor goes through the dashboard, where a person approves it.
import { McpServer, ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { funnel } from "../analytics/queries.js";
import { likePattern } from "../db/like.js";
import type { Pool } from "../db/pool.js";
import { withTenant } from "../db/tenant.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const asText = (data: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(data, null, 1) }] });
const notFound = (what: string) => ({ content: [{ type: "text" as const, text: `${what} not found` }], isError: true });

export function createMcpServer(db: Pool, orgId: string): McpServer {
  if (!UUID.test(orgId)) throw new Error("The MCP server needs an organization id (MCP_ORG_ID)");
  const server = new McpServer({ name: "ai-web-lead-manager", version: "0.1.0" });
  const inOrg = <T>(fn: Parameters<typeof withTenant<T>>[2]) => withTenant(db, orgId, fn);

  server.registerTool(
    "search_leads",
    {
      title: "Search leads",
      description: "Find this business's leads by status, minimum score (60+ is qualified), creation date or words in name, company, email or need. Newest first.",
      inputSchema: {
        status: z.enum(["new", "contacted", "won", "lost"]).optional(),
        min_score: z.number().int().min(0).max(100).optional(),
        since: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("YYYY-MM-DD"),
        query: z.string().max(100).optional(),
        limit: z.number().int().min(1).max(50).default(10),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ status, min_score, since, query, limit }) => {
      const rows = await inOrg((c) =>
        c.query(
          `select l.id, l.conversation_id, l.name, l.company, l.email, l.phone, l.need, l.budget, l.timeline,
                  l.intent, l.score, l.status, l.summary, l.created_at
           from leads l
           where ($1::text is null or l.status = $1)
             and ($2::int is null or l.score >= $2)
             and ($3::date is null or l.created_at >= $3::date)
             and ($4::text is null or l.name ilike $4 or l.company ilike $4 or l.email ilike $4 or l.need ilike $4)
           order by l.created_at desc limit $5`,
          [status ?? null, min_score ?? null, since ?? null, query ? likePattern(query) : null, limit],
        ),
      );
      return asText({ leads: rows.rows });
    },
  );

  server.registerTool(
    "get_lead",
    {
      title: "Get a lead",
      description: "One lead with its fields, score reasons, summary, the visitor's own words for each field, and the team's notes.",
      inputSchema: { lead_id: z.string().regex(UUID) },
      annotations: { readOnlyHint: true },
    },
    async ({ lead_id }) => {
      const row = await inOrg((c) =>
        c.query(
          `select id, conversation_id, name, company, email, phone, need, budget, timeline, intent, score, score_reasons,
                  summary, source_quotes, status, notes, feedback, created_at from leads where id = $1`,
          [lead_id],
        ),
      );
      return row.rows[0] ? asText(row.rows[0]) : notFound("Lead");
    },
  );

  server.registerTool(
    "get_conversation",
    {
      title: "Get a conversation",
      description: "The chat between a website visitor and the assistant, oldest message first.",
      inputSchema: { conversation_id: z.string().regex(UUID) },
      annotations: { readOnlyHint: true },
    },
    async ({ conversation_id }) => {
      const rows = await inOrg((c) =>
        c.query("select role, content, created_at from messages where conversation_id = $1 order by id limit 200", [conversation_id]),
      );
      return rows.rows.length ? asText({ conversation_id, messages: rows.rows }) : notFound("Conversation");
    },
  );

  server.registerTool(
    "lead_stats",
    {
      title: "Lead funnel",
      description: "Chats, engaged chats, leads, qualified leads, contacted and won, for the last N days.",
      inputSchema: { days: z.number().int().min(1).max(365).default(30) },
      annotations: { readOnlyHint: true },
    },
    async ({ days }) => asText({ days, ...(await inOrg((c) => funnel(c, days))) }),
  );

  // The same data as resources an assistant can attach: lead://<id>.
  server.registerResource(
    "lead",
    new ResourceTemplate("lead://{id}", {
      list: async () => {
        const rows = await inOrg((c) => c.query<{ id: string; name: string | null; score: number }>(
          "select id, name, score from leads order by created_at desc limit 50",
        ));
        return {
          resources: rows.rows.map((r) => ({ uri: `lead://${r.id}`, name: `${r.name ?? "Unknown visitor"} (score ${r.score})`, mimeType: "application/json" })),
        };
      },
    }),
    { title: "Lead", description: "A lead with its fields and summary", mimeType: "application/json" },
    async (uri, { id }) => {
      const leadId = String(id);
      const row = UUID.test(leadId)
        ? await inOrg((c) => c.query("select id, name, company, email, need, budget, timeline, score, status, summary from leads where id = $1", [leadId]))
        : { rows: [] };
      return { contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify(row.rows[0] ?? null) }] };
    },
  );

  return server;
}
