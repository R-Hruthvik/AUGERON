import { describe, it, expect } from "vitest";
import { z } from "zod";
import {
  BUILTIN_REGISTRY,
  createWorkbenchState,
  flattenNodes,
  parseAuditConfig,
  parseDocument,
  runLine,
  runPipeline,
  serializeTree,
  verifyAudit,
  type AuditConfig,
  type DocNode,
  type DocumentTree,
} from "@augeron/core";
import {
  CONCISE_FLAG_LIMIT,
  PARSE_DOCUMENT_DESCRIPTION,
  PATCH_NODE_DESCRIPTION,
  RUN_PIPELINE_DESCRIPTION,
  VERIFY_AUDIT_DESCRIPTION,
  listFlags,
  patchNodeTool,
  projectViewSpecInput,
  parseDocumentInput,
  parseDocumentTool,
  projectViewSpecTool,
  runPipelineInput,
  runPipelineTool,
  verifyAuditInput,
  verifyAuditTool,
  type ParseDocumentResult,
} from "../src/tools.js";
import { indexFromNodes, parsedNodesOf, SPEC_FIXTURE } from "./fixtures.js";

const runSchema = z.object(runPipelineInput);
const projectSchema = z.object(projectViewSpecInput);
const parseSchema = z.object(parseDocumentInput);

/** The payload keys both response formats share. updatedMarkdown and updatedTree are added only when they apply. */
const SHARED_KEYS = ["affectedCoordinates", "logBody", "logTitle", "mutated", "returnedFlags", "totalFlags", "truncated"];
/** The keys of the concise response: the counts by type, the top findings, and the findings limit they report. */
const CONCISE_KEYS = [...SHARED_KEYS, "flagCounts", "limitedToTopFindings", "topFindings", "topFindingsLimit"].sort();
/** The keys of the detailed response: every flag. */
const DETAILED_KEYS = [...SHARED_KEYS, "flags"].sort();

function nodeAt(tree: DocumentTree, coordinate: string): DocNode {
  const node = flattenNodes(tree).find((candidate) => candidate.coordinate === coordinate);
  if (node === undefined) throw new Error(`No node at ${coordinate} in the fixture.`);
  return node;
}

/** Runs the pipeline through core's runLine, which is the reference behavior for the MCP runner. */
async function referenceRun(markdown: string, line: string) {
  const tree = parseDocument(markdown);
  const state = await runLine(createWorkbenchState(tree), line, BUILTIN_REGISTRY);
  const entry = state.log[state.log.length - 1];
  return { tree: state.history.present, body: entry?.body ?? "", error: entry?.error };
}

/** Core's affectedCoordinates for a line, with the same selection the MCP runner sets for targetCoord. */
async function referenceAffected(line: string, targetCoord?: string): Promise<string[]> {
  const tree = parseDocument(SPEC_FIXTURE);
  const initial = createWorkbenchState(tree);
  const state =
    targetCoord === undefined
      ? initial
      : { ...initial, selectedNodeIds: [nodeAt(tree, targetCoord).id], selectedText: nodeAt(tree, targetCoord).rawText };
  const result = await runPipeline(state, line, BUILTIN_REGISTRY);
  return [...result.affectedCoordinates];
}

async function pipeline(
  pipelineText: string,
  extra: { targetCoord?: string; includeTree?: boolean; response_format?: "concise" | "detailed" } = {},
) {
  // Most assertions below read flags, which only the detailed response carries, so detailed is the default here.
  const result = await runPipelineTool({
    markdown: SPEC_FIXTURE,
    pipeline: pipelineText,
    response_format: "detailed",
    ...extra,
  });
  return { ...result, payload: result.payload as Record<string, unknown> };
}

function coordinatesWithFlag(tree: DocumentTree, types: readonly string[]): string[] {
  return flattenNodes(tree)
    .filter((node) => node.flags.some((flag) => types.includes(flag.type)))
    .map((node) => node.coordinate);
}

describe("augeron_parse_document", () => {
  it("sends no coordinate index, and the map built from each node's coordinate and id matches core's", () => {
    const { payload, isError } = parseDocumentTool({ markdown: SPEC_FIXTURE });
    const result = payload as ParseDocumentResult;
    expect(isError).toBe(false);
    expect("indexByCoord" in result).toBe(false);
    expect(indexFromNodes(result.rootNodes)).toEqual(parseDocument(SPEC_FIXTURE).indexByCoord);
  });

  it("keeps every node field core gives except firstSentence, and sends source as a six-number tuple", () => {
    const { payload } = parseDocumentTool({ markdown: SPEC_FIXTURE });
    const parsed = parsedNodesOf((payload as ParseDocumentResult).rootNodes);
    const expected = flattenNodes(parseDocument(SPEC_FIXTURE));
    expect(parsed).toHaveLength(expected.length);
    for (const [index, node] of parsed.entries()) {
      const want = expected[index];
      if (want === undefined) throw new Error(`core has no node at position ${index}`);
      expect("firstSentence" in node).toBe(false);
      expect({
        id: node.id,
        coordinate: node.coordinate,
        depth: node.depth,
        role: node.role,
        rawText: node.rawText,
        hiddenWordCount: node.hiddenWordCount,
        citations: node.citations,
        flags: node.flags,
        source: node.source,
      }).toEqual({
        id: want.id,
        coordinate: want.coordinate,
        depth: want.depth,
        role: want.role,
        rawText: want.rawText,
        hiddenWordCount: want.hiddenWordCount,
        citations: want.citations,
        flags: want.flags,
        source:
          want.source === undefined
            ? undefined
            : [
                want.source.startLine,
                want.source.startColumn,
                want.source.endLine,
                want.source.endColumn,
                want.source.startOffset,
                want.source.endOffset,
              ],
      });
    }
  });

  it("reports the node counts, with truncated false when the whole tree fits", () => {
    const { payload } = parseDocumentTool({ markdown: SPEC_FIXTURE });
    const result = payload as { truncated: boolean; totalNodes: number; returnedNodes: number };
    expect(result.truncated).toBe(false);
    expect(result.returnedNodes).toBe(result.totalNodes);
  });

  it("rejects non-string markdown", () => {
    expect(parseSchema.safeParse({ markdown: 42 }).success).toBe(false);
  });
});

