import { z } from "zod";
import { flattenNodes, MAX_CONFIG_BYTES, MAX_FILE_BYTES, parseDocument } from "@augeron/core";
import { describe, it, expect } from "vitest";
import {
  MAX_PIPELINE_CHARS,
  MAX_PIPELINE_STAGES,
  MAX_REPLACEMENT_BYTES,
  MAX_RESPONSE_BYTES,
  parseDocumentInput,
  parseDocumentTool,
  patchNodeInput,
  patchNodeTool,
  runPipelineInput,
  runPipelineTool,
  sentBytes,
  serializeResponse,
  utf8Bytes,
  verifyAuditInput,
  verifyAuditTool,
  type ParseDocumentResult,
} from "../src/tools.js";
import { parsedNodesOf, SPEC_FIXTURE } from "./fixtures.js";

const parseSchema = z.object(parseDocumentInput);
const runSchema = z.object(runPipelineInput);
const patchSchema = z.object(patchNodeInput);
const verifySchema = z.object(verifyAuditInput);

/** The first schema issue message, or undefined when the value passes. */
function schemaMessage(result: { success: boolean; error?: z.ZodError }): string | undefined {
  return result.success ? undefined : result.error?.issues[0]?.message;
}

/** Tests that run the audit over a document near the 200 KB limit need more than the 5 s default. */
const HEAVY_TEST_MS = 60_000;

/** ASCII Markdown of exactly `bytes` bytes. ASCII keeps characters and bytes equal. */
function asciiDoc(bytes: number): string {
  const unit = "## Section requirements\n\nThe system SHALL keep latency under 50 ms for cached reads.\n\n";
  let text = "";
  while (text.length < bytes) text += unit;
  return text.slice(0, bytes);
}

/** A spec-like document of about `bytes` bytes, with headings, modal sentences, and numbers. */
function specDoc(bytes: number): string {
  let text = "";
  for (let section = 1; text.length < bytes; section += 1) {
    text += `## Section ${section} requirements\n\n`;
    for (let i = 0; i < 10; i += 1) {
      text += `The system SHALL keep latency under ${40 + i} ms for request ${section}-${i}, and retention MUST stay under 30 days.\n\n`;
    }
  }
  return text.slice(0, bytes);
}

/** Plain prose of `bytes` bytes: paragraphs of about `paraBytes` bytes, separated by blank lines. No headings. */
function proseDoc(bytes: number, paraBytes: number): string {
  let text = "";
  for (let i = 0; text.length < bytes; i += 1) {
    let para = `Entry ${i} records a cached value. `;
    while (para.length < paraBytes) para += "It is kept until it expires. ";
    text += `${para.slice(0, paraBytes).trimEnd()}.\n\n`;
  }
  return text.slice(0, bytes);
}

/** A headings-heavy document of `bytes` bytes: a short heading and one short paragraph per section. */
function headingsDoc(bytes: number): string {
  let text = "";
  for (let i = 1; text.length < bytes; i += 1) {
    text += `## Topic ${i}\n\nShort body for topic ${i}.\n\n`;
  }
  return text.slice(0, bytes);
}

/** A flag-dense requirements document of `bytes` bytes. Each paragraph raises REQUIREMENT_SMELL and AMBIGUOUS_TERM flags. */
function denseDoc(bytes: number): string {
  const unit = "## Req\n\nThe system shall respond quickly and/or log the event, etc., as appropriate for the operator.\n\n";
  let text = "";
  while (text.length < bytes) text += unit;
  return text.slice(0, bytes);
}

