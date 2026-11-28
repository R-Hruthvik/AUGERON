import { describe, it, expect } from "vitest";
import { z } from "zod";
import {
  BUILTIN_REGISTRY,
  createWorkbenchState,
  flattenNodes,
  parseDocument,
  runLine,
  runPipeline,
  serializeTree,
  type DocNode,
  type DocumentTree,
} from "@augeron/core";
import {
  PATCH_NODE_DESCRIPTION,
  RUN_PIPELINE_DESCRIPTION,
  projectViewSpecInput,
  parseDocumentInput,
  parseDocumentTool,
  projectViewSpecTool,
  runPipelineInput,
  runPipelineTool,
  verifyAuditTool,
} from "../src/tools.js";
import { SPEC_FIXTURE } from "./fixtures.js";

const runSchema = z.object(runPipelineInput);
const projectSchema = z.object(projectViewSpecInput);
const parseSchema = z.object(parseDocumentInput);

/** The lean payload keys. updatedMarkdown is added only when the pipeline changed the text. */
const LEAN_KEYS = ["affectedCoordinates", "flags", "logBody", "logTitle", "mutated"];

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

async function pipeline(pipelineText: string, extra: { targetCoord?: string; includeTree?: boolean } = {}) {
  const result = await runPipelineTool({ markdown: SPEC_FIXTURE, pipeline: pipelineText, ...extra });
  return { ...result, payload: result.payload as Record<string, unknown> };
}

function coordinatesWithFlag(tree: DocumentTree, types: readonly string[]): string[] {
  return flattenNodes(tree)
    .filter((node) => node.flags.some((flag) => types.includes(flag.type)))
    .map((node) => node.coordinate);
}

describe("augeron_parse_document", () => {
  it("returns the coordinate index for every node", () => {
    const { payload, isError } = parseDocumentTool({ markdown: SPEC_FIXTURE });
    const tree = payload as DocumentTree;
    expect(isError).toBe(false);
    expect(Object.keys(tree.indexByCoord)).toContain("§1.1a");
    expect(Object.keys(tree.indexByCoord)).toHaveLength(flattenNodes(tree).length);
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
  it("returns exactly the lean keys by default, with no nextViewSpec", async () => {
    const { payload, isError } = await pipeline("Spec.Audit");
    expect(isError).toBe(false);
    expect(Object.keys(payload).sort()).toEqual(LEAN_KEYS);
  });

  it("adds updatedMarkdown only when the pipeline changed the text", async () => {
    const audit = await pipeline("Spec.Audit");
    expect(audit.payload.mutated).toBe(false);
    expect("updatedMarkdown" in audit.payload).toBe(false);

    const tighten = await pipeline("Spec.Tighten");
    expect(tighten.payload.mutated).toBe(true);
    expect(Object.keys(tighten.payload).sort()).toEqual([...LEAN_KEYS, "updatedMarkdown"].sort());
    expect(tighten.payload.updatedMarkdown).toBe(serializeTree((await referenceRun(SPEC_FIXTURE, "Spec.Tighten")).tree));
  });

  it("adds updatedTree only when includeTree is true", async () => {
    const lean = await pipeline("Spec.Audit");
    const full = await pipeline("Spec.Audit", { includeTree: true });
    expect(Object.keys(full.payload).sort()).toEqual([...LEAN_KEYS, "updatedTree"].sort());
    expect(full.payload.logBody).toBe(lean.payload.logBody);
    expect(full.payload.affectedCoordinates).toEqual(lean.payload.affectedCoordinates);
    expect(full.payload.flags).toEqual(lean.payload.flags);
    expect(full.payload.mutated).toBe(lean.payload.mutated);
  });

  it("adds every optional key on a mutating run with includeTree", async () => {
    const { payload } = await pipeline("Spec.Tighten", { includeTree: true });
    expect(Object.keys(payload).sort()).toEqual([...LEAN_KEYS, "updatedMarkdown", "updatedTree"].sort());
  });

  it("returns a lean payload well under the size of the includeTree payload", async () => {
    const compact = JSON.stringify((await pipeline("Spec.Audit")).payload);
    const full = JSON.stringify((await pipeline("Spec.Audit", { includeTree: true })).payload);
    expect(compact.length).toBeLessThan(full.length / 2);
  });

  it("keeps error alongside the lean fields when a stage fails", async () => {
    const { payload, isError } = await pipeline("Spec.Tighten -> View.Spec(z)");
    expect(isError).toBe(true);
    expect(Object.keys(payload).sort()).toEqual([...LEAN_KEYS, "error", "updatedMarkdown"].sort());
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
      expect(ours.payload.logBody).toBe(reference.body);
      expect(ours.payload.error).toBe(reference.error);
      expect(ours.payload.updatedTree).toEqual(reference.tree);
    });
  }
});

describe("augeron_run_pipeline affectedCoordinates", () => {
  it("returns the nodes Cite.Verify flags, not every node in the log text", async () => {
    const { payload } = await pipeline("Cite.Verify");
    // §1.1a, §1.2a, and §1.3a are Requirement nodes with an unscoped number and no citation, which
    // the F6 per-sentence numeric check flags as UNVERIFIED_CLAIM. §1.1b, §1.3b, and §1.3c have BROKEN_REF.
    expect(payload.affectedCoordinates).toEqual(["§1.1a", "§1.1b", "§1.2a", "§1.3a", "§1.3b", "§1.3c"]);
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
    expect(payload.error).toBe("Unknown command: Bogus.Thing");
    expect(payload.mutated).toBe(false);
    expect(payload.logBody).toBe("");
    expect("updatedMarkdown" in payload).toBe(false);
  });

  it("rejects browser history commands", async () => {
    const { payload, isError } = await pipeline("System.Undo");
    expect(isError).toBe(true);
    expect(payload.error).toContain("System.Undo is not available in augeron_run_pipeline");
  });

  it("returns the error from a failing stage and keeps earlier stage changes", async () => {
    const { payload, isError } = await pipeline("Spec.Tighten -> View.Spec(z)");
    expect(isError).toBe(true);
    expect(payload.error).toBe('View.Spec expects one of a, h, f, u, r. Got "z".');
    expect(payload.mutated).toBe(true);
    expect(payload.updatedMarkdown).toBe(serializeTree((await referenceRun(SPEC_FIXTURE, "Spec.Tighten")).tree));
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