describe("augeron_project_viewspec", () => {
  it("shows only headings for view h and leaves the source tree unchanged", () => {
    const { payload, isError } = projectViewSpecTool({ markdown: SPEC_FIXTURE, viewSpec: "h" });
    const result = payload as { totalNodeCount: number; visibleNodeCount: number; viewSpec: string };
    expect(isError).toBe(false);
    expect(result.viewSpec).toBe("h");
    expect(result.visibleNodeCount).toBeLessThan(result.totalNodeCount);
    expect(result.totalNodeCount).toBe(flattenNodes(parseDocumentTool({ markdown: SPEC_FIXTURE }).payload as DocumentTree).length);
  });

  it("rejects a view code outside a, h, f, u, r", () => {
    expect(projectSchema.safeParse({ markdown: SPEC_FIXTURE, viewSpec: "z" }).success).toBe(false);
  });
});

describe("augeron_run_pipeline payload shape", () => {
  it("returns the detailed keys by default, with the flags array and no summary", async () => {
    const { payload, isError } = await runPipelineTool({ markdown: SPEC_FIXTURE, pipeline: "Spec.Audit" });
    expect(isError).toBe(false);
    expect(Object.keys(payload as object).sort()).toEqual(DETAILED_KEYS);
  });

  it("returns the detailed keys when response_format is detailed", async () => {
    const { payload } = await pipeline("Spec.Audit");
    expect(Object.keys(payload).sort()).toEqual(DETAILED_KEYS);
  });

  it("adds updatedMarkdown only when the pipeline changed the text", async () => {
    const audit = await pipeline("Spec.Audit");
    expect(audit.payload.mutated).toBe(false);
    expect("updatedMarkdown" in audit.payload).toBe(false);

    const tighten = await pipeline("Spec.Tighten");
    expect(tighten.payload.mutated).toBe(true);
    expect(Object.keys(tighten.payload).sort()).toEqual([...DETAILED_KEYS, "updatedMarkdown"].sort());
    expect(tighten.payload.updatedMarkdown).toBe(`${serializeTree((await referenceRun(SPEC_FIXTURE, "Spec.Tighten")).tree)}\n`);
  });

  it("adds updatedTree only when includeTree is true", async () => {
    const lean = await pipeline("Spec.Audit");
    const full = await pipeline("Spec.Audit", { includeTree: true });
    expect(Object.keys(full.payload).sort()).toEqual([...DETAILED_KEYS, "updatedTree"].sort());
    expect(full.payload.logBody).toBe(lean.payload.logBody);
    expect(full.payload.affectedCoordinates).toEqual(lean.payload.affectedCoordinates);
    expect(full.payload.flags).toEqual(lean.payload.flags);
    expect(full.payload.mutated).toBe(lean.payload.mutated);
  });

  it("adds every optional key on a mutating run with includeTree", async () => {
    const { payload } = await pipeline("Spec.Tighten", { includeTree: true });
    expect(Object.keys(payload).sort()).toEqual([...DETAILED_KEYS, "updatedMarkdown", "updatedTree"].sort());
  });

  it("returns a lean payload well under the size of the includeTree payload", async () => {
    const compact = JSON.stringify((await pipeline("Spec.Audit")).payload);
    const full = JSON.stringify((await pipeline("Spec.Audit", { includeTree: true })).payload);
    expect(compact.length).toBeLessThan(full.length / 2);
  });

  it("returns only the error when a stage fails, with no flags or text", async () => {
    const { payload, isError } = await pipeline("Spec.Tighten -> View.Spec(z)");
    expect(isError).toBe(true);
    expect(payload).toEqual({ error: 'View.Spec expects one of a, h, f, u, r. Got "z".' });
  });

  it("accepts includeTree only as a boolean", () => {
    expect(runSchema.safeParse({ markdown: SPEC_FIXTURE, pipeline: "Spec.Audit", includeTree: "yes" }).success).toBe(false);
    expect(runSchema.safeParse({ markdown: SPEC_FIXTURE, pipeline: "Spec.Audit", includeTree: true }).success).toBe(true);
  });
});

