import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import type { CallToolResult } from "@modelcontextprotocol/client";
import {
  buildResponse,
  parseDocumentResultSchema,
  patchNodeResultSchema,
  projectViewSpecResultSchema,
  runPipelineResultSchema,
  runPipelineTool,
  serializeResponse,
  verifyAuditResultSchema,
} from "../src/tools.js";
import { createServer } from "../src/server.js";
import { SPEC_FIXTURE } from "./fixtures.js";

const TOOL_NAMES = [
  "augeron_parse_document",
  "augeron_project_viewspec",
  "augeron_run_pipeline",
  "augeron_patch_node",
  "augeron_verify_audit",
];

let client: Client;

beforeAll(async () => {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await createServer().connect(serverTransport);
  client = new Client({ name: "augeron-tests", version: "0.0.0" });
  await client.connect(clientTransport);
});

afterAll(async () => {
  await client.close();
});

/** The text of the first content block. Every tool returns one text block. */
function textOf(result: { content?: unknown }): string {
  const [block] = (result.content ?? []) as { type: string; text?: string }[];
  if (block?.type !== "text" || block.text === undefined) throw new Error("Expected a text content block.");
  return block.text;
}

function call(name: string, args: Record<string, unknown>): Promise<CallToolResult> {
  return client.callTool({ name, arguments: args }) as Promise<CallToolResult>;
}

describe("tool annotations", () => {
  it("lists the five tools", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual([...TOOL_NAMES].sort());
  });

  it.each(TOOL_NAMES)("%s has the four hints and a short title", async (name) => {
    const { tools } = await client.listTools();
    const tool = tools.find((candidate) => candidate.name === name);
    expect(tool?.annotations).toEqual({
      title: expect.any(String),
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    });
    expect(tool?.annotations?.title?.length).toBeGreaterThan(0);
  });

  it.each(TOOL_NAMES)("%s advertises an output schema", async (name) => {
    const { tools } = await client.listTools();
    expect(tools.find((candidate) => candidate.name === name)?.outputSchema).toMatchObject({ type: "object" });
  });
});

describe("structuredContent on success", () => {
  const successes: {
    label: string;
    name: string;
    args: Record<string, unknown>;
    schema: { safeParse(value: unknown): { success: boolean } };
  }[] = [
    { label: "parse", name: "augeron_parse_document", args: { markdown: SPEC_FIXTURE }, schema: parseDocumentResultSchema },
    {
      label: "project h",
      name: "augeron_project_viewspec",
      args: { markdown: SPEC_FIXTURE, viewSpec: "h" },
      schema: projectViewSpecResultSchema,
    },
    {
      label: "Spec.Audit",
      name: "augeron_run_pipeline",
      args: { markdown: SPEC_FIXTURE, pipeline: "Spec.Audit" },
      schema: runPipelineResultSchema,
    },
    {
      label: "Spec.Tighten with includeTree",
      name: "augeron_run_pipeline",
      args: { markdown: SPEC_FIXTURE, pipeline: "Spec.Tighten", includeTree: true },
      schema: runPipelineResultSchema,
    },
    {
      label: "patch",
      name: "augeron_patch_node",
      args: { markdown: SPEC_FIXTURE, coord: "§1.2a", replacement: "Personal data is kept for 30 days." },
      schema: patchNodeResultSchema,
    },
    { label: "verify", name: "augeron_verify_audit", args: { markdown: SPEC_FIXTURE }, schema: verifyAuditResultSchema },
  ];

  for (const { label, name, args, schema } of successes) {
    it(`${label}: structuredContent is deep-equal to the text block and matches the output schema`, async () => {
      const result = await call(name, args);
      expect(result.isError).toBeFalsy();
      expect(result.structuredContent).toStrictEqual(JSON.parse(textOf(result)));
      expect(schema.safeParse(result.structuredContent).success).toBe(true);
    });
  }
});