describe("markdown byte limit", () => {
  it("accepts a 204800-byte document at the schema and in the handler", async () => {
    const markdown = asciiDoc(MAX_FILE_BYTES);
    expect(utf8Bytes(markdown)).toBe(204_800);
    expect(parseSchema.safeParse({ markdown }).success).toBe(true);
    expect(verifySchema.safeParse({ markdown }).success).toBe(true);
    const run = await runPipelineTool({ markdown, pipeline: "Spec.Audit" });
    expect(run.isError).toBe(false);
  }, HEAVY_TEST_MS);

  it("rejects a 204801-byte document at the schema with the documented message", () => {
    const markdown = asciiDoc(MAX_FILE_BYTES + 1);
    const message = "markdown is 204801 bytes. The limit is 204800 bytes (200 KB).";
    expect(schemaMessage(parseSchema.safeParse({ markdown }))).toBe(message);
    expect(schemaMessage(verifySchema.safeParse({ markdown }))).toBe(message);
    expect(schemaMessage(runSchema.safeParse({ markdown, pipeline: "Spec.Audit" }))).toBe(message);
  });

  it("rejects an oversized document in the handler too, with the same message", async () => {
    const markdown = asciiDoc(MAX_FILE_BYTES + 1);
    const message = "markdown is 204801 bytes. The limit is 204800 bytes (200 KB).";
    const parsed = parseDocumentTool({ markdown });
    const verified = verifyAuditTool({ markdown });
    const ran = await runPipelineTool({ markdown, pipeline: "Spec.Audit" });
    for (const result of [parsed, verified, ran]) {
      expect(result.isError).toBe(true);
      expect(result.payload).toEqual({ error: message });
    }
  });

  it("counts UTF-8 bytes, not characters: 102400 two-byte characters fit, 102401 do not", () => {
    const fits = "é".repeat(102_400);
    expect(fits.length).toBe(102_400);
    expect(utf8Bytes(fits)).toBe(204_800);
    expect(parseSchema.safeParse({ markdown: fits }).success).toBe(true);

    const over = "é".repeat(102_401);
    expect(schemaMessage(parseSchema.safeParse({ markdown: over }))).toBe(
      "markdown is 204802 bytes. The limit is 204800 bytes (200 KB).",
    );
  });
});

describe("pipeline limits", () => {
  it("accepts a 2000-character pipeline line and rejects 2001 characters at the schema", () => {
    const line = "Spec.Audit".padEnd(MAX_PIPELINE_CHARS, " ");
    expect(line.length).toBe(2_000);
    expect(runSchema.safeParse({ markdown: SPEC_FIXTURE, pipeline: line }).success).toBe(true);
    expect(runSchema.safeParse({ markdown: SPEC_FIXTURE, pipeline: line + " " }).success).toBe(false);
  });

  it("runs a 10-stage pipeline", async () => {
    const pipeline = Array.from({ length: MAX_PIPELINE_STAGES }, () => "Spec.Audit").join(" -> ");
    const { payload, isError } = await runPipelineTool({ markdown: SPEC_FIXTURE, pipeline });
    const logBody = (payload as { logBody: string }).logBody;
    expect(isError).toBe(false);
    expect(logBody.split("### Spec.Audit").length - 1).toBe(10);
  });

  it("refuses an 11-stage pipeline before any stage runs", async () => {
    const pipeline = Array.from({ length: MAX_PIPELINE_STAGES + 1 }, () => "Spec.Tighten").join(" -> ");
    const { payload, isError } = await runPipelineTool({ markdown: SPEC_FIXTURE, pipeline, includeTree: true });
    expect(isError).toBe(true);
    expect(payload).toEqual({
      error: "Pipeline has 11 stages. The limit is 10 per call. Split it into two calls.",
    });
  });
});

