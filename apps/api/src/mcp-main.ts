// `npm run mcp`: the MCP server over stdio (9.5), for Claude Desktop, Claude
// Code or any MCP client on a computer that can reach the database.
// MCP_ORG_ID picks the organization; nothing else is visible.
//
// Example (Claude Code):
//   claude mcp add lead-manager -e MCP_ORG_ID=<org id> -- npm --prefix /path/to/apps/api run -s mcp
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { loadConfig, loadEnvFile } from "./config.js";
import { createPool } from "./db/pool.js";
import { createMcpServer } from "./mcp/server.js";

// stdout carries the protocol, so every log line goes to stderr.
console.log = console.error;
loadEnvFile();
const db = createPool(loadConfig().databaseUrl);
const server = createMcpServer(db, process.env.MCP_ORG_ID ?? "");
await server.connect(new StdioServerTransport());
console.error("Lead manager MCP server ready on stdio");
