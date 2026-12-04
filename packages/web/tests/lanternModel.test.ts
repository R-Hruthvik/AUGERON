import { describe, expect, it } from "vitest";
import {
  applyFlags,
  computeAuditFlags,
  flattenNodes,
  parseDocument,
  type DocumentTree,
  type NodeFlag,
} from "@augeron/core";
import {
  RIDGE_DENSE_THRESHOLD,
  RIDGE_LANTERN_PX,
  conflictParagraphCount,
  isDenseRidge,
  lanternsFor,
  sheetVisibleIds,
  visibleNodeIds,
} from "../src/components/lanternModel";

/** Four nodes in document order: heading §1, paragraph §1a, heading §1.1, paragraph §1.1a. */
const PLAIN = "# A\n\nFirst paragraph.\n\n## B\n\nSecond paragraph.\n";

/** Attaches the given flags to the nodes with the listed ids, the way Spec.Audit does. */
function withFlags(tree: DocumentTree, flagsByNodeId: Record<string, NodeFlag[]>): DocumentTree {
  return applyFlags(tree, new Map(Object.entries(flagsByNodeId)));
}

describe("lanternsFor", () => {
  it("returns one lantern per node in document order, spaced evenly from 0 to 100", () => {
    const tree = parseDocument(PLAIN);
    const nodes = flattenNodes(tree);
    const all = new Set(nodes.map((node) => node.id));

    const lanterns = lanternsFor(tree, all);

    expect(lanterns.map((lantern) => lantern.id)).toEqual(nodes.map((node) => node.id));
    expect(lanterns.map((lantern) => lantern.coordinate)).toEqual(nodes.map((node) => node.coordinate));
    const positions = lanterns.map((lantern) => lantern.position);
    expect(positions).toHaveLength(4);
    [0, 100 / 3, 200 / 3, 100].forEach((expected, index) => {
      expect(positions[index]).toBeCloseTo(expected, 10);
    });
  });

  it("gives a broken reference the broken tone, and a contradiction with no broken flag the contradiction tone", () => {
    const base = parseDocument(PLAIN);
    const [heading, body, subheading, subbody] = flattenNodes(base);
    const tree = withFlags(base, {
      [body!.id]: [{ type: "BROKEN_REF", message: "missing target" }],
      [subbody!.id]: [{ type: "CONTRADICTION", message: "conflicts", relatedCoordinate: "§1a" }],
    });
    const all = new Set(flattenNodes(tree).map((node) => node.id));

    const tones = new Map(lanternsFor(tree, all).map((lantern) => [lantern.id, lantern.tone]));

    expect(tones.get(body!.id)).toBe("broken");
    expect(tones.get(subbody!.id)).toBe("contradiction");
    expect(tones.get(heading!.id)).toBe("normal");
    expect(tones.get(subheading!.id)).toBe("normal");
  });

  it("gives broken priority when a node has both a broken reference and a contradiction", () => {
    const base = parseDocument(PLAIN);
    const body = flattenNodes(base)[1];
    const tree = withFlags(base, {
      [body!.id]: [
        { type: "CONTRADICTION", message: "conflicts", relatedCoordinate: "§1.1a" },
        { type: "BROKEN_REF", message: "missing target" },
      ],
    });

    const lantern = lanternsFor(tree, new Set(flattenNodes(tree).map((node) => node.id))).find(
      (item) => item.id === body!.id,
    );

    expect(lantern?.tone).toBe("broken");
  });

  it("dims a lantern whose node is not in the visible set, and only that one", () => {
    const tree = parseDocument(PLAIN);
    const [heading, body, subheading] = flattenNodes(tree);
    const visible = new Set([heading!.id, subheading!.id]);

    const dimmed = lanternsFor(tree, visible).filter((lantern) => lantern.dimmed).map((lantern) => lantern.id);

    expect(dimmed).toEqual([body!.id, flattenNodes(tree)[3]!.id]);
  });

  it("places a single-node document in the middle of the ridge", () => {
    const tree = parseDocument("Only one paragraph here.\n");
    const lanterns = lanternsFor(tree, new Set(flattenNodes(tree).map((node) => node.id)));
    expect(lanterns).toHaveLength(1);
    expect(lanterns[0]?.position).toBe(50);
  });
});

describe("visibleNodeIds", () => {
  it("keeps headings only under the skeleton view", () => {
    const tree = parseDocument(PLAIN);
    const headings = flattenNodes(tree)
      .filter((node) => node.role === "Heading")
      .map((node) => node.id)
      .sort();

    expect([...visibleNodeIds(tree, "h", undefined)].sort()).toEqual(headings);
  });
});

describe("sheetVisibleIds", () => {
  it("draws nothing while Brief mode is on, whatever the view", () => {
    const tree = parseDocument(PLAIN);
    expect(sheetVisibleIds(tree, "a", undefined, 2).size).toBe(0);
  });

  it("draws the same paragraphs as the view when Brief mode is off", () => {
    const tree = parseDocument(PLAIN);
    expect([...sheetVisibleIds(tree, "h", undefined, undefined)].sort()).toEqual(
      [...visibleNodeIds(tree, "h", undefined)].sort(),
    );
  });
});

describe("conflictParagraphCount", () => {
  it("counts each paragraph that carries a CONTRADICTION flag, so one conflicting pair counts as two paragraphs", () => {
    const doc = "## Latency\n\nThe system SHALL keep latency no more than 100 ms.\n\nThe system SHALL keep latency under 50 ms.\n";
    const parsed = parseDocument(doc);
    const tree = applyFlags(parsed, computeAuditFlags(parsed));

    const contradictions = flattenNodes(tree).flatMap((node) => node.flags.filter((flag) => flag.type === "CONTRADICTION"));

    expect(contradictions).toHaveLength(2);
    expect(conflictParagraphCount(tree)).toBe(2);
  });

  it("counts a paragraph once even when it carries two contradiction flags", () => {
    const base = parseDocument(PLAIN);
    const body = flattenNodes(base)[1];
    const tree = withFlags(base, {
      [body!.id]: [
        { type: "CONTRADICTION", message: "conflicts", relatedCoordinate: "§1.1a" },
        { type: "CONTRADICTION", message: "conflicts again", relatedCoordinate: "§2" },
      ],
    });

    expect(conflictParagraphCount(tree)).toBe(1);
  });

  it("counts zero when no paragraph carries a contradiction", () => {
    expect(conflictParagraphCount(parseDocument(PLAIN))).toBe(0);
  });
});

describe("isDenseRidge", () => {
  it("returns false for 0, 1, and 24 lanterns, so a ridge of 24 or fewer keeps its single row", () => {
    expect(isDenseRidge(0)).toBe(false);
    expect(isDenseRidge(1)).toBe(false);
    expect(isDenseRidge(24)).toBe(false);
  });

  it("returns true for 25 and 40 lanterns, the first count past the threshold and a longer ridge", () => {
    expect(isDenseRidge(25)).toBe(true);
    expect(isDenseRidge(40)).toBe(true);
  });

  it("sets the threshold at 24 nodes and the lantern hit area at 24px", () => {
    expect(RIDGE_DENSE_THRESHOLD).toBe(24);
    expect(RIDGE_LANTERN_PX).toBe(24);
  });
});