describe("response size limit", () => {
  it("has the documented default of 1048576 bytes", () => {
    expect(MAX_RESPONSE_BYTES).toBe(1_048_576);
  });

  it("returns the documented error when a response exceeds a small limit, and sends no payload", async () => {
    const full = await runPipelineTool({ markdown: SPEC_FIXTURE, pipeline: "Spec.Audit", includeTree: true });
    const bytes = sentBytes(full);

    const limited = await runPipelineTool(
      { markdown: SPEC_FIXTURE, pipeline: "Spec.Audit", includeTree: true },
      { maxResponseBytes: 200 },
    );
    expect(limited.isError).toBe(true);
    expect(Object.keys(limited.payload as object)).toEqual(["error"]);
    expect((limited.payload as { error: string }).error).toBe(
      `Response would be ${bytes} bytes. The limit is 200 bytes. Narrow the pipeline, or leave out includeTree.`,
    );
  });

  it("lets a response of exactly the limit through, and trims one that is one byte over", async () => {
    const input = { markdown: SPEC_FIXTURE, pipeline: "Spec.Audit", includeTree: true };
    const full = await runPipelineTool(input);
    const bytes = sentBytes(full);

    expect((await runPipelineTool(input, { maxResponseBytes: bytes })).isError).toBe(false);
    const trimmed = await runPipelineTool(input, { maxResponseBytes: bytes - 1 });
    expect(trimmed.isError).toBe(false);
    expect(sentBytes(trimmed)).toBeLessThanOrEqual(bytes - 1);
    expect((trimmed.payload as { truncated: boolean }).truncated).toBe(true);
  });

  it("counts the payload once, not once per copy", async () => {
    const input = { markdown: SPEC_FIXTURE, pipeline: "Spec.Audit", includeTree: true };
    const full = await runPipelineTool(input);
    const textBytes = utf8Bytes(serializeResponse(full.payload));
    const structuredBytes = utf8Bytes(JSON.stringify(full.payload));

    expect(sentBytes(full)).toBe(Math.max(textBytes, structuredBytes));
    expect((await runPipelineTool(input, { maxResponseBytes: Math.max(textBytes, structuredBytes) })).isError).toBe(false);
  });

  it("refuses a real includeTree response over 1 MiB and reports its true size", async () => {
    const markdown = specDoc(MAX_FILE_BYTES);
    const lean = await runPipelineTool({ markdown, pipeline: "Spec.Audit" });
    expect(lean.isError).toBe(false);

    const full = await runPipelineTool({ markdown, pipeline: "Spec.Audit", includeTree: true });
    expect(full.isError).toBe(true);
    const message = (full.payload as { error: string }).error;
    const reported = Number(/^Response would be (\d+) bytes\./.exec(message)?.[1]);
    expect(reported).toBeGreaterThan(MAX_RESPONSE_BYTES);
    expect(message).toBe(
      `Response would be ${reported} bytes. The limit is 1048576 bytes. Narrow the pipeline, or leave out includeTree.`,
    );
  }, HEAVY_TEST_MS);

  it("cuts a headings-heavy parse_document response over 1 MiB to the nodes that fit, in document order", () => {
    const markdown = headingsDoc(MAX_FILE_BYTES);
    const result = parseDocumentTool({ markdown });
    expect(result.isError).toBe(false);
    const payload = result.payload as ParseDocumentResult;
    expect(payload.truncated).toBe(true);
    expect(payload.returnedNodes).toBeLessThan(payload.totalNodes);
    expect(sentBytes(result)).toBeLessThanOrEqual(MAX_RESPONSE_BYTES);
    const order = flattenNodes(parseDocument(markdown)).map((node) => node.coordinate);
    const returned = parsedNodesOf(payload.rootNodes).map((node) => node.coordinate);
    expect(returned).toHaveLength(payload.returnedNodes);
    expect(returned).toEqual(order.slice(0, payload.returnedNodes));
  }, HEAVY_TEST_MS);

  it("returns the error when even the first node does not fit, with the size of the whole tree", () => {
    const result = parseDocumentTool({ markdown: SPEC_FIXTURE }, { maxResponseBytes: 50 });
    expect(result.isError).toBe(true);
    expect((result.payload as { error: string }).error).toMatch(
      /^Response would be \d+ bytes\. The limit is 50 bytes\. Shorten the document\.$/,
    );
  });
});

describe("replacement limit", () => {
  it("accepts a 20480-byte replacement and rejects 20481 bytes at the schema", () => {
    const base = { markdown: SPEC_FIXTURE, coord: "§1.2a" };
    expect(patchSchema.safeParse({ ...base, replacement: "a".repeat(MAX_REPLACEMENT_BYTES) }).success).toBe(true);
    expect(
      schemaMessage(patchSchema.safeParse({ ...base, replacement: "a".repeat(MAX_REPLACEMENT_BYTES + 1) })),
    ).toBe("replacement is 20481 bytes. The limit is 20480 bytes (20 KB).");
  });

  it("counts replacement bytes, not characters", () => {
    const replacement = "é".repeat(10_241);
    expect(replacement.length).toBe(10_241);
    expect(utf8Bytes(replacement)).toBe(20_482);
    expect(
      schemaMessage(patchSchema.safeParse({ markdown: SPEC_FIXTURE, coord: "§1.2a", replacement })),
    ).toBe("replacement is 20482 bytes. The limit is 20480 bytes (20 KB).");
  });
});