describe("augeron_run_pipeline flags", () => {
  it("lists every flag on every node of the resulting tree, in document order", async () => {
    const { payload } = await pipeline("Spec.Audit", { includeTree: true });
    const tree = payload.updatedTree as DocumentTree;
    const expected = flattenNodes(tree).flatMap((node) =>
      node.flags.map((flag) => ({
        coordinate: node.coordinate,
        type: flag.type,
        message: flag.message,
        ...(flag.relatedCoordinate !== undefined ? { relatedCoordinate: flag.relatedCoordinate } : {}),
      })),
    );
    expect(payload.flags).toEqual(expected);
  });

  it("includes parse-time flags even when no audit command runs", async () => {
    const { payload } = await pipeline("View.Spec(u)");
    expect(payload.flags).toContainEqual(expect.objectContaining({ coordinate: "§1.1b", type: "BROKEN_REF" }));
  });

  it("gives a CONTRADICTION flag a relatedCoordinate and omits the key on flags that have none", async () => {
    const { payload } = await pipeline("Spec.Audit");
    const flags = payload.flags as { type: string; relatedCoordinate?: string }[];
    const contradiction = flags.find((flag) => flag.type === "CONTRADICTION");
    expect(contradiction?.relatedCoordinate).toEqual(expect.any(String));
    const unverified = flags.find((flag) => flag.type === "UNVERIFIED_CLAIM");
    expect(unverified !== undefined && "relatedCoordinate" in unverified).toBe(false);
  });
});

describe("augeron_run_pipeline matches core runLine", () => {
  const lines = [
    "Spec.Audit",
    "Spec.Audit -> Outline.ExtractTasks",
    "Cite.Verify",
    "Spec.Tighten",
    "System.Export",
    "View.Spec(u)",
    "Doc.InjectFlaw -> Spec.Audit",
    "Spec.Tighten -> View.Spec(z)",
  ];

  for (const line of lines) {
    it(`agrees with runLine on "${line}"`, async () => {
      const ours = await pipeline(line, { includeTree: true });
      const reference = await referenceRun(SPEC_FIXTURE, line);
      if (reference.error !== undefined) {
        expect(ours.payload).toEqual({ error: reference.error });
        expect(ours.isError).toBe(true);
        return;
      }
      expect(ours.payload.logBody).toBe(reference.body);
      expect(ours.payload.error).toBeUndefined();
      expect(ours.payload.updatedTree).toEqual(reference.tree);
    });
  }
});

describe("augeron_run_pipeline affectedCoordinates", () => {
  it("returns the nodes Cite.Verify flags, not every node in the log text", async () => {
    const { payload } = await pipeline("Cite.Verify");
    // §1.1a, §1.2a, and §1.3a are requirement sentences with a number, so they are targets and not UNVERIFIED_CLAIM.
    // §1.1b, §1.3b, and §1.3c have BROKEN_REF.
    expect(payload.affectedCoordinates).toEqual(["§1.1b", "§1.3b", "§1.3c"]);
    const tree = (await pipeline("Cite.Verify", { includeTree: true })).payload.updatedTree as DocumentTree;
    expect(payload.affectedCoordinates).toEqual(coordinatesWithFlag(tree, ["BROKEN_REF", "UNVERIFIED_CLAIM"]));
  });

  it("returns no coordinates for System.Export even though its log lists every anchor", async () => {
    const { payload } = await pipeline("System.Export");
    expect(payload.logBody).toContain("<!-- §1.1a -->");
    expect(payload.affectedCoordinates).toEqual([]);
  });

  it("deduplicates across stages and keeps first-seen order", async () => {
    const audit = (await pipeline("Spec.Audit")).payload.affectedCoordinates as string[];
    const verify = (await pipeline("Cite.Verify")).payload.affectedCoordinates as string[];
    const combined = (await pipeline("Spec.Audit -> Cite.Verify")).payload.affectedCoordinates as string[];
    expect(combined).toEqual([...new Set([...audit, ...verify])]);
    expect(new Set(combined).size).toBe(combined.length);
  });

  it("reports the nodes Spec.Tighten changed", async () => {
    const { payload } = await pipeline("Spec.Tighten");
    expect(payload.affectedCoordinates).toEqual(["§1.3b"]);
    expect(payload.mutated).toBe(true);
  });

  const cases: { line: string; targetCoord?: string }[] = [
    { line: "Spec.Audit" },
    { line: "Cite.Verify" },
    { line: "Spec.Audit -> Cite.Verify" },
    { line: "Spec.Tighten" },
    { line: "Spec.Audit", targetCoord: "§1.2a" },
    { line: "Spec.Audit", targetCoord: "§1.3" },
    { line: "Spec.Tighten", targetCoord: "§1.3b" },
  ];
  for (const { line, targetCoord } of cases) {
    it(`matches core runPipeline exactly for "${line}"${targetCoord === undefined ? "" : ` at ${targetCoord}`}`, async () => {
      const ours = await pipeline(line, targetCoord === undefined ? {} : { targetCoord });
      expect(ours.payload.affectedCoordinates).toEqual(await referenceAffected(line, targetCoord));
    });
  }
});

describe("augeron_run_pipeline targetCoord", () => {
  it("scopes Spec.Tighten to the target node", async () => {
    const { payload } = await pipeline("Spec.Tighten", { targetCoord: "§1.3b" });
    expect(payload.affectedCoordinates).toEqual(["§1.3b"]);
    expect(payload.mutated).toBe(true);
  });

  it("scopes Spec.Audit to a paragraph: only that paragraph is reported", async () => {
    const full = await pipeline("Spec.Audit");
    const scoped = await pipeline("Spec.Audit", { targetCoord: "§1.2a" });
    expect(full.payload.affectedCoordinates).toContain("§1.3a");
    expect(scoped.payload.affectedCoordinates).toEqual(["§1.2a"]);
    expect(scoped.payload.logBody).toContain("- §1.2a [CONTRADICTION]");
    expect(scoped.payload.logBody).not.toContain("- §1.3a");
  });

  it("scopes Spec.Audit to a heading, which covers the heading's whole subtree", async () => {
    const tree = parseDocument(SPEC_FIXTURE);
    const subtree = new Set(flattenNodes({ ...tree, rootNodes: [nodeAt(tree, "§1.3")] }).map((node) => node.coordinate));
    const scoped = await pipeline("Spec.Audit", { targetCoord: "§1.3" });
    const affected = scoped.payload.affectedCoordinates as string[];
    expect(affected).toContain("§1.3a");
    expect(affected.every((coordinate) => subtree.has(coordinate))).toBe(true);
    expect(affected).not.toContain("§1.2a");
  });

  it("returns an error result for a coordinate that is not in the document", async () => {
    const { payload, isError } = await pipeline("Spec.Audit", { targetCoord: "§99.9z" });
    expect(isError).toBe(true);
    expect(payload.error).toContain("§99.9z is not in this document's coordinate index");
  });
});

