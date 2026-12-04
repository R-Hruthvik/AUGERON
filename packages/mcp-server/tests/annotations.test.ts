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
      label: "Spec.Audit detailed",
      name: "augeron_run_pipeline",
      args: { markdown: SPEC_FIXTURE, pipeline: "Spec.Audit", response_format: "detailed" },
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
      default: "detailed",
    });
    expect(runPipeline?.description).toContain("response_format");
  });

  it("the default call returns exactly the detailed payload, with the flags array", async () => {
    const args = { markdown: SPEC_FIXTURE, pipeline: "Spec.Audit -> Cite.Verify" };
    const implicit = await call("augeron_run_pipeline", args);
    const detailed = await call("augeron_run_pipeline", { ...args, response_format: "detailed" });

    expect(textOf(detailed)).toBe(textOf(implicit));
    expect(detailed.structuredContent).toStrictEqual(implicit.structuredContent);
    expect(implicit.structuredContent).toHaveProperty("flags");
    expect(implicit.structuredContent).not.toHaveProperty("topFindings");
    // The handler called directly with no response_format returns the same detailed payload.
    const direct = await runPipelineTool(args);
    expect(textOf(implicit)).toBe(serializeResponse(direct.payload));
  });

  it("concise returns the counts and top findings, and no flags array", async () => {
    const args = { markdown: SPEC_FIXTURE, pipeline: "Spec.Audit -> Cite.Verify" };
    const concise = await call("augeron_run_pipeline", { ...args, response_format: "concise" });

    expect(concise.structuredContent).toHaveProperty("topFindings");
    expect(concise.structuredContent).toHaveProperty("flagCounts");
    expect(concise.structuredContent).not.toHaveProperty("flags");
  });

  it("detailed returns the flags and no summary, with no tree unless includeTree is set", async () => {
    const args = { markdown: SPEC_FIXTURE, pipeline: "Spec.Audit" };
    const concise = await call("augeron_run_pipeline", { ...args, response_format: "concise" });
    const detailed = await call("augeron_run_pipeline", { ...args, response_format: "detailed" });

    expect(detailed.structuredContent).toHaveProperty("flags");
    expect(detailed.structuredContent).not.toHaveProperty("topFindings");
    expect(detailed.structuredContent).not.toHaveProperty("updatedTree");
    expect(concise.structuredContent).toHaveProperty("topFindings");
    expect(concise.structuredContent).not.toHaveProperty("flags");
    expect(textOf(detailed)).toBe(serializeResponse(detailed.structuredContent));
  });
});

describe("config through the MCP client", () => {
  it("config: augeron_verify_audit applies the config the client sends", async () => {
    const result = await call("augeron_verify_audit", { markdown: SPEC_FIXTURE, config: { disable: ["CONTRADICTION"] } });
    expect(result.isError).toBeFalsy();
    expect((result.structuredContent as { contradictions: unknown[] }).contradictions).toEqual([]);
  });

  it("config: augeron_verify_audit returns isError with the parse message for an invalid config", async () => {
    const result = await call("augeron_verify_audit", { markdown: SPEC_FIXTURE, config: { disable: ["NOPE"] } });
    expect(result.isError).toBe(true);
    expect(JSON.parse(textOf(result)).error).toContain('config: disable[0] "NOPE" is not a flag type.');
  });

  it("config: augeron_patch_node applies the config to its re-audit, and returns isError for a bad config", async () => {
    const args = {
      markdown: SPEC_FIXTURE,
      coord: "§1.3a",
      replacement: "The team MUST keep personal data retention at 60 days.",
    };
    const plain = await call("augeron_patch_node", args);
    expect((plain.structuredContent as { flags: { type: string }[] }).flags.some((flag) => flag.type === "CONTRADICTION")).toBe(true);

    const scoped = await call("augeron_patch_node", { ...args, config: { disable: ["CONTRADICTION"] } });
    expect(scoped.isError).toBeFalsy();
    expect((scoped.structuredContent as { flags: { type: string }[] }).flags.some((flag) => flag.type === "CONTRADICTION")).toBe(false);

    const bad = await call("augeron_patch_node", { ...args, config: { disable: ["NOPE"] } });
    expect(bad.isError).toBe(true);
    expect(bad).not.toHaveProperty("structuredContent");
  });
});
