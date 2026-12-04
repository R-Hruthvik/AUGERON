import { describe, expect, it } from "vitest";
import {
  CONTRADICTION_SCORE_CAP,
  computeAuditFlags,
  flattenNodes,
  parseDocument,
  scoreDocument,
} from "../src/index.js";
import { specAudit } from "../src/oberon/commands.js";
import type { CommandContext, DocumentTree, FlagType, NodeFlag } from "../src/types.js";

/** Heading § 1, then three body paragraphs: §1a and §1b are requirements, §1c is prose. */
const SPEC = "# Spec\n\nThe cache SHALL answer in time.\n\nThe cache MUST retain data.\n\nThe log is kept.\n";

function flag(type: FlagType): NodeFlag {
  return { type, message: `A ${type} flag.` };
}

/** One flag map for the whole tree. Nodes not named in `byCoord` have no flags. */
function flagsFor(tree: DocumentTree, byCoord: Readonly<Record<string, readonly FlagType[]>>): Map<string, NodeFlag[]> {
  const map = new Map<string, NodeFlag[]>();
  for (const node of flattenNodes(tree)) {
    map.set(node.id, (byCoord[node.coordinate] ?? []).map(flag));
  }
  return map;
}

function idAt(tree: DocumentTree, coord: string): string {
  const id = tree.indexByCoord[coord];
  if (id === undefined) throw new Error(`No node at ${coord}`);
  return id;
}

describe("scoreDocument weights", () => {
  const tree = parseDocument(SPEC);

  it.each<[FlagType, number]>([
    ["CONTRADICTION", 60],
    ["BROKEN_REF", 75],
    ["REQUIREMENT_SMELL", 85],
    ["AMBIGUOUS_TERM", 85],
    ["UNVERIFIED_CLAIM", 90],
  ])("one %s flag on a requirement costs its weight", (type, expected) => {
    const result = scoreDocument(tree, flagsFor(tree, { "§1a": [type] }));
    expect(result.nodes).toContainEqual({ coordinate: "§1a", score: expected });
  });

  it("charges one weight per distinct flag, so two different AMBIGUOUS_TERM flags cost 30", () => {
    const flags = flagsFor(tree, {});
    flags.set(idAt(tree, "§1a"), [
      { type: "AMBIGUOUS_TERM", message: "Vague term: fast." },
      { type: "AMBIGUOUS_TERM", message: "Vague term: soon." },
    ]);
    expect(scoreDocument(tree, flags).nodes).toContainEqual({ coordinate: "§1a", score: 70 });
  });

  it("charges a repeated (type, message) flag on one node once", () => {
    const result = scoreDocument(tree, flagsFor(tree, { "§1a": ["UNVERIFIED_CLAIM", "UNVERIFIED_CLAIM"] }));
    expect(result.nodes).toContainEqual({ coordinate: "§1a", score: 90 });
  });

  it("clamps a node at 0 when its flags cost more than 100", () => {
    const all: FlagType[] = ["CONTRADICTION", "BROKEN_REF", "REQUIREMENT_SMELL", "AMBIGUOUS_TERM", "UNVERIFIED_CLAIM"];
    const result = scoreDocument(tree, flagsFor(tree, { "§1a": all }));
    expect(result.nodes).toContainEqual({ coordinate: "§1a", score: 0 });
  });
});

