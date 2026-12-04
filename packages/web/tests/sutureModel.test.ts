import { describe, expect, it } from "vitest";
import { applyFlags, flattenNodes, parseDocument, type DocumentTree, type NodeFlag } from "@augeron/core";
import { sutureThreads, threadsVisible } from "../src/components/sutureModel";

/** Three headings and three paragraphs: §1 A, §1a, §1.1 B, §1.1a, §1.2 C, §1.2a. */
const DOC = "# A\n\nFirst claim.\n\n## B\n\nSecond claim.\n\n## C\n\nThird claim.\n";

/** Attaches flags to the node with each listed coordinate, the way Spec.Audit does. */
function withFlags(tree: DocumentTree, flagsByCoord: Record<string, NodeFlag[]>): DocumentTree {
  const byId = new Map<string, NodeFlag[]>();
  for (const node of flattenNodes(tree)) {
    const flags = flagsByCoord[node.coordinate];
    if (flags) byId.set(node.id, flags);
  }
  return applyFlags(tree, byId);
}

function parsed(): DocumentTree {
  const tree = parseDocument(DOC);
  expect(flattenNodes(tree).map((node) => node.coordinate)).toEqual(["§1", "§1a", "§1.1", "§1.1a", "§1.2", "§1.2a"]);
  return tree;
}

describe("sutureThreads", () => {
  it("returns exactly one thread for a pair that both paragraphs flag, with the earlier paragraph as a", () => {
    const tree = withFlags(parsed(), {
      "§1a": [{ type: "CONTRADICTION", message: "conflicts", relatedCoordinate: "§1.2a" }],
      "§1.2a": [{ type: "CONTRADICTION", message: "conflicts", relatedCoordinate: "§1a" }],
    });

    expect(sutureThreads(tree)).toEqual([{ a: "§1a", b: "§1.2a" }]);
  });

  it("keeps the earlier paragraph as a when only the later paragraph carries the flag", () => {
    const tree = withFlags(parsed(), {
      "§1.2a": [{ type: "CONTRADICTION", message: "conflicts", relatedCoordinate: "§1a" }],
    });

    expect(sutureThreads(tree)).toEqual([{ a: "§1a", b: "§1.2a" }]);
  });

  it("yields no thread for a CONTRADICTION flag without a relatedCoordinate", () => {
    const tree = withFlags(parsed(), {
      "§1a": [{ type: "CONTRADICTION", message: "conflicts" }],
    });

    expect(sutureThreads(tree)).toEqual([]);
  });

  it("yields no thread when the relatedCoordinate names a node that is not in the tree", () => {
    const tree = withFlags(parsed(), {
      "§1a": [{ type: "CONTRADICTION", message: "conflicts", relatedCoordinate: "§9.9z" }],
    });

    expect(sutureThreads(tree)).toEqual([]);
  });

  it("ignores other flag types that carry a relatedCoordinate", () => {
    const tree = withFlags(parsed(), {
      "§1a": [{ type: "BROKEN_REF", message: "missing", relatedCoordinate: "§1.2a" }],
    });

    expect(sutureThreads(tree)).toEqual([]);
  });
});

describe("threadsVisible", () => {
  const thread = { a: "§1a", b: "§1.2a" };

  it("is true only when both ends are in the visible set", () => {
    expect(threadsVisible(thread, new Set(["§1a", "§1.2a", "§1.1"]))).toBe(true);
  });

  it("is false when the first end is not visible", () => {
    expect(threadsVisible(thread, new Set(["§1.2a"]))).toBe(false);
  });

  it("is false when the second end is not visible", () => {
    expect(threadsVisible(thread, new Set(["§1a"]))).toBe(false);
  });
});
