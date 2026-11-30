import { describe, it, expect } from "vitest";
import { z } from "zod";
import {
  MAX_MARKDOWN_BYTES,
  MAX_PIPELINE_CHARS,
  MAX_PIPELINE_STAGES,
  MAX_REPLACEMENT_BYTES,
  MAX_RESPONSE_BYTES,
  parseDocumentInput,
  parseDocumentTool,
  patchNodeInput,
  runPipelineInput,
  runPipelineTool,
  sentBytes,
  serializeResponse,
  utf8Bytes,
  verifyAuditInput,
  verifyAuditTool,
} from "../src/tools.js";
import { SPEC_FIXTURE } from "./fixtures.js";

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

describe("markdown byte limit", () => {
  it("accepts a 204800-byte document at the schema and in the handler", async () => {
    const markdown = asciiDoc(MAX_MARKDOWN_BYTES);
    expect(utf8Bytes(markdown)).toBe(204_800);
    expect(parseSchema.safeParse({ markdown }).success).toBe(true);
    expect(verifySchema.safeParse({ markdown }).success).toBe(true);
    // Spec.Audit flags every paragraph of this document, so its response is over the 1 MiB cap once the
    // structured copy is counted (682560 bytes of text, 1272234 bytes sent). The markdown gate still passes.
    const run = await runPipelineTool({ markdown, pipeline: "Spec.Audit" });
    if (run.isError) {
      expect((run.payload as { error: string }).error).toMatch(/^Response would be \d+ bytes\. The limit is 1048576 bytes\./);
    }
  }, HEAVY_TEST_MS);

  it("rejects a 204801-byte document at the schema with the documented message", () => {
    const markdown = asciiDoc(MAX_MARKDOWN_BYTES + 1);
    const message = "markdown is 204801 bytes. The limit is 204800 bytes (200 KB).";
    expect(schemaMessage(parseSchema.safeParse({ markdown }))).toBe(message);
    expect(schemaMessage(verifySchema.safeParse({ markdown }))).toBe(message);
    expect(schemaMessage(runSchema.safeParse({ markdown, pipeline: "Spec.Audit" }))).toBe(message);
  });

  it("rejects an oversized document in the handler too, with the same message", async () => {
    const markdown = asciiDoc(MAX_MARKDOWN_BYTES + 1);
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
    expect(payload).toEqual(
      expect.objectContaining({
        error: "Pipeline has 11 stages. The limit is 10 per call. Split it into two calls.",
        mutated: false,
        logBody: "",
        affectedCoordinates: [],
      }),
    );
    expect("updatedMarkdown" in (payload as object)).toBe(false);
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

  it("lets a response of exactly the limit through, and refuses one byte less", async () => {
    const input = { markdown: SPEC_FIXTURE, pipeline: "Spec.Audit", includeTree: true };
    const full = await runPipelineTool(input);
    const bytes = sentBytes(full);

    expect((await runPipelineTool(input, { maxResponseBytes: bytes })).isError).toBe(false);
    expect((await runPipelineTool(input, { maxResponseBytes: bytes - 1 })).isError).toBe(true);
  });

  it("counts the structured copy: a text block that fits alone is still refused", async () => {
    const input = { markdown: SPEC_FIXTURE, pipeline: "Spec.Audit", includeTree: true };
    const full = await runPipelineTool(input);
    const textBytes = utf8Bytes(serializeResponse(full.payload));
    const structuredBytes = utf8Bytes(JSON.stringify(full.payload));

    expect(sentBytes(full)).toBe(textBytes + structuredBytes);
    expect((await runPipelineTool(input, { maxResponseBytes: textBytes })).isError).toBe(true);
  });

  it("refuses a real includeTree response over 1 MiB and reports its true size", async () => {
    const markdown = specDoc(MAX_MARKDOWN_BYTES);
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

  it("refuses a parse_document response over 1 MiB, because the whole tree is the response", () => {
    const result = parseDocumentTool({ markdown: specDoc(MAX_MARKDOWN_BYTES) });
    expect(result.isError).toBe(true);
    expect((result.payload as { error: string }).error).toMatch(
      /^Response would be \d+ bytes\. The limit is 1048576 bytes\. Shorten the document\.$/,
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
    expect(verifySchema.safeParse({ markdown: asciiDoc(MAX_MARKDOWN_BYTES + 1) }).success).toBe(false);
  });
});