describe("augeron_run_pipeline targetCoord validation", () => {
  const formatMessage = (coord: string) => `coord must be a § address such as §1.2a. Got "${coord}".`;

  for (const coord of ["__proto__", "constructor", "toString", "1.2a", "§1..2"]) {
    it(`refuses "${coord}" with the patch_node format message, before any lookup`, async () => {
      const { payload, isError } = await pipeline("Spec.Audit", { targetCoord: coord });
      expect(isError).toBe(true);
      expect(payload).toEqual({ error: formatMessage(coord) });
    });
  }

  it("refuses a well-formed coordinate that is absent, with the patch_node index message", async () => {
    const { payload, isError } = await pipeline("Spec.Audit", { targetCoord: "§9.9" });
    expect(isError).toBe(true);
    expect(payload).toEqual({ error: "§9.9 is not in this document's coordinate index." });
  });

  it("treats §9.9.9.9.9x as well-formed, since COORDINATE_PATTERN accepts it, so it is refused by the index check", async () => {
    const { payload, isError } = await pipeline("Spec.Audit", { targetCoord: "§9.9.9.9.9x" });
    expect(isError).toBe(true);
    expect(payload).toEqual({ error: "§9.9.9.9.9x is not in this document's coordinate index." });
  });

  it("matches patch_node on the same bad coordinates", async () => {
    for (const coord of ["__proto__", "constructor", "1.2a", "§9.9"]) {
      const patch = patchNodeTool({ markdown: SPEC_FIXTURE, coord, replacement: "A paragraph." });
      const run = await runPipelineTool({ markdown: SPEC_FIXTURE, pipeline: "Spec.Audit", targetCoord: coord });
      expect(run.isError).toBe(true);
      expect(run.payload).toEqual(patch.payload);
    }
  });

  it("rejects a bad targetCoord at the schema, with the same message as the handler", () => {
    const result = runSchema.safeParse({ markdown: SPEC_FIXTURE, pipeline: "Spec.Audit", targetCoord: "__proto__" });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe(formatMessage("__proto__"));
    expect(runSchema.safeParse({ markdown: SPEC_FIXTURE, pipeline: "Spec.Audit", targetCoord: "§1.2a" }).success).toBe(true);
    expect(runSchema.safeParse({ markdown: SPEC_FIXTURE, pipeline: "Spec.Audit" }).success).toBe(true);
  });
});

describe("augeron_run_pipeline invalid input", () => {
  it("rejects an empty pipeline at the schema", () => {
    expect(runSchema.safeParse({ markdown: SPEC_FIXTURE, pipeline: "" }).success).toBe(false);
  });

  it("returns an error for a token that is not a command", async () => {
    const { payload, isError } = await pipeline("not a command");
    expect(isError).toBe(true);
    expect(payload.error).toBe('Not a command token: "not a command"');
  });

  it("returns an error for an unknown command", async () => {
    const { payload, isError } = await pipeline("Bogus.Thing");
    expect(isError).toBe(true);
    expect(payload.error).toBe("Unknown command: Bogus.Thing");
  });

  it("validates every stage before running any of them", async () => {
    const { payload, isError } = await pipeline("Spec.Tighten -> Bogus.Thing", { includeTree: true });
    expect(isError).toBe(true);
    expect(payload).toEqual({ error: "Unknown command: Bogus.Thing" });
  });

  it("rejects browser history commands", async () => {
    const { payload, isError } = await pipeline("System.Undo");
    expect(isError).toBe(true);
    expect(payload.error).toContain("System.Undo is not available in augeron_run_pipeline");
  });

  it("returns the error from a failing stage and no payload", async () => {
    const { payload, isError } = await pipeline("Spec.Tighten -> View.Spec(z)");
    expect(isError).toBe(true);
    expect(payload).toEqual({ error: 'View.Spec expects one of a, h, f, u, r. Got "z".' });
  });
});

