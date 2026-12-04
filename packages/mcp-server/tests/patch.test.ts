import { describe, it, expect } from "vitest";
import { z } from "zod";
import {
  applyFlags,
  checkCoordinateBijection,
  computeAuditFlags,
  flattenNodes,
  parseAuditConfig,
  parseDocument,
  patchNode,
  serializeTree,
} from "@augeron/core";
import { PATCH_NODE_DESCRIPTION, listFlags, patchNodeInput, patchNodeTool } from "../src/tools.js";
import { SPEC_FIXTURE } from "./fixtures.js";

const patchSchema = z.object(patchNodeInput);

/** §1.2a in the fixture: "Personal data retention MUST stay under 30 days." */
const PARAGRAPH = "§1.2a";
const NEW_PARAGRAPH = "Personal data retention MUST stay under 30 days after account closure. Closure cuts storage cost by 40%.";
/** §1.2 in the fixture: "## Retention". */
const HEADING = "§1.2";

/** Core's patchNode on the fixture. This is the reference the MCP tool must match. */
function corePatch(coord: string, replacement: string) {
  return patchNode(parseDocument(SPEC_FIXTURE), coord, replacement);
}

describe("augeron_patch_node on a paragraph", () => {
  it("replaces the paragraph and returns the updated markdown, affected coordinates, and flags", () => {
    const { payload, isError } = patchNodeTool({ markdown: SPEC_FIXTURE, coord: PARAGRAPH, replacement: NEW_PARAGRAPH });
    expect(isError).toBe(false);
    expect(Object.keys(payload as object).sort()).toEqual(["affectedCoordinates", "flags", "updatedMarkdown"]);

    const result = payload as { updatedMarkdown: string; affectedCoordinates: string[]; flags: unknown[] };
    expect(result.updatedMarkdown.split("\n\n")).toContain(NEW_PARAGRAPH);
    expect(result.updatedMarkdown.split("\n\n")).not.toContain("Personal data retention MUST stay under 30 days.");
    expect(result.affectedCoordinates).toContain(PARAGRAPH);
    expect(Array.isArray(result.flags)).toBe(true);
  });

  it("matches core's patchNode: the same markdown, affected coordinates, and flags", () => {
    const core = corePatch(PARAGRAPH, NEW_PARAGRAPH);
    if (!core.ok) throw new Error(`core refused the reference patch: ${core.error}`);

    const { payload } = patchNodeTool({ markdown: SPEC_FIXTURE, coord: PARAGRAPH, replacement: NEW_PARAGRAPH });
    const result = payload as { updatedMarkdown: string; affectedCoordinates: string[]; flags: unknown };
    expect(result.updatedMarkdown).toBe(`${serializeTree(core.tree)}\n`);
    expect(result.affectedCoordinates).toEqual([...core.affectedCoordinates]);
    expect(result.flags).toEqual(listFlags(core.tree));
  });

  it("re-parsing and re-auditing the returned markdown gives core's patched tree, node for node", () => {
    const core = corePatch(PARAGRAPH, NEW_PARAGRAPH);
    if (!core.ok) throw new Error(`core refused the reference patch: ${core.error}`);

    const { payload } = patchNodeTool({ markdown: SPEC_FIXTURE, coord: PARAGRAPH, replacement: NEW_PARAGRAPH });
    const { updatedMarkdown } = payload as { updatedMarkdown: string };
    const parsed = parseDocument(updatedMarkdown);
    const reparsed = applyFlags(parsed, computeAuditFlags(parsed));
    expect(flattenNodes(reparsed)).toEqual(flattenNodes(core.tree));
    expect(reparsed.indexByCoord).toEqual(core.tree.indexByCoord);
  });

  it("keeps INV-2 on the returned markdown: one unique coordinate per node, and indexByCoord maps back", () => {
    const { payload } = patchNodeTool({ markdown: SPEC_FIXTURE, coord: PARAGRAPH, replacement: NEW_PARAGRAPH });
    const { updatedMarkdown } = payload as { updatedMarkdown: string };
    const reparsed = parseDocument(updatedMarkdown);
    const coordinates = flattenNodes(reparsed).map((node) => node.coordinate);
    expect(new Set(coordinates).size).toBe(coordinates.length);
    expect(Object.keys(reparsed.indexByCoord)).toHaveLength(coordinates.length);
    expect(checkCoordinateBijection(reparsed).ok).toBe(true);
  });

  it("re-audits: a patch that creates a contradiction reports the node on the other side too", () => {
    // §1.3a says 90 days and contradicts §1.2a (30 days). Changing it to 60 days keeps a contradiction, now with both nodes flagged.
    const { payload, isError } = patchNodeTool({
      markdown: SPEC_FIXTURE,
      coord: "§1.3a",
      replacement: "The team MUST keep personal data retention at 60 days.",
    });
    expect(isError).toBe(false);
    const result = payload as { affectedCoordinates: string[]; flags: { coordinate: string; type: string; relatedCoordinate?: string }[] };
    expect(result.affectedCoordinates).toEqual(expect.arrayContaining(["§1.2a", "§1.3a"]));
    expect(result.flags).toContainEqual(expect.objectContaining({ coordinate: "§1.2a", type: "CONTRADICTION", relatedCoordinate: "§1.3a" }));
  });

  it("re-audits: a patch that resolves a contradiction leaves no CONTRADICTION flag", () => {
    // Changing §1.3a to 30 days agrees with §1.2a, so the re-audit finds no contradiction.
    const { payload, isError } = patchNodeTool({
      markdown: SPEC_FIXTURE,
      coord: "§1.3a",
      replacement: "The team MUST keep personal data retention at 30 days.",
    });
    expect(isError).toBe(false);
    const result = payload as { affectedCoordinates: string[]; flags: { type: string }[] };
    expect(result.affectedCoordinates).toContain("§1.3a");
    expect(result.flags.some((flag) => flag.type === "CONTRADICTION")).toBe(false);
  });
});

