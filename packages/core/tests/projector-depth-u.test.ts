import { describe, it, expect } from "vitest";
import {
  computeAuditFlags,
  applyFlags,
  flattenNodes,
  flattenProjected,
  parseDocument,
  projectTree,
  type DocumentTree,
} from "../src/index.js";
import type { ProjectedNode } from "../src/types.js";

function shownCoordinates(items: readonly ProjectedNode[]): string[] {
  return flattenProjected(items).map((item) => item.node.coordinate);
}

function shownTexts(tree: DocumentTree, code: "u" | "r"): string[] {
  return flattenProjected(projectTree(tree, code)).map((item) => item.node.rawText);
}

describe("View.Level follows the heading tree, not the # count", () => {
  const SKIPPED = "# A\n\nIntro A.\n\n### B\n\nBody of B.\n";

  it("keeps B at depth 2 of the tree, so View.Level(2) shows it", () => {
    const tree = parseDocument(SKIPPED);
    expect(shownCoordinates(projectTree(tree, "a", 2))).toEqual(["§1", "§1a", "§1.1", "§1.1a"]);
  });

  it("hides B at View.Level(1), with its body", () => {
    const tree = parseDocument(SKIPPED);
    expect(shownCoordinates(projectTree(tree, "a", 1))).toEqual(["§1", "§1a"]);
  });

  it("shows X and its body at View.Level(1), and Y only once the level reaches 2", () => {
    const tree = parseDocument("## X\n\nBody of X.\n\n### Y\n\nBody of Y.\n");
    expect(shownCoordinates(projectTree(tree, "a", 1))).toEqual(["§1", "§1a"]);
    expect(shownCoordinates(projectTree(tree, "a", 2))).toEqual(["§1", "§1a", "§1.1", "§1.1a"]);
  });
});

describe("View.Spec(u) shows unverified requirements and uncited claims", () => {
  // § references in backticks are syntax examples. A § reference in prose is a citation.
  const CACHE = [
    "# Cache",
    "",
    "## Targets",
    "",
    "Caching cuts cost by 40% and uses `§1.2a` as a syntax example.",
    "",
    "The cache is 5 ms, as noted in §1.2a.",
    "",
    "## Limits",
    "",
    "The limit is set by the operator.",
    "",
  ].join("\n");

  it("shows an uncited claim whose only § reference is in a code span, and hides the cited claim", () => {
    const shown = shownTexts(parseDocument(CACHE), "u");
    expect(shown).toContain("Caching cuts cost by 40% and uses `§1.2a` as a syntax example.");
    expect(shown.some((text) => text.includes("as noted in §1.2a"))).toBe(false);
  });

  it("a code span that quotes a § reference is not a citation", () => {
    const tree = parseDocument("# A\n\n## B\n\nCaching uses `§1.2a` as a syntax example.\n");
    const sentence = flattenNodes(tree).find((node) => node.rawText.startsWith("Caching uses"));
    expect(sentence?.citations).toEqual([]);
  });

  it("shows a requirement with an UNVERIFIED_CLAIM flag, and hides the same requirement with a citation", () => {
    const tree = parseDocument(
      [
        "# Service",
        "",
        "## Latency",
        "",
        "The system SHALL respond within 50 ms.",
        "",
        "The system SHALL respond within 50 ms [1].",
        "",
        "## References",
        "",
        "[1] Latency survey, 2024.",
        "",
      ].join("\n"),
    );
    const shown = shownTexts(tree, "u");
    expect(shown).toContain("The system SHALL respond within 50 ms.");
    expect(shown).not.toContain("The system SHALL respond within 50 ms [1].");
  });
});

describe("comment text does not set a visible node's role or flags", () => {
  const NOTES = [
    "# Notes",
    "",
    "The cache stays warm. <!-- MUST keep 5 ms of headroom -->",
    "",
    "<!-- MUST keep 5 ms of headroom -->",
    "",
    "The team reviews the cache monthly.",
    "",
  ].join("\n");

  it("gives the visible paragraphs the Prose role and no UNVERIFIED_CLAIM flag", () => {
    const tree = parseDocument(NOTES);
    const audited = applyFlags(tree, computeAuditFlags(tree));
    const body = flattenNodes(audited).filter((node) => node.role !== "Heading");
    expect(body.map((node) => node.role)).toEqual(["Prose", "Prose", "Prose"]);
    for (const node of body) {
      expect(node.flags.filter((flag) => flag.type === "UNVERIFIED_CLAIM")).toEqual([]);
    }
  });

  it("shows no node under u or r, because no visible node is a requirement or an unverified claim", () => {
    const tree = parseDocument(NOTES);
    expect(shownTexts(tree, "u")).toEqual([]);
    expect(shownTexts(tree, "r")).toEqual([]);
  });
});