describe("augeron_run_pipeline tool description", () => {
  const serverTokens = [...BUILTIN_REGISTRY.values()]
    .filter((entry) => entry.control === undefined && !entry.needsWorkbench)
    .map((entry) => entry.token);

  it("lists every command that runs in this server, taken from the registry", () => {
    for (const token of serverTokens) {
      expect(RUN_PIPELINE_DESCRIPTION).toContain(token);
    }
  });

  it("lists the Outline commands, including the argument of Outline.Move", () => {
    expect(RUN_PIPELINE_DESCRIPTION).toContain("Outline.Promote");
    expect(RUN_PIPELINE_DESCRIPTION).toContain("Outline.Demote");
    expect(RUN_PIPELINE_DESCRIPTION).toContain("Outline.Move(§x)");
  });

  it("names the history commands as unavailable", () => {
    expect(RUN_PIPELINE_DESCRIPTION).toContain("System.Undo, System.Redo, System.ClearLog");
  });

  it("describes the lean payload, the includeTree option, and the limits", () => {
    expect(RUN_PIPELINE_DESCRIPTION).toContain("updatedMarkdown is added only when mutated is true");
    expect(RUN_PIPELINE_DESCRIPTION).toContain("includeTree: true");
    expect(RUN_PIPELINE_DESCRIPTION).toContain("at most 10 stages");
    expect(RUN_PIPELINE_DESCRIPTION).toContain("200 KB");
  });

  it("says that a selected heading covers its subtree", () => {
    expect(RUN_PIPELINE_DESCRIPTION).toContain("A selected heading covers its whole subtree");
  });

  it("says the cap applies to the larger of the two copies, and no longer says it counts both", () => {
    expect(RUN_PIPELINE_DESCRIPTION).toContain("the larger of the two copies");
    expect(RUN_PIPELINE_DESCRIPTION).not.toContain("counts both the text block and the structured copy");
  });

  it("documents both response_format shapes", () => {
    expect(RUN_PIPELINE_DESCRIPTION).toContain("flagCounts");
    expect(RUN_PIPELINE_DESCRIPTION).toContain("topFindings");
    expect(RUN_PIPELINE_DESCRIPTION).toContain("truncated");
  });

  it("says the concise findings limit is not a truncation, and that truncated is set only by the cap", () => {
    expect(RUN_PIPELINE_DESCRIPTION).toContain("limitedToTopFindings");
    expect(RUN_PIPELINE_DESCRIPTION).toContain("limitedToTopFindings is not a truncation");
    expect(RUN_PIPELINE_DESCRIPTION).toContain("truncated is true only when the 1 MiB cap cut something");
  });

  it("states which commands honor targetCoord", () => {
    const description = runPipelineInput.targetCoord.description ?? "";
    expect(description).toContain("Honored by: ");
    expect(description).toContain("Spec.Audit");
    expect(description).toContain("Cite.Verify");
    expect(description).toContain("Outline.ExtractTasks");
    expect(description).not.toContain("View.Spec");
  });

  it("points the patch tool at the replacement rule", () => {
    expect(PATCH_NODE_DESCRIPTION).toContain("exactly one paragraph, or one heading of the same kind");
  });
});

describe("augeron_run_pipeline response_format", () => {
  const TYPE_RANK = ["CONTRADICTION", "BROKEN_REF", "REQUIREMENT_SMELL", "AMBIGUOUS_TERM", "UNVERIFIED_CLAIM"];

  it("concise returns counts by type, totalFlags, and the top findings, and no flags array", async () => {
    const { payload, isError } = await runPipelineTool({
      markdown: SPEC_FIXTURE,
      pipeline: "Spec.Audit",
      response_format: "concise",
    });
    const result = payload as {
      totalFlags: number;
      returnedFlags: number;
      truncated: boolean;
      flagCounts: Record<string, number>;
      topFindings: { type: string }[];
      flags?: unknown;
    };
    expect(isError).toBe(false);
    expect(result.flags).toBeUndefined();
    expect(result.totalFlags).toBeGreaterThan(0);
    expect(result.totalFlags).toBeLessThanOrEqual(25);
    expect(result.returnedFlags).toBe(result.topFindings.length);
    expect(result.truncated).toBe(false);
    expect(Object.values(result.flagCounts).reduce((sum, count) => sum + count, 0)).toBe(result.totalFlags);
    expect(Object.keys(result.flagCounts)).toEqual(TYPE_RANK);
  });

  it("concise lists the top findings in type order, CONTRADICTION first", async () => {
    const { payload } = await runPipelineTool({ markdown: SPEC_FIXTURE, pipeline: "Spec.Audit", response_format: "concise" });
    const types = (payload as { topFindings: { type: string }[] }).topFindings.map((flag) => TYPE_RANK.indexOf(flag.type));
    expect(types).toEqual([...types].sort((a, b) => a - b));
    expect((payload as { topFindings: { type: string }[] }).topFindings[0]?.type).toBe("CONTRADICTION");
  });

  it("detailed returns every flag and no summary, with returnedFlags equal to totalFlags", async () => {
    const { payload } = await runPipelineTool({ markdown: SPEC_FIXTURE, pipeline: "Spec.Audit", response_format: "detailed" });
    const result = payload as { totalFlags: number; returnedFlags: number; truncated: boolean; flags: unknown[]; flagCounts?: unknown; topFindings?: unknown };
    expect(result.flags.length).toBe(result.totalFlags);
    expect(result.returnedFlags).toBe(result.totalFlags);
    expect(result.truncated).toBe(false);
    expect(result.flagCounts).toBeUndefined();
    expect(result.topFindings).toBeUndefined();
  });

  it("concise and detailed return different shapes for the same input", async () => {
    const concise = await runPipelineTool({ markdown: SPEC_FIXTURE, pipeline: "Spec.Audit", response_format: "concise" });
    const detailed = await runPipelineTool({ markdown: SPEC_FIXTURE, pipeline: "Spec.Audit", response_format: "detailed" });
    expect(Object.keys(concise.payload as object).sort()).toEqual(CONCISE_KEYS);
    expect(Object.keys(detailed.payload as object).sort()).toEqual(DETAILED_KEYS);
    expect(concise.payload).not.toEqual(detailed.payload);
  });

  it("concise over more than 25 findings reports the limit, not a truncation", async () => {
    // Each section adds several flags, so this small document has well over 25 of them. It is far under the cap.
    const markdown = Array.from(
      { length: 30 },
      (_, index) => `## Req ${index + 1}\n\nThe system shall respond quickly and/or log the event, etc.\n`,
    ).join("\n");
    const detailed = await runPipelineTool({ markdown, pipeline: "Spec.Audit", response_format: "detailed" });
    const totalFlags = (detailed.payload as { totalFlags: number }).totalFlags;
    expect(totalFlags).toBeGreaterThan(CONCISE_FLAG_LIMIT);

    const { payload, isError } = await runPipelineTool({ markdown, pipeline: "Spec.Audit", response_format: "concise" });
    const result = payload as {
      totalFlags: number;
      returnedFlags: number;
      truncated: boolean;
      topFindingsLimit: number;
      limitedToTopFindings: boolean;
      topFindings: unknown[];
      flagCounts: Record<string, number>;
    };
    expect(isError).toBe(false);
    expect(result.truncated).toBe(false);
    expect(result.totalFlags).toBe(totalFlags);
    expect(result.topFindingsLimit).toBe(CONCISE_FLAG_LIMIT);
    expect(result.limitedToTopFindings).toBe(true);
    expect(result.topFindings).toHaveLength(CONCISE_FLAG_LIMIT);
    expect(result.returnedFlags).toBe(CONCISE_FLAG_LIMIT);
    expect(Object.values(result.flagCounts).reduce((sum, count) => sum + count, 0)).toBe(totalFlags);
  });

  it("concise with 25 or fewer findings sets limitedToTopFindings to false", async () => {
    const { payload } = await runPipelineTool({ markdown: SPEC_FIXTURE, pipeline: "Spec.Audit", response_format: "concise" });
    const result = payload as { totalFlags: number; limitedToTopFindings: boolean; topFindingsLimit: number };
    expect(result.totalFlags).toBeLessThanOrEqual(CONCISE_FLAG_LIMIT);
    expect(result.limitedToTopFindings).toBe(false);
    expect(result.topFindingsLimit).toBe(CONCISE_FLAG_LIMIT);
  });
});

