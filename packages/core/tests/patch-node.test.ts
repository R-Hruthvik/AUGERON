import { describe, it, expect } from "vitest";
import {
  checkCoordinateBijection,
  flattenNodes,
  parseDocument,
  patchNode,
  type PatchResult,
} from "../src/index.js";
import type { DocumentTree } from "../src/types.js";

function expectOk(result: PatchResult): DocumentTree {
  if (!result.ok) throw new Error(`Expected a successful patch, got: ${result.error}`);
  return result.tree;
}

function expectError(result: PatchResult): string {
  if (result.ok) throw new Error("Expected the patch to fail");
  return result.error;
}

function flagsAt(tree: DocumentTree, coord: string): string[] {
  const node = flattenNodes(tree).find((candidate) => candidate.coordinate === coord);
  if (node === undefined) throw new Error(`No node at ${coord}`);
  return node.flags.map((flag) => flag.type);
}

describe("patchNode replacement rules", () => {
  it("replaces one paragraph, keeps every other node's text and id, and bumps the version", () => {
    const before = parseDocument("# A\n\nFirst body.\n\n## B\n\nSecond body.\n", { id: "doc-1", version: 3 });
    const result = patchNode(before, "§1a", "Replaced body.");
    const after = expectOk(result);

    const old = flattenNodes(before);
    const next = flattenNodes(after);
    expect(next.map((node) => node.coordinate)).toEqual(old.map((node) => node.coordinate));
    expect(next.map((node) => node.id)).toEqual(old.map((node) => node.id));
    next.forEach((node, index) => {
      const expected = index === 1 ? "Replaced body." : old[index]?.rawText;
      expect(node.rawText).toBe(expected);
    });
    expect(after.id).toBe("doc-1");
    expect(after.version).toBe(4);
  });

  it("replaces a heading with a heading", () => {
    const after = expectOk(patchNode(parseDocument("# A\n\nbody\n"), "§1", "# Renamed"));
    expect(flattenNodes(after)[0]?.rawText).toBe("# Renamed");
    expect(flattenNodes(after)[1]?.coordinate).toBe("§1a");
  });

  it("fails when a paragraph is replaced by a heading, and names the kind mismatch", () => {
    const error = expectError(patchNode(parseDocument("# A\n\nbody\n"), "§1a", "## New"));
    expect(error).toBe("§1a is a paragraph. Replace it with a paragraph, not a heading.");
  });

  it("fails when a heading is replaced by a paragraph, and names the kind mismatch", () => {
    const error = expectError(patchNode(parseDocument("# A\n\nbody\n"), "§1", "Just a sentence."));
    expect(error).toBe("§1 is a heading. Replace it with a heading, not a paragraph.");
  });

  it("fails with the block count when the replacement is more than one block", () => {
    const tree = parseDocument("# A\n\nbody\n");
    expect(expectError(patchNode(tree, "§1a", "One.\n\nTwo."))).toBe(
      "Replacement must be one paragraph or one heading. It has 2 blocks.",
    );
    expect(expectError(patchNode(tree, "§1a", "# H\n\nbody"))).toBe(
      "Replacement must be one paragraph or one heading. It has 2 blocks.",
    );
  });

  it("fails for a coordinate that does not exist", () => {
    expect(expectError(patchNode(parseDocument("# A\n\nbody\n"), "§9z", "text"))).toBe(
      "No paragraph or heading at §9z.",
    );
  });

  it("fails for an empty replacement", () => {
    expect(expectError(patchNode(parseDocument("# A\n\nbody\n"), "§1a", "  \n "))).toBe(
      "The replacement for §1a is empty. Give one paragraph or one heading.",
    );
  });

});

describe("patchNode flags and affected coordinates", () => {
  it("resolving a broken reference clears BROKEN_REF on the patched node", () => {
    const before = parseDocument("# A\n\nSee §9.9z for detail.\n");
    expect(flagsAt(before, "§1a")).toContain("BROKEN_REF");

    const result = patchNode(before, "§1a", "See §1 for detail.");
    const after = expectOk(result);
    expect(flagsAt(after, "§1a")).not.toContain("BROKEN_REF");
    if (result.ok) expect(result.affectedCoordinates).toContain("§1a");
  });

  it("adding a contradiction partner puts CONTRADICTION on both coordinates", () => {
    const before = parseDocument(
      "# A\n\nThe cache SHALL keep latency under 50 ms.\n\n# B\n\nThe cache is fine.\n",
    );
    const result = patchNode(before, "§2a", "The cache SHALL keep latency at 200 ms.");
    const after = expectOk(result);

    expect(flagsAt(after, "§1a")).toContain("CONTRADICTION");
    expect(flagsAt(after, "§2a")).toContain("CONTRADICTION");
    const partner = flattenNodes(after).find((node) => node.coordinate === "§1a");
    expect(partner?.flags.find((flag) => flag.type === "CONTRADICTION")?.relatedCoordinate).toBe("§2a");
  });

  it("lists the patched node and the partner whose flags changed, in document order", () => {
    const before = parseDocument(
      "# A\n\nThe cache SHALL keep latency under 50 ms.\n\n# B\n\nThe cache is fine.\n\nUnrelated text.\n",
    );
    const result = patchNode(before, "§2a", "The cache SHALL keep latency at 200 ms.");

    expect(result.ok && result.affectedCoordinates).toEqual(["§1a", "§2a"]);
  });

  it("keeps every coordinate mapped to its node (INV-2) after a patch", () => {
    const before = parseDocument("# A\n\nbody one.\n\n## B\n\nbody two.\n\n# C\n\nbody three.\n");
    const after = expectOk(patchNode(before, "§1.1a", "A new paragraph with See §1 inside."));
    const report = checkCoordinateBijection(after);
    expect(report.ok).toBe(true);
    for (const node of flattenNodes(after)) {
      expect(after.indexByCoord[node.coordinate]).toBe(node.id);
    }
  });
});
