import { describe, expect, it } from "vitest";
import { compareDocuments, flattenNodes, parseDocument, renderComparison } from "../src/index.js";

/** A small spec: two sections, with a flagged paragraph under each. */
const BASE = [
  "# Billing",
  "",
  "The service MUST retry failed charges.",
  "",
  "Retries run for 3 days.",
  "",
  "## Refunds",
  "",
  "Refunds MUST post within 5 days.",
  "",
  "Refund receipts are emailed.",
  "",
].join("\n");

/** A contradiction: §1.1a requires retention under 30 days, and §1.2a requires 90 days. */
const CONTRADICTION = [
  "# Retention",
  "",
  "## Storage",
  "",
  "Personal data retention MUST stay under 30 days.",
  "",
  "## Deletion",
  "",
  "The team MUST keep personal data retention at 90 days.",
  "",
].join("\n");

/** The same spec with the second requirement changed to 30 days, so the contradiction is gone. */
const FIXED = CONTRADICTION.replace("at 90 days", "at 30 days");

/** Index of each coordinate in after-document order, for checking that lists are sorted. */
function documentOrder(markdown: string): Map<string, number> {
  const order = new Map<string, number>();
  flattenNodes(parseDocument(markdown)).forEach((node, index) => order.set(node.coordinate, index));
  return order;
}

describe("compareDocuments", () => {
  it("reports nothing for identical documents", () => {
    const comparison = compareDocuments(BASE, BASE);
    expect(comparison).toEqual({
      added: [],
      removed: [],
      changed: [],
      newFlags: [],
      resolvedFlags: [],
      beforeScore: 97,
      afterScore: 97,
    });
    expect(renderComparison(comparison)).toBe(
      "0 new flags, 0 resolved, 0 added, 0 removed, 0 changed paragraphs. Score 97 -> 97.",
    );
  });

  it("shows a fixed contradiction as resolved, and lists the paragraph that changed", () => {
    const comparison = compareDocuments(CONTRADICTION, FIXED);
    const contradictions = comparison.resolvedFlags.filter((flag) => flag.type === "CONTRADICTION");
    expect(contradictions.map((flag) => flag.coordinate)).toEqual(["§1.1a", "§1.2a"]);
    expect(comparison.newFlags.some((flag) => flag.type === "CONTRADICTION")).toBe(false);
    expect(comparison.changed).toEqual([
      {
        beforeCoordinate: "§1.2a",
        afterCoordinate: "§1.2a",
        role: "Requirement",
        beforeText: "The team MUST keep personal data retention at 90 days.",
        afterText: "The team MUST keep personal data retention at 30 days.",
      },
    ]);
    expect(comparison.beforeScore).toBe(60);
    expect(comparison.afterScore).toBeGreaterThan(comparison.beforeScore);
  });

  it("shows a new vague term as a new flag on the paragraph that added it", () => {
    const before = "# Speed\n\nThe service MUST answer within 200 ms.\n";
    const after = `${before}\nThe UI MUST feel intuitive.\n`;
    const comparison = compareDocuments(before, after);
    expect(comparison.added.map((node) => node.coordinate)).toEqual(["§1b"]);
    expect(comparison.newFlags).toEqual([
      { coordinate: "§1b", type: "AMBIGUOUS_TERM", message: 'Vague term "intuitive" needs a measurable target.' },
    ]);
    expect(comparison.resolvedFlags).toEqual([]);
  });

  it("reports a removed paragraph's flags as resolved, at its before address", () => {
    const comparison = compareDocuments("# A\n\nSpeed MUST stay fast.\n", "# A\n");
    expect(comparison.removed.map((node) => node.coordinate)).toEqual(["§1a"]);
    expect(comparison.resolvedFlags).toEqual([
      { coordinate: "§1a", type: "AMBIGUOUS_TERM", message: 'Vague term "fast" needs a measurable target.' },
    ]);
    expect(comparison.newFlags).toEqual([]);
  });

  it("does not report later paragraphs as changed when a paragraph is inserted at the top", () => {
    const comparison = compareDocuments(BASE, `Scope: payments only.\n\n${BASE}`);
    expect(comparison.added.map((node) => node.coordinate)).toEqual(["§0a"]);
    expect(comparison.changed).toEqual([]);
    expect(comparison.removed).toEqual([]);
    expect(comparison.newFlags).toEqual([]);
    expect(comparison.resolvedFlags).toEqual([]);
  });

  it("does not report later paragraphs as changed when a paragraph shifts their letters in a section", () => {
    const after = BASE.replace("# Billing\n\n", "# Billing\n\nNew intro.\n\n");
    const comparison = compareDocuments(BASE, after);
    expect(comparison.added.map((node) => node.coordinate)).toEqual(["§1a"]);
    expect(comparison.changed).toEqual([]);
    expect(comparison.removed).toEqual([]);
  });

  it("matches a moved paragraph and heading by their text, so a reordered section is not added or removed", () => {
    const before = "# A\n\nP1\n\n# B\n\nP2\n";
    const after = "# B\n\nP2\n\n# A\n\nP1\n";
    expect(compareDocuments(before, after)).toMatchObject({
      added: [],
      removed: [],
      changed: [],
      newFlags: [],
      resolvedFlags: [],
    });
  });

  it("gives the same result on every run", () => {
    const first = compareDocuments(CONTRADICTION, FIXED);
    const second = compareDocuments(CONTRADICTION, FIXED);
    expect(second).toEqual(first);
    expect(JSON.stringify(second)).toBe(JSON.stringify(first));
    expect(renderComparison(second)).toBe(renderComparison(first));
  });

  it("applies an optional config to both versions, so a disabled flag type is absent from the result", () => {
    const before = "# Speed\n\nThe service MUST answer within 200 ms.\n";
    const after = `${before}\nThe UI MUST feel intuitive.\n`;
    expect(compareDocuments(before, after).newFlags.map((flag) => flag.type)).toEqual(["AMBIGUOUS_TERM"]);

    const configured = compareDocuments(before, after, { disable: ["AMBIGUOUS_TERM"] });
    expect(configured.added.map((node) => node.coordinate)).toEqual(["§1b"]);
    expect(configured.newFlags).toEqual([]);
    expect(configured.resolvedFlags).toEqual([]);
    expect(configured.afterScore).toBe(configured.beforeScore);
  });

  it("sorts every list by after-document order", () => {
    const before = "# A\n\nKeep this.\n\n# B\n\nSpeed MUST stay fast here.\n\nRoutes MUST stay quick.\n";
    const after = "# A\n\nThe UI MUST feel intuitive.\n\n# B\n\nSpeed MUST stay fast here.\n\nEase MUST stay simple.\n";
    const comparison = compareDocuments(before, after);
    const order = documentOrder(after);
    const positions = comparison.newFlags.map((flag) => order.get(flag.coordinate) ?? -1);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
    expect(comparison.newFlags.map((flag) => flag.coordinate)).toEqual(["§1a", "§2b"]);
    expect(comparison.resolvedFlags.map((flag) => flag.coordinate)).toEqual(["§2b"]);
  });
});

