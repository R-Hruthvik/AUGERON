import { describe, it, expect } from "vitest";
import {
  BUILTIN_REGISTRY,
  applyFlags,
  computeAuditFlags,
  createWorkbenchState,
  flattenNodes,
  parseDocument,
  runLine,
  scoreDocument,
} from "../src/index.js";
import { citeVerify, specAudit } from "../src/oberon/commands.js";
import type { CommandContext, DocumentTree, NodeFlag } from "../src/types.js";

function ctxFor(tree: DocumentTree, coords: string[] = []): CommandContext {
  const selectedNodeIds = coords.map((coord) => {
    const id = tree.indexByCoord[coord];
    if (id === undefined) throw new Error(`No node at ${coord}`);
    return id;
  });
  return { tree, selectedNodeIds, selectedText: "", activeViewSpec: "a" };
}

/** The tree with one node's flags replaced. Every other node keeps its flags. */
function withFlags(tree: DocumentTree, coord: string, flags: NodeFlag[]): DocumentTree {
  const id = tree.indexByCoord[coord];
  const map = new Map<string, NodeFlag[]>();
  for (const node of flattenNodes(tree)) map.set(node.id, node.id === id ? flags : node.flags);
  return applyFlags(tree, map);
}

function flagsAt(tree: DocumentTree, coord: string): NodeFlag[] {
  const node = flattenNodes(tree).find((candidate) => candidate.coordinate === coord);
  if (node === undefined) throw new Error(`No node at ${coord}`);
  return node.flags;
}

/** The quality score line, rebuilt from the flags each node carries. */
function expectedScoreLine(tree: DocumentTree): string {
  const flags = new Map(flattenNodes(tree).map((node) => [node.id, node.flags] as const));
  const score = scoreDocument(tree, flags);
  const scored = score.scoredNodes === 1 ? "node" : "nodes";
  const head = `Quality score: ${score.score}/100 across ${score.scoredNodes} scored ${scored}.`;
  const lowest = score.nodes.filter((node) => node.score < 100).slice(0, 3);
  if (lowest.length === 0) return head;
  return `${head} Lowest: ${lowest.map((node) => `${node.coordinate} (${node.score})`).join(", ")}.`;
}

/** The log body the old handler wrote for a fully audited tree: summary line, score line, then one line per flag. */
function expectedAuditBody(tree: DocumentTree): string {
  const lines: string[] = [];
  const counts = new Map<string, number>();
  for (const node of flattenNodes(tree)) {
    for (const flag of node.flags) {
      lines.push(`- ${node.coordinate} [${flag.type}] ${flag.message}`);
      counts.set(flag.type, (counts.get(flag.type) ?? 0) + 1);
    }
  }
  const summaryLine = lines.length === 0 ? "No flags." : expectedSummary(tree, counts);
  return [summaryLine, expectedScoreLine(tree), ...lines].join("\n");
}

function expectedSummary(tree: DocumentTree, counts: ReadonlyMap<string, number>): string {
  const pairs = new Set<string>();
  for (const node of flattenNodes(tree)) {
    for (const flag of node.flags) {
      if (flag.type === "CONTRADICTION") pairs.add([node.coordinate, flag.relatedCoordinate ?? node.coordinate].sort().join(" | "));
    }
  }
  return [...counts.entries()]
    .map(([type, count]) => {
      if (type !== "CONTRADICTION") return `${type}: ${count}`;
      return `${type}: ${pairs.size} ${pairs.size === 1 ? "pair" : "pairs"} (${count} ${count === 1 ? "flag" : "flags"})`;
    })
    .join(", ");
}

const MARKER: NodeFlag = { type: "UNVERIFIED_CLAIM", message: "Kept from an earlier run." };