describe("augeron_patch_node on a heading", () => {
  it("replaces a heading with a heading", () => {
    const replacement = "## Retention policy";
    const { payload, isError } = patchNodeTool({ markdown: SPEC_FIXTURE, coord: HEADING, replacement });
    expect(isError).toBe(false);
    const { updatedMarkdown } = payload as { updatedMarkdown: string };
    expect(updatedMarkdown.split("\n")).toContain("## Retention policy");
    expect(updatedMarkdown.split("\n")).not.toContain("## Retention");
  });

  it("refuses a heading replaced by a paragraph, and returns isError with core's message", () => {
    const core = corePatch(HEADING, "A paragraph instead.");
    if (core.ok) throw new Error("core accepted a heading replaced by a paragraph");

    const { payload, isError } = patchNodeTool({ markdown: SPEC_FIXTURE, coord: HEADING, replacement: "A paragraph instead." });
    expect(isError).toBe(true);
    expect(payload).toEqual({ error: core.error });
  });

  it("refuses a paragraph replaced by a heading, with core's message", () => {
    const core = corePatch(PARAGRAPH, "## A heading instead");
    if (core.ok) throw new Error("core accepted a paragraph replaced by a heading");

    const { payload, isError } = patchNodeTool({ markdown: SPEC_FIXTURE, coord: PARAGRAPH, replacement: "## A heading instead" });
    expect(isError).toBe(true);
    expect(payload).toEqual({ error: core.error });
  });
});

describe("augeron_patch_node invalid targets", () => {
  it("returns isError for a coordinate that is not in the document", () => {
    const { payload, isError } = patchNodeTool({ markdown: SPEC_FIXTURE, coord: "§99.9z", replacement: NEW_PARAGRAPH });
    expect(isError).toBe(true);
    expect(payload).toEqual({ error: "§99.9z is not in this document's coordinate index." });
  });

  it("rejects a coordinate without the § sign at the schema, with the same message as the handler", () => {
    const result = patchSchema.safeParse({ markdown: SPEC_FIXTURE, coord: "1.2a", replacement: NEW_PARAGRAPH });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe('coord must be a § address such as §1.2a. Got "1.2a".');

    const handled = patchNodeTool({ markdown: SPEC_FIXTURE, coord: "1.2a", replacement: NEW_PARAGRAPH });
    expect(handled.isError).toBe(true);
    expect(handled.payload).toEqual({ error: 'coord must be a § address such as §1.2a. Got "1.2a".' });
  });

  it("rejects a non-string replacement at the schema", () => {
    expect(patchSchema.safeParse({ markdown: SPEC_FIXTURE, coord: PARAGRAPH, replacement: 42 }).success).toBe(false);
  });
});

describe("augeron_patch_node response size", () => {
  it("returns the documented error, with no payload, when the response exceeds a small limit", () => {
    const { payload, isError } = patchNodeTool(
      { markdown: SPEC_FIXTURE, coord: PARAGRAPH, replacement: NEW_PARAGRAPH },
      { maxResponseBytes: 100 },
    );
    expect(isError).toBe(true);
    expect(Object.keys(payload as object)).toEqual(["error"]);
    expect((payload as { error: string }).error).toMatch(
      /^Response would be \d+ bytes\. The limit is 100 bytes\. Shorten the document or the replacement\.$/,
    );
  });
});