describe("verify limit", () => {
  it("rejects a document over the byte limit", () => {
    expect(verifySchema.safeParse({ markdown: asciiDoc(MAX_FILE_BYTES + 1) }).success).toBe(false);
  });
});

describe("parse_document at 200 KB", () => {
  it("returns a 204800-byte prose document whole, with no error and under 1 MiB", () => {
    // 40-byte paragraphs: 4,784 nodes, the densest prose case.
    const markdown = proseDoc(MAX_FILE_BYTES, 40);
    expect(utf8Bytes(markdown)).toBe(MAX_FILE_BYTES);
    const result = parseDocumentTool({ markdown });
    expect(result.isError).toBe(false);
    const payload = result.payload as ParseDocumentResult;
    expect(payload.truncated).toBe(false);
    expect(payload.returnedNodes).toBe(payload.totalNodes);
    expect(parsedNodesOf(payload.rootNodes)).toHaveLength(payload.totalNodes);
    expect(sentBytes(result)).toBeLessThan(MAX_RESPONSE_BYTES);
  }, HEAVY_TEST_MS);

  it("keeps every flag of every node on a flag-dense 200 KB document, with no truncation", () => {
    const markdown = denseDoc(MAX_FILE_BYTES);
    const result = parseDocumentTool({ markdown });
    expect(result.isError).toBe(false);
    const payload = result.payload as ParseDocumentResult;
    expect(payload.truncated).toBe(false);
    const expected = flattenNodes(parseDocument(markdown));
    const returned = parsedNodesOf(payload.rootNodes);
    expect(returned.map((node) => node.flags)).toEqual(expected.map((node) => node.flags));
    expect(returned.map((node) => node.coordinate)).toEqual(expected.map((node) => node.coordinate));
  }, HEAVY_TEST_MS);
});

describe("Spec.Audit at 200 KB", () => {
  it("returns a successful concise result for a flag-dense document: the top 25 findings, and no cap cut", async () => {
    const run = await runPipelineTool({ markdown: denseDoc(MAX_FILE_BYTES), pipeline: "Spec.Audit", response_format: "concise" });
    expect(run.isError).toBe(false);
    const payload = run.payload as {
      totalFlags: number;
      returnedFlags: number;
      truncated: boolean;
      limitedToTopFindings: boolean;
      topFindingsLimit: number;
      topFindings: unknown[];
    };
    expect(payload.totalFlags).toBeGreaterThan(payload.returnedFlags);
    expect(payload.returnedFlags).toBe(payload.topFindings.length);
    expect(payload.topFindingsLimit).toBe(25);
    expect(payload.limitedToTopFindings).toBe(true);
    // The 25-finding limit is not a cap cut. The summary is far under 1 MiB, so truncated stays false.
    expect(payload.truncated).toBe(false);
    expect(sentBytes(run)).toBeLessThanOrEqual(MAX_RESPONSE_BYTES);
  }, HEAVY_TEST_MS);

  it("returns a successful detailed result with the first flags that fit, and reports the cut", async () => {
    const markdown = denseDoc(MAX_FILE_BYTES);
    const input = { markdown, pipeline: "Spec.Audit", response_format: "detailed" as const };
    const run = await runPipelineTool(input);
    expect(run.isError).toBe(false);
    const payload = run.payload as { totalFlags: number; returnedFlags: number; truncated: boolean; flags: unknown[] };
    expect(payload.truncated).toBe(true);
    expect(payload.totalFlags).toBeGreaterThan(payload.returnedFlags);
    expect(payload.flags).toHaveLength(payload.returnedFlags);
    expect(sentBytes(run)).toBeLessThanOrEqual(MAX_RESPONSE_BYTES);

    const everything = await runPipelineTool(input, { maxResponseBytes: Number.MAX_SAFE_INTEGER });
    const all = (everything.payload as { flags: unknown[] }).flags;
    expect(payload.flags).toEqual(all.slice(0, payload.returnedFlags));
  }, HEAVY_TEST_MS);

  it("cuts the log text when no flag fits under the cap, and says so in the log", async () => {
    const input = { markdown: denseDoc(MAX_FILE_BYTES), pipeline: "Spec.Audit", response_format: "detailed" as const };
    const everything = await runPipelineTool(input, { maxResponseBytes: Number.MAX_SAFE_INTEGER });
    const logBytes = utf8Bytes((everything.payload as { logBody: string }).logBody);
    const limit = Math.floor(logBytes / 2);

    const run = await runPipelineTool(input, { maxResponseBytes: limit });
    expect(run.isError).toBe(false);
    const payload = run.payload as { logBody: string; returnedFlags: number; truncated: boolean };
    expect(payload.returnedFlags).toBe(0);
    expect(payload.truncated).toBe(true);
    expect(payload.logBody).toContain("Log cut to fit the 1 MiB response cap");
    expect(sentBytes(run)).toBeLessThanOrEqual(limit);
  }, HEAVY_TEST_MS);
});