describe("scoreDocument selection and document score", () => {
  const tree = parseDocument(SPEC);

  it("scores a requirement with no flags at 100 and counts it", () => {
    const result = scoreDocument(tree, flagsFor(tree, {}));
    expect(result).toEqual({
      score: 100,
      scoredNodes: 2,
      nodes: [
        { coordinate: "§1a", score: 100 },
        { coordinate: "§1b", score: 100 },
      ],
    });
  });

  it("leaves out a prose node with no flags, and scores a prose node that has a flag", () => {
    const plain = scoreDocument(tree, flagsFor(tree, {}));
    expect(plain.nodes.map((node) => node.coordinate)).not.toContain("§1c");

    const flagged = scoreDocument(tree, flagsFor(tree, { "§1c": ["UNVERIFIED_CLAIM"] }));
    expect(flagged.nodes).toContainEqual({ coordinate: "§1c", score: 90 });
    expect(flagged.scoredNodes).toBe(3);
  });

  it("takes the document score as the mean of the scored nodes", () => {
    const result = scoreDocument(tree, flagsFor(tree, { "§1a": ["UNVERIFIED_CLAIM"] }));
    expect(result.score).toBe(95);
    expect(result.scoredNodes).toBe(2);
  });

  it("rounds the mean to an integer", () => {
    const tiers = parseDocument("# A\n\nIt SHALL run.\n\nIt SHALL stop.\n\nIt MUST log.\n");
    const result = scoreDocument(tiers, flagsFor(tiers, { "§1c": ["UNVERIFIED_CLAIM"] }));
    // (100 + 100 + 90) / 3 = 96.67, so the document score is 97.
    expect(result.score).toBe(97);
  });

  it("returns 100 with no scored nodes for an empty document", () => {
    const empty = parseDocument("");
    expect(scoreDocument(empty, new Map())).toEqual({ score: 100, scoredNodes: 0, nodes: [] });
  });

  it("returns 100 with no scored nodes for a document that has only headings and prose", () => {
    const headings = parseDocument("# A\n\n## B\n\nThe log is kept.\n");
    expect(scoreDocument(headings, new Map())).toEqual({ score: 100, scoredNodes: 0, nodes: [] });
  });

  it("with a scope, scores only the nodes whose ids it holds", () => {
    const flags = flagsFor(tree, { "§1a": ["CONTRADICTION"], "§1b": ["BROKEN_REF"] });
    const result = scoreDocument(tree, flags, new Set([idAt(tree, "§1a")]));
    expect(result).toEqual({ score: 60, scoredNodes: 1, nodes: [{ coordinate: "§1a", score: 60 }] });
  });

  it("with a scope, ignores a flagged node outside it", () => {
    const flags = flagsFor(tree, { "§1c": ["UNVERIFIED_CLAIM"] });
    const result = scoreDocument(tree, flags, new Set([idAt(tree, "§1a")]));
    expect(result.scoredNodes).toBe(1);
    expect(result.nodes.map((node) => node.coordinate)).toEqual(["§1a"]);
  });

  it("with an empty scope, returns the empty result", () => {
    const flags = flagsFor(tree, { "§1a": ["CONTRADICTION"] });
    expect(scoreDocument(tree, flags, new Set())).toEqual({ score: 100, scoredNodes: 0, nodes: [] });
  });
});

describe("scoreDocument ordering", () => {
  // Headings 1 to 10 each hold one requirement. Document order is §1a, §2a, ..., §10a. Plain string order puts
  // "§10a" before "§2a", so this checks that ties sort by coordinate and not by document position.
  const tiers = parseDocument(
    Array.from({ length: 10 }, (_, index) => `# H${index + 1}\n\nIt SHALL run.\n`).join("\n"),
  );

  it("sorts equal scores by coordinate", () => {
    const flags = flagsFor(tiers, { "§1a": ["CONTRADICTION"], "§2a": ["CONTRADICTION"], "§10a": ["CONTRADICTION"] });
    const coords = scoreDocument(tiers, flags).nodes.map((node) => node.coordinate);
    expect(coords).toEqual(["§10a", "§1a", "§2a", "§3a", "§4a", "§5a", "§6a", "§7a", "§8a", "§9a"]);
  });

  it("sorts by score first, so a lower score comes before a higher one whatever its coordinate", () => {
    const flags = flagsFor(tiers, { "§1a": ["UNVERIFIED_CLAIM"], "§10a": ["CONTRADICTION"] });
    const result = scoreDocument(tiers, flags);
    expect(result.nodes.slice(0, 2)).toEqual([
      { coordinate: "§10a", score: 60 },
      { coordinate: "§1a", score: 90 },
    ]);
  });
});