describe("augeron_patch_node flags", () => {
  it("gives each flag coordinate, type, and message, and relatedCoordinate only when the flag has one", () => {
    const { payload } = patchNodeTool({ markdown: SPEC_FIXTURE, coord: PARAGRAPH, replacement: NEW_PARAGRAPH });
    const flags = (payload as { flags: Record<string, unknown>[] }).flags;
    expect(flags.length).toBeGreaterThan(0);
    for (const flag of flags) {
      expect(typeof flag.coordinate).toBe("string");
      expect(typeof flag.type).toBe("string");
      expect(typeof flag.message).toBe("string");
      expect(Object.keys(flag).every((key) => ["coordinate", "type", "message", "relatedCoordinate"].includes(key))).toBe(true);
      if ("relatedCoordinate" in flag) expect(typeof flag.relatedCoordinate).toBe("string");
    }
    // Only some flag types carry relatedCoordinate. UNVERIFIED_CLAIM never does, so its key must be absent.
    const unverified = flags.filter((flag) => flag.type === "UNVERIFIED_CLAIM");
    expect(unverified.length).toBeGreaterThan(0);
    for (const flag of unverified) expect("relatedCoordinate" in flag).toBe(false);
    expect(flags).toContainEqual(expect.objectContaining({ coordinate: "§1.1b", type: "BROKEN_REF", relatedCoordinate: "§9.9z" }));
  });
});


describe("augeron_patch_node description", () => {
  it("states the replacement rule, the re-audit, and the payload", () => {
    expect(PATCH_NODE_DESCRIPTION).toContain("exactly one paragraph, or one heading of the same kind");
    expect(PATCH_NODE_DESCRIPTION).toContain("re-audit");
    expect(PATCH_NODE_DESCRIPTION).toContain("updatedMarkdown");
    expect(PATCH_NODE_DESCRIPTION).toContain("affectedCoordinates");
  });

  it("describes the line-ending rule and the normalizations that remain", () => {
    expect(PATCH_NODE_DESCRIPTION).toContain("CRLF");
    expect(PATCH_NODE_DESCRIPTION).toContain("ends with a newline only when the input did");
    expect(PATCH_NODE_DESCRIPTION).toContain("blank lines");
    expect(PATCH_NODE_DESCRIPTION).toContain("byte-order mark");
  });
});

describe("augeron_patch_node config", () => {
  /** The §1.3a replacement from the re-audit test above. Without a config it creates a CONTRADICTION with §1.2a. */
  const CONTRADICTING = "The team MUST keep personal data retention at 60 days.";
  const raw = { disable: ["CONTRADICTION"] };

  it("applies the config to the re-audit, so a disabled flag type is absent from flags", () => {
    const withoutConfig = patchNodeTool({ markdown: SPEC_FIXTURE, coord: "§1.3a", replacement: CONTRADICTING });
    expect((withoutConfig.payload as { flags: { type: string }[] }).flags.some((flag) => flag.type === "CONTRADICTION")).toBe(true);

    const { payload, isError } = patchNodeTool({ markdown: SPEC_FIXTURE, coord: "§1.3a", replacement: CONTRADICTING, config: raw });
    expect(isError).toBe(false);
    expect((payload as { flags: { type: string }[] }).flags.some((flag) => flag.type === "CONTRADICTION")).toBe(false);
  });

  it("matches core's patchNode with the same config, in updatedMarkdown, affected coordinates, and flags", () => {
    const core = patchNode(parseDocument(SPEC_FIXTURE), "§1.3a", CONTRADICTING, parseAuditConfig(raw).config);
    if (!core.ok) throw new Error(`core refused the reference patch: ${core.error}`);

    const { payload } = patchNodeTool({ markdown: SPEC_FIXTURE, coord: "§1.3a", replacement: CONTRADICTING, config: raw });
    const result = payload as { updatedMarkdown: string; affectedCoordinates: string[]; flags: unknown[] };
    expect(result.updatedMarkdown).toBe(`${serializeTree(core.tree)}\n`);
    expect(result.affectedCoordinates).toEqual([...core.affectedCoordinates]);
    expect(result.flags).toEqual(listFlags(core.tree));
  });

  it("with no config, the result is the same as before the config input existed", () => {
    const plain = patchNodeTool({ markdown: SPEC_FIXTURE, coord: PARAGRAPH, replacement: NEW_PARAGRAPH });
    const explicit = patchNodeTool({ markdown: SPEC_FIXTURE, coord: PARAGRAPH, replacement: NEW_PARAGRAPH, config: undefined });
    expect(explicit).toEqual(plain);
  });

  it("returns isError with each config problem, and the document is not patched", () => {
    const { payload, isError } = patchNodeTool({
      markdown: SPEC_FIXTURE,
      coord: "§1.3a",
      replacement: CONTRADICTING,
      config: { disable: ["NOPE"], bogus: 1 },
    });
    expect(isError).toBe(true);
    expect(payload).toEqual({
      error:
        'config: unknown key "bogus". The keys are disable, disableRules, glossary, and severity.\n' +
        'config: disable[0] "NOPE" is not a flag type. Use one of: UNVERIFIED_CLAIM, CONTRADICTION, AMBIGUOUS_TERM, REQUIREMENT_SMELL, BROKEN_REF.',
    });
  });

  it("accepts the config on the schema, and the description names it and the 64 KiB limit", () => {
    expect(patchSchema.safeParse({ markdown: SPEC_FIXTURE, coord: PARAGRAPH, replacement: NEW_PARAGRAPH, config: raw }).success).toBe(true);
    expect(PATCH_NODE_DESCRIPTION).toContain("config is the client's parsed .augeron.json");
    expect(PATCH_NODE_DESCRIPTION).toContain("64 KiB");
    expect(PATCH_NODE_DESCRIPTION).toContain("includeTree");
  });
});