describe("serializeResponse", () => {
  it("writes compact JSON with no indentation", () => {
    expect(serializeResponse({ a: [1, 2] })).toBe('{"a":[1,2]}');
  });
});

/**
 * A config whose serialized JSON is exactly `bytes` bytes. The glossary term is padded with "a". The empty term in the
 * probe is 17 bytes of JSON, so the padding is bytes - 17.
 */
function configOfBytes(bytes: number): unknown {
  const probe = JSON.stringify({ glossary: [""] });
  return { glossary: ["a".repeat(bytes - utf8Bytes(probe))] };
}

describe("config size limit", () => {
  const over = (bytes: number) => `config is ${bytes} bytes. The limit is 65536 bytes (64 KiB).`;

  it("has the 64 KiB default shared with the CLI and VS Code", () => {
    expect(MAX_CONFIG_BYTES).toBe(65_536);
  });

  it("accepts a config of exactly 64 KiB serialized, and refuses one byte more, on every tool that takes a config", async () => {
    const exact = configOfBytes(MAX_CONFIG_BYTES);
    expect(utf8Bytes(JSON.stringify(exact))).toBe(MAX_CONFIG_BYTES);
    const markdown = SPEC_FIXTURE;

    expect(verifyAuditTool({ markdown, config: exact }).isError).toBe(false);
    const runExact = await runPipelineTool({ markdown, pipeline: "Spec.Audit", config: exact });
    expect(runExact.isError).toBe(false);
    expect(patchNodeTool({ markdown, coord: "§1.2a", replacement: "A paragraph.", config: exact }).isError).toBe(false);

    const tooBig = configOfBytes(MAX_CONFIG_BYTES + 1);
    const verify = verifyAuditTool({ markdown, config: tooBig });
    expect(verify.isError).toBe(true);
    expect(verify.payload).toEqual({ error: over(MAX_CONFIG_BYTES + 1) });
    expect(patchNodeTool({ markdown, coord: "§1.2a", replacement: "A paragraph.", config: tooBig })).toEqual({
      payload: { error: over(MAX_CONFIG_BYTES + 1) },
      isError: true,
    });
  });

  it("refuses an oversized config from augeron_run_pipeline before any stage runs", async () => {
    const tooBig = configOfBytes(MAX_CONFIG_BYTES + 1);
    const { payload, isError } = await runPipelineTool({
      markdown: SPEC_FIXTURE,
      pipeline: "Spec.Tighten",
      includeTree: true,
      config: tooBig,
    });
    expect(isError).toBe(true);
    expect(payload).toEqual({ error: over(MAX_CONFIG_BYTES + 1) });
  });

  it("measures the config by its serialized bytes, so multi-byte characters count as their encoded size", () => {
    // Each "é" is two UTF-8 bytes, so 32,768 of them serialize to more than 64 KiB.
    const config = { glossary: ["é".repeat(32_768)] };
    const bytes = utf8Bytes(JSON.stringify(config));
    expect(bytes).toBeGreaterThan(MAX_CONFIG_BYTES);
    expect(verifyAuditTool({ markdown: SPEC_FIXTURE, config }).payload).toEqual({ error: over(bytes) });
  });
});