describe("augeron_verify_audit", () => {
  it("reports the contradiction and broken references on the fixture", () => {
    const { payload, isError } = verifyAuditTool({ markdown: SPEC_FIXTURE });
    const result = payload as {
      ok: boolean;
      contradictions: { coordinate: string }[];
      brokenReferences: { coordinate: string }[];
    };
    expect(isError).toBe(false);
    expect(result.ok).toBe(false);
    expect(result.contradictions.map((item) => item.coordinate)).toEqual(["§1.2a", "§1.3a"]);
    expect(result.brokenReferences.map((item) => item.coordinate)).toEqual(["§1.1b", "§1.3b", "§1.3c"]);
  });
});

/** A document with a REQUIREMENT_SMELL pair: "and/or" (INCOSE R17/R19) and "always" and "It" (R26, R24). */
const SMELL_DOC = "# A\n\nThe edge tier SHALL keep the cache warm and/or cold.\n\nIt SHALL always respond in less than 50 ms.\n";
/** A document where the AMBIGUOUS_TERM "quick" is flagged, unless a glossary defines it. */
const GLOSSARY_DOC = "# A\n\nThe edge tier SHALL keep the TLS session quick.\n\nIt is FAST and uses ZXQ.\n";
/** A document with a smell, an AMBIGUOUS_TERM, and filler for Spec.Tighten, so the text changes after the audit. */
const MUTATING_DOC =
  "# A\n\nIn order to keep the cache warm, the edge tier SHALL keep it warm and/or cold.\n\nThe edge tier SHALL keep the session quick.\n";

/**
 * Core's runPipeline with a config. The MCP runner must report the same log body and flags for the same config.
 * The flags are read from the tree the pipeline returns, as the MCP runner reads them.
 */
async function coreRunWithConfig(markdown: string, line: string, config: AuditConfig) {
  const tree = parseDocument(markdown);
  const result = await runPipeline(createWorkbenchState(tree), line, BUILTIN_REGISTRY, { config });
  return { logBody: result.sections.join("\n\n"), flags: listFlags(result.state.history.present) };
}

function mcpRunWithConfig(markdown: string, pipelineText: string, config: unknown, responseFormat: "concise" | "detailed" = "detailed") {
  return runPipelineTool({ markdown, pipeline: pipelineText, response_format: responseFormat, config });
}

describe("config on augeron_verify_audit", () => {
  it("config: disable drops the listed flag type, and the result equals core verifyAudit with the same config", () => {
    const raw = { disable: ["CONTRADICTION"] };
    const { payload, isError } = verifyAuditTool({ markdown: SPEC_FIXTURE, config: raw });
    expect(isError).toBe(false);
    expect(payload).toEqual(verifyAudit(parseDocument(SPEC_FIXTURE), parseAuditConfig(raw).config));
    const result = payload as { contradictions: unknown[]; brokenReferences: unknown[] };
    expect(result.contradictions).toEqual([]);
    expect(result.brokenReferences).toHaveLength(3);
  });

  it("config: a glossary term is not flagged, and the result equals core verifyAudit with the same config", () => {
    const raw = { glossary: ["Edge tier"] };
    const { payload } = verifyAuditTool({ markdown: SPEC_FIXTURE, config: raw });
    expect(payload).toEqual(verifyAudit(parseDocument(SPEC_FIXTURE), parseAuditConfig(raw).config));
  });

  it("config: an invalid config returns isError with every message and no result", () => {
    const { payload, isError } = verifyAuditTool({ markdown: SPEC_FIXTURE, config: { disable: ["NOPE"], bogus: 1 } });
    expect(isError).toBe(true);
    expect(payload).toEqual({
      error:
        'config: unknown key "bogus". The keys are disable, disableRules, glossary, and severity.\n' +
        'config: disable[0] "NOPE" is not a flag type. Use one of: UNVERIFIED_CLAIM, CONTRADICTION, AMBIGUOUS_TERM, REQUIREMENT_SMELL, BROKEN_REF.',
    });
  });

  it("config: without a config the result is unchanged", () => {
    expect(verifyAuditTool({ markdown: SPEC_FIXTURE, config: undefined })).toEqual(verifyAuditTool({ markdown: SPEC_FIXTURE }));
  });
});