describe("augeron_patch_node line endings", () => {
  const crlfFixture = SPEC_FIXTURE.replace(/\n/g, "\r\n");
  /** A line feed that is not part of a CRLF. */
  const bareLf = /(?<!\r)\n/;

  it("CRLF input: updatedMarkdown uses CRLF throughout, keeps the final CRLF, and matches core in CRLF", () => {
    const core = corePatch(PARAGRAPH, NEW_PARAGRAPH);
    if (!core.ok) throw new Error(`core refused the reference patch: ${core.error}`);

    const { payload, isError } = patchNodeTool({ markdown: crlfFixture, coord: PARAGRAPH, replacement: NEW_PARAGRAPH });
    expect(isError).toBe(false);
    const { updatedMarkdown } = payload as { updatedMarkdown: string };
    expect(updatedMarkdown).not.toMatch(bareLf);
    expect(updatedMarkdown).toBe(`${serializeTree(core.tree).replace(/\n/g, "\r\n")}\r\n`);
  });

  it("CRLF input: the same edit gives the same flags and affected coordinates as LF input", () => {
    const lf = patchNodeTool({ markdown: SPEC_FIXTURE, coord: PARAGRAPH, replacement: NEW_PARAGRAPH }).payload as {
      affectedCoordinates: string[];
      flags: unknown[];
    };
    const crlf = patchNodeTool({ markdown: crlfFixture, coord: PARAGRAPH, replacement: NEW_PARAGRAPH }).payload as {
      affectedCoordinates: string[];
      flags: unknown[];
    };
    expect(crlf.affectedCoordinates).toEqual(lf.affectedCoordinates);
    expect(crlf.flags).toEqual(lf.flags);
  });

  it("LF input with a final newline keeps one, and writes no CR", () => {
    const { payload } = patchNodeTool({ markdown: SPEC_FIXTURE, coord: PARAGRAPH, replacement: NEW_PARAGRAPH });
    const { updatedMarkdown } = payload as { updatedMarkdown: string };
    expect(updatedMarkdown.endsWith("\n")).toBe(true);
    expect(updatedMarkdown).not.toContain("\r");
  });

  it("LF input without a final newline gets none", () => {
    const markdown = SPEC_FIXTURE.replace(/\n$/, "");
    const { payload } = patchNodeTool({ markdown, coord: PARAGRAPH, replacement: NEW_PARAGRAPH });
    const { updatedMarkdown } = payload as { updatedMarkdown: string };
    expect(updatedMarkdown.endsWith("\n")).toBe(false);
  });

  it("mixed line endings are written as LF", () => {
    const markdown = SPEC_FIXTURE.replace("\n", "\r\n");
    const { payload } = patchNodeTool({ markdown, coord: PARAGRAPH, replacement: NEW_PARAGRAPH });
    const { updatedMarkdown } = payload as { updatedMarkdown: string };
    expect(updatedMarkdown).not.toContain("\r");
  });
});