describe("Spec.Audit scope", () => {
  const SPEC =
    "# A\n\nThe cache SHALL keep latency under 50 ms. It should be fast.\n\n# B\n\nThe cache SHALL keep latency at 200 ms.\n";

  it("with a paragraph selected, lists only that paragraph, while the full-document run lists more", async () => {
    const tree = parseDocument(SPEC);
    const scoped = await specAudit(ctxFor(tree, ["§1a"]));
    const full = await specAudit(ctxFor(tree));

    // Line 0 is the summary and line 1 is the quality score. The flag lines follow.
    const scopedLines = scoped.logBody.split("\n").slice(2);
    expect(scopedLines.length).toBeGreaterThan(0);
    expect(scopedLines.every((line) => line.startsWith("- §1a "))).toBe(true);
    expect(full.logBody).toContain("- §2a ");
    expect(scoped.affectedCoordinates.every((coord) => coord === "§1a")).toBe(true);
    expect(full.affectedCoordinates.length).toBeGreaterThan(scoped.affectedCoordinates.length);
  });

  it("with a heading selected, covers its subtree and keeps the flags of nodes outside it", async () => {
    const md =
      "# A\n\nThe cache SHALL keep latency under 50 ms.\n\n## A1\n\nThe cache SHALL keep latency at 200 ms.\n\n# B\n\nThe cache SHALL keep latency at 200 ms.\n";
    const tree = withFlags(parseDocument(md), "§2a", [MARKER]);
    const result = await specAudit(ctxFor(tree, ["§1"]));

    expect(flagsAt(result.updatedTree, "§2a")).toEqual([MARKER]);
    expect(flagsAt(result.updatedTree, "§1a").map((flag) => flag.type)).toContain("CONTRADICTION");
    expect(flagsAt(result.updatedTree, "§1.1a").map((flag) => flag.type)).toContain("CONTRADICTION");
    expect(new Set(result.affectedCoordinates)).toEqual(new Set(["§1a", "§1.1a"]));
  });

  it("a contradiction between a scoped node and an unscoped node names the unscoped coordinate", async () => {
    const tree = parseDocument(
      "# A\n\nThe cache SHALL keep latency under 50 ms.\n\n# B\n\nThe cache SHALL keep latency at 200 ms.\n",
    );
    const result = await specAudit(ctxFor(tree, ["§1a"]));

    const contradiction = flagsAt(result.updatedTree, "§1a").find((flag) => flag.type === "CONTRADICTION");
    expect(contradiction?.relatedCoordinate).toBe("§2a");
    expect(contradiction?.message).toContain("in §2a.");
    expect(result.logBody).toContain("- §1a [CONTRADICTION]");
    expect(result.logBody).toContain("in §2a.");
  });

  it("with no selection, matches computeAuditFlags on the same tree, byte for byte in the log", async () => {
    const tree = parseDocument(SPEC);
    const expected = applyFlags(tree, computeAuditFlags(tree));

    const direct = await specAudit(ctxFor(tree));
    expect(direct.updatedTree).toEqual(expected);
    expect(direct.logBody).toBe(expectedAuditBody(expected));

    const after = await runLine(createWorkbenchState(tree), "Spec.Audit", BUILTIN_REGISTRY);
    expect(after.history.present).toEqual(expected);
    expect(after.log.at(-1)?.body.replace(/^### [^\n]*\n/, "")).toBe(expectedAuditBody(expected));
  });
});

describe("Cite.Verify scope", () => {
  const CITES = "# A\n\nSee §9.9z for detail.\n\n# B\n\nSee §8.8z for detail.\n";

  it("with a paragraph selected, counts and lists only that paragraph", async () => {
    const tree = parseDocument(CITES);
    const full = await citeVerify(ctxFor(tree));
    const scoped = await citeVerify(ctxFor(tree, ["§1a"]));

    expect(full.logBody.split("\n")[0]).toBe("Broken references: 2. Unverified claims: 0.");
    expect(scoped.logBody.split("\n")[0]).toBe("Broken references: 1. Unverified claims: 0.");
    expect(scoped.affectedCoordinates).toEqual(["§1a"]);
  });

  it("with a heading selected, leaves the flags of nodes outside its subtree as they were", async () => {
    const tree = withFlags(parseDocument(CITES), "§1a", [MARKER]);
    const result = await citeVerify(ctxFor(tree, ["§2"]));

    expect(result.logBody.split("\n")[0]).toBe("Broken references: 1. Unverified claims: 0.");
    expect(result.affectedCoordinates).toEqual(["§2a"]);
    expect(flagsAt(result.updatedTree, "§1a")).toEqual([MARKER]);
    expect(flagsAt(result.updatedTree, "§2a").map((flag) => flag.type)).toContain("BROKEN_REF");
  });
});