describe("config on augeron_run_pipeline", () => {
  it("config: disable drops the listed flag type from the flags and the log, and matches core runPipeline", async () => {
    const raw = { disable: ["CONTRADICTION"] };
    const { payload, isError } = await mcpRunWithConfig(SPEC_FIXTURE, "Spec.Audit", raw);
    expect(isError).toBe(false);
    const core = await coreRunWithConfig(SPEC_FIXTURE, "Spec.Audit", parseAuditConfig(raw).config);
    const result = payload as { flags: { type: string }[]; logBody: string };
    expect(result.flags.some((flag) => flag.type === "CONTRADICTION")).toBe(false);
    expect(result.flags.map((flag) => flag.type)).toContain("BROKEN_REF");
    expect(result.flags).toEqual(core.flags);
    expect(result.logBody).toBe(core.logBody);
  });

  it("config: disable is also counted in the concise counts and findings", async () => {
    const { payload } = await mcpRunWithConfig(SPEC_FIXTURE, "Spec.Audit", { disable: ["CONTRADICTION"] }, "concise");
    const result = payload as { flagCounts: Record<string, number>; topFindings: { type: string }[] };
    expect(result.flagCounts.CONTRADICTION).toBe(0);
    expect(result.topFindings.some((flag) => flag.type === "CONTRADICTION")).toBe(false);
  });

  it("config: disableRules drops only the REQUIREMENT_SMELL with the matching prefix, and matches core runPipeline", async () => {
    const raw = { disableRules: ["INCOSE R17"] };
    const { payload } = await mcpRunWithConfig(SMELL_DOC, "Spec.Audit", raw);
    const core = await coreRunWithConfig(SMELL_DOC, "Spec.Audit", parseAuditConfig(raw).config);
    const result = payload as { flags: { message: string }[] };
    expect(result.flags.some((flag) => flag.message.startsWith("INCOSE R17"))).toBe(false);
    expect(result.flags.some((flag) => flag.message.startsWith("INCOSE R26"))).toBe(true);
    expect(result.flags).toEqual(core.flags);
  });

  it("config: glossary stops the AMBIGUOUS_TERM for a defined term, and matches core runPipeline", async () => {
    const withoutConfig = await mcpRunWithConfig(GLOSSARY_DOC, "Spec.Audit", undefined);
    expect((withoutConfig.payload as { flags: { type: string }[] }).flags.map((flag) => flag.type)).toContain(
      "AMBIGUOUS_TERM",
    );

    const raw = { glossary: ["quick"] };
    const { payload } = await mcpRunWithConfig(GLOSSARY_DOC, "Spec.Audit", raw);
    const core = await coreRunWithConfig(GLOSSARY_DOC, "Spec.Audit", parseAuditConfig(raw).config);
    const result = payload as { flags: { type: string }[] };
    expect(result.flags.some((flag) => flag.type === "AMBIGUOUS_TERM")).toBe(false);
    expect(result.flags).toEqual(core.flags);
  });

  it("config: a disabled flag type stays off after a mutating stage, so Spec.Tighten does not bring it back", async () => {
    const raw = { disable: ["REQUIREMENT_SMELL"] };
    const { payload, isError } = await mcpRunWithConfig(MUTATING_DOC, "Spec.Audit -> Spec.Tighten", raw);
    expect(isError).toBe(false);
    const result = payload as { mutated: boolean; flags: { type: string }[] };
    // The rebuild after Spec.Tighten keeps an audit flag on the tree, so the rebuilt flags are recomputed with the config.
    expect(result.mutated).toBe(true);
    expect(result.flags.some((flag) => flag.type === "AMBIGUOUS_TERM")).toBe(true);
    expect(result.flags.some((flag) => flag.type === "REQUIREMENT_SMELL")).toBe(false);
    const core = await coreRunWithConfig(MUTATING_DOC, "Spec.Audit -> Spec.Tighten", parseAuditConfig(raw).config);
    expect(result.flags).toEqual(core.flags);
  });

  it("config: an invalid config returns isError, and the response holds only the error, so no stage runs", async () => {
    const { payload, isError } = await mcpRunWithConfig(SPEC_FIXTURE, "Spec.Audit -> Spec.Tighten", [1]);
    expect(isError).toBe(true);
    expect(payload).toEqual({ error: "config: The config must be a JSON object." });
  });
});

