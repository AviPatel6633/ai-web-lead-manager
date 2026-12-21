// The MCP server (9.5), driven by a real MCP client over an in-memory transport.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runMigrations } from "../../src/db/migrations.js";
import type { Pool } from "../../src/db/pool.js";
import { createMcpServer } from "../../src/mcp/server.js";
import { freshDatabase, type TestDatabase } from "./helpers.js";

let db: TestDatabase;
let pool: Pool;
let orgA: string;
let orgB: string;
let leadA: string;
let convA: string;

beforeAll(async () => {
  db = await freshDatabase("mcp");
  pool = db.pool;
  await runMigrations(pool);
  orgA = (await pool.query("insert into organizations (name, slug) values ('Alpha', 'alpha') returning id")).rows[0].id;
  orgB = (await pool.query("insert into organizations (name, slug) values ('Beta', 'beta') returning id")).rows[0].id;
  for (const [org, name, score] of [[orgA, "Asha", 85], [orgA, "Ravi", 30], [orgB, "Secret", 99]] as const) {
    const c = await pool.query("insert into conversations (org_id) values ($1) returning id", [org]);
    await pool.query("insert into messages (conversation_id, role, content, tokens) values ($1, 'user', 'I need a shop', 4)", [c.rows[0].id]);
    const l = await pool.query("insert into leads (conversation_id, name, need, score) values ($1, $2, 'online shop', $3) returning id", [c.rows[0].id, name, score]);
    if (name === "Asha") {
      leadA = l.rows[0].id;
      convA = c.rows[0].id;
    }
  }
});
afterAll(async () => {
  await db.drop();
});

async function connect(orgId: string) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createMcpServer(pool, orgId).connect(serverSide);
  const client = new Client({ name: "test", version: "1" });
  await client.connect(clientSide);
  return client;
}

const json = (r: any) => JSON.parse(r.content[0].text);

describe("MCP server (9.5)", () => {
  it("lists read-only tools", async () => {
    const client = await connect(orgA);
    const tools = (await client.listTools()).tools;
    expect(tools.map((t) => t.name).sort()).toEqual(["get_conversation", "get_lead", "lead_stats", "search_leads"]);
    expect(tools.every((t) => t.annotations?.readOnlyHint)).toBe(true);
  });

  it("searches, reads a lead and its chat, only in its organization", async () => {
    const client = await connect(orgA);
    const hot = json(await client.callTool({ name: "search_leads", arguments: { min_score: 60 } }));
    expect(hot.leads.map((l: any) => l.name)).toEqual(["Asha"]);
    const all = json(await client.callTool({ name: "search_leads", arguments: { query: "shop" } }));
    expect(all.leads.map((l: any) => l.name).sort()).toEqual(["Asha", "Ravi"]);
    expect(json(await client.callTool({ name: "get_lead", arguments: { lead_id: leadA } })).name).toBe("Asha");
    expect(json(await client.callTool({ name: "get_conversation", arguments: { conversation_id: convA } })).messages).toHaveLength(1);
    const stats = json(await client.callTool({ name: "lead_stats", arguments: { days: 30 } }));
    expect(stats).toMatchObject({ leads: 2, qualified: 1 });

    const other = await connect(orgB);
    const missing = await other.callTool({ name: "get_lead", arguments: { lead_id: leadA } });
    expect(missing.isError).toBe(true);
  });

  it("serves leads as resources", async () => {
    const client = await connect(orgA);
    const list = await client.listResources();
    expect(list.resources.map((r) => r.name).sort()).toEqual(["Asha (score 85)", "Ravi (score 30)"]);
    const read = await client.readResource({ uri: `lead://${leadA}` });
    expect(JSON.parse(String((read.contents[0] as any).text)).name).toBe("Asha");
  });

  it("rejects bad input and a missing organization", async () => {
    const client = await connect(orgA);
    const bad = await client.callTool({ name: "search_leads", arguments: { min_score: 500 } });
    expect(bad.isError).toBe(true);
    expect(() => createMcpServer(pool, "")).toThrow(/MCP_ORG_ID/);
  });
});