describe("scoreDocument determinism", () => {
  it("gives deep-equal results for the same input run twice", () => {
    const tree = parseDocument(SPEC);
    const flags = flagsFor(tree, { "§1a": ["CONTRADICTION", "AMBIGUOUS_TERM"], "§1c": ["UNVERIFIED_CLAIM"] });
    expect(scoreDocument(tree, flags)).toEqual(scoreDocument(tree, flags));
  });

  it("gives deep-equal results when the tree is parsed and audited again", () => {
    const first = scoreDocument(parseDocument(SPEC), computeAuditFlags(parseDocument(SPEC)));
    const second = scoreDocument(parseDocument(SPEC), computeAuditFlags(parseDocument(SPEC)));
    expect(second).toEqual(first);
  });
});

describe("Spec.Audit quality score line", () => {
  const ctxFor = (tree: DocumentTree, coords: string[] = []): CommandContext => ({
    tree,
    selectedNodeIds: coords.map((coord) => idAt(tree, coord)),
    selectedText: "",
    activeViewSpec: "a",
  });

  it("follows the summary line, with the lowest nodes listed", async () => {
    const tree = parseDocument(SPEC);
    const audit = await specAudit(ctxFor(tree));
    const [summary, score] = audit.logBody.split("\n");
    expect(summary).toBe("No flags.");
    expect(score).toBe("Quality score: 100/100 across 2 scored nodes.");
  });

  it("scores only the selected nodes when Spec.Audit has a selection", async () => {
    // §1a and §2a conflict, so each scores 60 (CONTRADICTION 40). §3a is clean.
    const tree = parseDocument(
      "# A\n\nThe cache SHALL keep latency under 50 ms.\n\n# B\n\nThe cache SHALL keep latency at 200 ms.\n\n# C\n\nThe cache SHALL stay up.\n",
    );
    const full = await specAudit(ctxFor(tree));
    const scoped = await specAudit(ctxFor(tree, ["§1a"]));
    // (60 + 60 + 100) / 3 = 73.33, so the full document scores 73.
    expect(full.logBody.split("\n")[1]).toBe("Quality score: 73/100 across 3 scored nodes. Lowest: §1a (60), §2a (60).");
    expect(scoped.logBody.split("\n")[1]).toBe("Quality score: 60/100 across 1 scored node. Lowest: §1a (60).");
  });
});

describe("scoreDocument contradiction cap", () => {
  const CONFLICT = "# Spec\n\nThe cache SHALL keep entries for 10 days.\n\nThe cache SHALL keep entries for 20 days.\n";

  it("keeps a conflicting spec at or below the cap after 20 clean requirements are added", () => {
    const clean = Array.from({ length: 20 }, (_, i) => `The service SHALL write audit record ${i + 1} to the store.`);
    const padded = parseDocument(`${CONFLICT}\n${clean.join("\n\n")}\n`);
    const flags = computeAuditFlags(padded);
    const contradictions = [...flags.values()].flat().filter((f) => f.type === "CONTRADICTION");
    expect(contradictions.length).toBeGreaterThan(0);
    const result = scoreDocument(padded, flags);
    expect(result.scoredNodes).toBeGreaterThanOrEqual(22);
    expect(result.score).toBeLessThanOrEqual(CONTRADICTION_SCORE_CAP);
    // The uncapped mean would be far above the cap, so the cap is what holds the score down.
    const mean = Math.round(result.nodes.reduce((sum, node) => sum + node.score, 0) / result.nodes.length);
    expect(mean).toBeGreaterThan(CONTRADICTION_SCORE_CAP);
  });

  it("does not cap a document without a CONTRADICTION flag", () => {
    const tree = parseDocument(SPEC);
    expect(scoreDocument(tree, flagsFor(tree, { "§1a": ["UNVERIFIED_CLAIM"] })).score).toBe(95);
  });

  it("returns the same shape with the cap applied", () => {
    const tree = parseDocument(SPEC);
    const result = scoreDocument(tree, flagsFor(tree, { "§1a": ["CONTRADICTION"] }));
    expect(Object.keys(result).sort()).toEqual(["nodes", "score", "scoredNodes"]);
    expect(result.score).toBe(Math.min(Math.round((60 + 100) / 2), CONTRADICTION_SCORE_CAP));
  });
});