describe("config on the tool schemas and descriptions", () => {
  it("config: both input schemas accept a config, and accept none", () => {
    const verifySchema = z.object(verifyAuditInput);
    expect(verifySchema.safeParse({ markdown: SPEC_FIXTURE, config: { disable: ["CONTRADICTION"] } }).success).toBe(true);
    expect(verifySchema.safeParse({ markdown: SPEC_FIXTURE }).success).toBe(true);
    expect(runSchema.safeParse({ markdown: SPEC_FIXTURE, pipeline: "Spec.Audit", config: { glossary: ["x"] } }).success).toBe(true);
    expect(runSchema.safeParse({ markdown: SPEC_FIXTURE, pipeline: "Spec.Audit" }).success).toBe(true);
  });

  it("config: both descriptions say the server does not read .augeron.json from disk", () => {
    expect(VERIFY_AUDIT_DESCRIPTION).toContain("does not read .augeron.json from disk");
    expect(RUN_PIPELINE_DESCRIPTION).toContain("does not read .augeron.json from disk");
    expect(runPipelineInput.config.description).toContain("client");
  });
});

describe("augeron_run_pipeline line endings", () => {
  const crlfFixture = SPEC_FIXTURE.replace(/\n/g, "\r\n");
  /** A line feed that is not part of a CRLF. */
  const bareLf = /(?<!\r)\n/;

  it("CRLF input: updatedMarkdown uses CRLF throughout, and equals the LF result in CRLF", async () => {
    const lf = await runPipelineTool({ markdown: SPEC_FIXTURE, pipeline: "Spec.Tighten" });
    const crlf = await runPipelineTool({ markdown: crlfFixture, pipeline: "Spec.Tighten" });
    const lfText = (lf.payload as { updatedMarkdown: string }).updatedMarkdown;
    const crlfText = (crlf.payload as { updatedMarkdown: string }).updatedMarkdown;
    expect(crlf.isError).toBe(false);
    expect(crlfText).not.toMatch(bareLf);
    expect(crlfText).toBe(lfText.replace(/\n/g, "\r\n"));
  });

  it("CRLF input: mutated, the log, and the flags are the same as for LF input", async () => {
    const lf = (await runPipelineTool({ markdown: SPEC_FIXTURE, pipeline: "Spec.Tighten", response_format: "detailed" })).payload;
    const crlf = (await runPipelineTool({ markdown: crlfFixture, pipeline: "Spec.Tighten", response_format: "detailed" })).payload;
    const pick = (payload: unknown) => {
      const { mutated, logBody, flags } = payload as { mutated: boolean; logBody: string; flags: unknown[] };
      return { mutated, logBody, flags };
    };
    expect(pick(crlf)).toEqual(pick(lf));
  });

  it("LF input with a final newline keeps one on updatedMarkdown, and writes no CR", async () => {
    const { payload } = await runPipelineTool({ markdown: SPEC_FIXTURE, pipeline: "Spec.Tighten" });
    const { updatedMarkdown } = payload as { updatedMarkdown: string };
    expect(updatedMarkdown.endsWith("\n")).toBe(true);
    expect(updatedMarkdown).not.toContain("\r");
  });

  it("LF input without a final newline gets none on updatedMarkdown", async () => {
    const { payload } = await runPipelineTool({ markdown: SPEC_FIXTURE.replace(/\n$/, ""), pipeline: "Spec.Tighten" });
    const { updatedMarkdown } = payload as { updatedMarkdown: string };
    expect(updatedMarkdown.endsWith("\n")).toBe(false);
  });

  it("mixed line endings are written as LF on updatedMarkdown", async () => {
    const { payload } = await runPipelineTool({ markdown: SPEC_FIXTURE.replace("\n", "\r\n"), pipeline: "Spec.Tighten" });
    const { updatedMarkdown } = payload as { updatedMarkdown: string };
    expect(updatedMarkdown).not.toContain("\r");
  });

  it("CRLF input: the description names the line-ending rule and the normalizations that remain", () => {
    expect(RUN_PIPELINE_DESCRIPTION).toContain("CRLF input gives CRLF output");
    expect(RUN_PIPELINE_DESCRIPTION).toContain("byte-order mark");
    expect(RUN_PIPELINE_DESCRIPTION).toContain("blank lines");
  });

  it("says updatedTree.rawText is LF with includeTree on CRLF input, and that patch_node has no tree", () => {
    expect(RUN_PIPELINE_DESCRIPTION).toContain("updatedTree.rawText is LF even when the input was CRLF");
    expect(PATCH_NODE_DESCRIPTION).toContain("no includeTree option and returns no tree");
  });
});

describe("tool descriptions for the output changes and the config limit", () => {
  it("parse_document states the breaking shape change and the headings-heavy truncation", () => {
    expect(PARSE_DOCUMENT_DESCRIPTION).toContain("Breaking change from earlier builds");
    expect(PARSE_DOCUMENT_DESCRIPTION).toContain("source is now this array instead of an object");
    expect(PARSE_DOCUMENT_DESCRIPTION).toContain("many short headings");
  });

  it("run_pipeline and verify_audit state the 64 KiB config limit", () => {
    expect(RUN_PIPELINE_DESCRIPTION).toContain("at most 64 KiB serialized");
    expect(VERIFY_AUDIT_DESCRIPTION).toContain("at most 64 KiB serialized");
    expect(runPipelineInput.config.description).toContain("64 KiB");
  });

  it("run_pipeline defaults response_format to detailed in its description and schema", () => {
    expect(RUN_PIPELINE_DESCRIPTION).toContain("response_format is 'detailed' (the default)");
    expect(runPipelineInput.response_format.description).toContain("detailed (the default)");
    expect(runSchema.parse({ markdown: SPEC_FIXTURE, pipeline: "Spec.Audit" }).response_format).toBe("detailed");
  });
});

