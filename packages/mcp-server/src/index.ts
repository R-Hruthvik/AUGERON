#!/usr/bin/env node
/**
 * Augeron stdio MCP server entry point. stdout carries the JSON-RPC stream, so all diagnostics go to stderr.
 * The server is built in ./server.ts, and the tool logic lives in ./tools.ts so it can be tested without
 * starting the stdio transport.
 */
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { createServer } from "./server.js";

/**
 * serveStdio, unlike a hand-wired McpServer.connect(StdioServerTransport), negotiates both protocol revisions the
 * server supports, 2025-11-25 and 2026-07-28. A 2025-era connection is served as before.
 */
async function main(): Promise<void> {
  serveStdio(() => createServer());
  console.error("augeron MCP server ready on stdio");
}

main().catch((error: unknown) => {
  console.error("augeron MCP server failed to start:", error);
  process.exit(1);
});