describe("errors", () => {
  it("an argument that fails the input schema is isError with no structuredContent", async () => {
    const result = await call("augeron_project_viewspec", { markdown: SPEC_FIXTURE, viewSpec: "z" });
    expect(result.isError).toBe(true);
    expect(result).not.toHaveProperty("structuredContent");
    expect(textOf(result)).toContain("Input validation error");
  });

  it("a stage error from run_pipeline is isError with no structuredContent, and sends only the error", async () => {
    const result = await call("augeron_run_pipeline", { markdown: SPEC_FIXTURE, pipeline: "Spec.Audit -> Bogus.Thing" });
    expect(result.isError).toBe(true);
    expect(result).not.toHaveProperty("structuredContent");
    expect(JSON.parse(textOf(result))).toEqual({ error: "Unknown command: Bogus.Thing" });
  });

  it("a flagged audit from verify_audit is a normal result, not isError", async () => {
    const markdown = "# Spec\n\nSee §9.9z for the rule.\n";
    const result = await call("augeron_verify_audit", { markdown });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({ ok: false, brokenReferences: [expect.anything()] });
  });

  it("a failing stage after a change still sends no structuredContent", async () => {
    const result = await call("augeron_run_pipeline", {
      markdown: SPEC_FIXTURE,
      pipeline: "Spec.Tighten -> View.Spec(z)",
    });
    expect(result.isError).toBe(true);
    expect(result).not.toHaveProperty("structuredContent");
  });

  it("a refused patch is isError with no structuredContent", async () => {
    const result = await call("augeron_patch_node", {
      markdown: SPEC_FIXTURE,
      coord: "§99.9z",
      replacement: "Anything.",
    });
    expect(result.isError).toBe(true);
    expect(result).not.toHaveProperty("structuredContent");
  });

  it("a response over the size cap is isError with no structuredContent", async () => {
    const result = await runPipelineTool(
      { markdown: SPEC_FIXTURE, pipeline: "Spec.Audit", includeTree: true },
      { maxResponseBytes: 200 },
    );
    const response = buildResponse(result);
    expect(response.isError).toBe(true);
    expect(response).not.toHaveProperty("structuredContent");
    expect(textOf(response)).toContain("Response would be");
  });
});

describe("response_format", () => {
  it("documents the option and its default in the input schema", async () => {
    const { tools } = await client.listTools();
    const runPipeline = tools.find((tool) => tool.name === "augeron_run_pipeline");
    expect(runPipeline?.inputSchema.properties?.response_format).toMatchObject({
      enum: ["concise", "detailed"],
      default: "concise",
    });
    expect(runPipeline?.description).toContain("response_format");
  });

  it("concise returns exactly the output of the default call", async () => {
    const args = { markdown: SPEC_FIXTURE, pipeline: "Spec.Audit -> Cite.Verify" };
    const implicit = await call("augeron_run_pipeline", args);
    const concise = await call("augeron_run_pipeline", { ...args, response_format: "concise" });

    expect(textOf(concise)).toBe(textOf(implicit));
    expect(concise.structuredContent).toStrictEqual(implicit.structuredContent);
    // The handler's own output, computed directly, is the payload the default call returned before this change.
    const direct = await runPipelineTool(args);
    expect(textOf(concise)).toBe(serializeResponse(direct.payload));
  });

  it("detailed returns the same lean payload, with no tree unless includeTree is set", async () => {
    const args = { markdown: SPEC_FIXTURE, pipeline: "Spec.Audit" };
    const concise = await call("augeron_run_pipeline", { ...args, response_format: "concise" });
    const detailed = await call("augeron_run_pipeline", { ...args, response_format: "detailed" });

    expect(textOf(detailed)).toBe(textOf(concise));
    expect(detailed.structuredContent).toStrictEqual(concise.structuredContent);
    expect(detailed.structuredContent).not.toHaveProperty("updatedTree");
  });
});
