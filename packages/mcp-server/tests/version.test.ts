import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { SERVER_VERSION, createServer } from "../src/server.js";

/** The version field of packages/mcp-server/package.json, read the same way the server reads it. */
const packageVersion = (JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string })
  .version;

describe("server version", () => {
  it("SERVER_VERSION is the version field of packages/mcp-server/package.json", () => {
    expect(SERVER_VERSION).toBe(packageVersion);
    expect(packageVersion).toBe("0.1.0");
  });

  describe("reported over MCP", () => {
    let client: Client | undefined;
    let server: ReturnType<typeof createServer> | undefined;

    afterEach(async () => {
      await client?.close();
      await server?.close();
      client = undefined;
      server = undefined;
    });

    it("the initialize result carries the package version", async () => {
      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
      server = createServer();
      await server.connect(serverTransport);
      client = new Client({ name: "augeron-version-test", version: "0.0.0" });
      await client.connect(clientTransport);
      expect(client.getServerVersion()?.version).toBe(packageVersion);
      expect(client.getServerVersion()?.name).toBe("augeron");
    });
  });
});
