#!/usr/bin/env node
/**
 * Augeron stdio MCP server entry point. stdout carries the JSON-RPC stream, so all diagnostics go to stderr.
 * The server is built in ./server.ts, and the tool logic lives in ./tools.ts so it can be tested without
 * starting the stdio transport.
 */
import { serveStdio, StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { createServer } from "./server.js";

/**
 * serveStdio, unlike a hand-wired McpServer.connect(StdioServerTransport), negotiates both protocol revisions the
 * server supports, 2025-11-25 and 2026-07-28. A 2025-era connection is served as before.
 *
 * serveStdio returns a handle with no startup promise, and it calls transport.start() itself. This subclass memoizes
 * start(), so the entry point can await the same promise that serveStdio uses. A failed start then rejects main().
 */
class AwaitableStdioTransport extends StdioServerTransport {
  private starting: Promise<void> | undefined;

  override start(): Promise<void> {
    this.starting ??= super.start();
    return this.starting;
  }
}

async function main(): Promise<void> {
  const transport = new AwaitableStdioTransport();
  serveStdio(() => createServer(), { transport });
  await transport.start();
  console.error("augeron MCP server ready on stdio");
}

main().catch((error: unknown) => {
  console.error("augeron MCP server failed to start:", error);
  process.exit(1);
});
