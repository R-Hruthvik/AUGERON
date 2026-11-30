#!/usr/bin/env node
/**
 * Augeron stdio MCP server entry point. stdout carries the JSON-RPC stream, so all diagnostics go to stderr.
 * The server is built in ./server.ts, and the tool logic lives in ./tools.ts so it can be tested without
 * starting the stdio transport.
 */
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer } from "./server.js";

async function main(): Promise<void> {
  const server = createServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("augeron MCP server ready on stdio");
}

main().catch((error: unknown) => {
  console.error("augeron MCP server failed to start:", error);
  process.exit(1);
});