describe("renderComparison", () => {
  it("lists each non-empty section with its flags and changed paragraphs", () => {
    expect(renderComparison(compareDocuments(CONTRADICTION, FIXED))).toBe(
      [
        "0 new flags, 2 resolved, 0 added, 0 removed, 1 changed paragraph. Score 60 -> 100.",
        "",
        "### Resolved flags",
        '- §1.1a [CONTRADICTION] "Personal data retention MUST stay under 30 days" conflicts with "The team MUST keep personal data retention at 90 days" in §1.2a.',
        '- §1.2a [CONTRADICTION] "The team MUST keep personal data retention at 90 days" conflicts with "Personal data retention MUST stay under 30 days" in §1.1a.',
        "",
        "### Changed paragraphs",
        "- §1.2a",
      ].join("\n"),
    );
  });

  it("omits the sections that are empty", () => {
    const text = renderComparison(compareDocuments("# A\n\nSpeed MUST stay fast.\n", "# A\n"));
    expect(text).toContain("### Resolved flags\n");
    expect(text).not.toContain("### New flags");
    expect(text).not.toContain("### Changed paragraphs");
  });

  it("shows where a changed paragraph came from when its address moved", () => {
    const comparison = {
      ...compareDocuments(BASE, BASE),
      changed: [
        {
          beforeCoordinate: "§1a",
          afterCoordinate: "§1b",
          role: "Requirement" as const,
          beforeText: "x",
          afterText: "y",
        },
      ],
    };
    expect(renderComparison(comparison)).toContain("### Changed paragraphs\n- §1b (was §1a)");
  });
});

describe("compareDocuments: renumbered references", () => {
  it("does not report a contradiction as new and resolved when a heading insert renumbers its partner", () => {
    const before = "# Spec\n\n## A\n\nPersonal data retention MUST stay under 30 days.\n\n## B\n\nThe team MUST keep personal data retention at 90 days.\n";
    const after = "# Spec\n\n## Intro\n\nContext only.\n\n## A\n\nPersonal data retention MUST stay under 30 days.\n\n## B\n\nThe team MUST keep personal data retention at 90 days.\n";
    const result = compareDocuments(before, after);
    expect(result.newFlags.filter((flag) => flag.type === "CONTRADICTION")).toEqual([]);
    expect(result.resolvedFlags.filter((flag) => flag.type === "CONTRADICTION")).toEqual([]);
  });
});
