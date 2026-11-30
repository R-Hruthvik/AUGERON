import { describe, it, expect } from "vitest";
import {
  BUILTIN_REGISTRY,
  applyFlags,
  computeAuditFlags,
  createWorkbenchState,
  flattenNodes,
  parseDocument,
  runLine,
} from "../src/index.js";
import { citeVerifyFlags } from "../src/analyzers/audit.js";
import type { DocumentTree, NodeFlag } from "../src/types.js";

interface Found {
  coordinate: string;
  flag: NodeFlag;
}

/** Every flag from the parser, then the same check from Spec.Audit and Cite.Verify. Each path must agree. */
function allFlagPaths(markdown: string): { parsed: Found[]; audited: Found[]; cited: Found[] } {
  const tree = parseDocument(markdown);
  const toFound = (flagsById: ReadonlyMap<string, NodeFlag[]>, source: DocumentTree): Found[] =>
    flattenNodes(applyFlags(source, flagsById)).flatMap((node) =>
      node.flags.map((flag) => ({ coordinate: node.coordinate, flag })),
    );
  return {
    parsed: flattenNodes(tree).flatMap((node) => node.flags.map((flag) => ({ coordinate: node.coordinate, flag }))),
    audited: toFound(computeAuditFlags(tree), tree),
    cited: toFound(citeVerifyFlags(tree), tree),
  };
}

/** Asserts that the parser, Spec.Audit, and Cite.Verify all produce the same flags, and returns them. */
function flagsOf(markdown: string): Found[] {
  const { parsed, audited, cited } = allFlagPaths(markdown);
  expect(parsed.map(describeFound)).toEqual(audited.map(describeFound));
  expect(cited.map(describeFound)).toEqual(audited.map(describeFound));
  return audited;
}

function describeFound(item: Found): string {
  return `${item.coordinate} ${item.flag.type} ${item.flag.message}`;
}

describe("CommonMark link reference definitions count as references (#8)", () => {
  it("resolves a cited [1] against a definition paragraph, with no flags on either node", () => {
    expect(flagsOf("# Spec\n\nLatency is 40 ms [1].\n\n[1]: https://example.com/bench\n")).toEqual([]);
  });

  it("never flags a definition paragraph with BROKEN_REF, even when nothing cites its label", () => {
    const found = flagsOf("# Spec\n\nLatency is 40 ms.\n\n[9]: https://example.com/unused\n");
    expect(found.filter((item) => item.flag.type === "BROKEN_REF")).toEqual([]);
  });

  it("still flags a cited key that has no definition, on the citing paragraph only", () => {
    const found = flagsOf("# Spec\n\nLatency is 40 ms [2].\n\n[1]: https://example.com/bench\n");
    expect(found.map(describeFound)).toEqual([
      "§1a BROKEN_REF Citation [2] has no matching entry in the references section.",
    ]);
  });

  it("ignores a definition-like line inside a code fence, so the citation stays broken", () => {
    const found = flagsOf("# Spec\n\nSee [1].\n\n```\n[1]: https://example.com/bench\n```\n");
    expect(found.map((item) => `${item.coordinate} ${item.flag.type}`)).toEqual(["§1a BROKEN_REF"]);
  });
});

describe("GFM footnotes count as citations (#8)", () => {
  it("counts a footnote reference with a definition as a citation, with no UNVERIFIED_CLAIM and no BROKEN_REF", () => {
    expect(flagsOf("# Spec\n\nLatency is 40 ms[^1].\n\n[^1]: Bench report, https://example.com\n")).toEqual([]);
  });

  it("flags a footnote reference with no definition as BROKEN_REF, and does not also flag the claim", () => {
    const found = flagsOf("# Spec\n\nLatency is 40 ms[^1].\n");
    expect(found.map((item) => `${item.coordinate} ${item.flag.type} ${item.flag.message}`)).toEqual([
      "§1a BROKEN_REF Footnote [^1] has no matching definition.",
    ]);
  });
});

describe("named reference links count as evidence (#8)", () => {
  it("treats [bench report][b] as an evidence link when [b] is defined", () => {
    expect(flagsOf("# Spec\n\nLatency is 40 ms, see [bench report][b].\n\n[b]: https://example.com/bench\n")).toEqual([]);
  });

  it("does not treat a reference link whose label has no definition as evidence", () => {
    const found = flagsOf("# Spec\n\nLatency is 40 ms, see [bench report][b].\n");
    expect(found.map((item) => item.flag.type)).toEqual(["UNVERIFIED_CLAIM"]);
  });
});

describe("references sections keep their behavior (#8)", () => {
  it("resolves a [1] citation against a '[1] Title, url' entry in a References section", () => {
    const markdown = "# Spec\n\nLatency is 40 ms [1].\n\n## References\n\n[1] Bench report, https://example.com/bench\n";
    expect(flagsOf(markdown)).toEqual([]);
  });
});

describe("Spec.Audit summary counts contradictions as pairs (#9)", () => {
  it("shows the number of conflicting node pairs and then the flags beside them", async () => {
    // Two conflicting pairs: latency at §1a and §2a, and session logging at §3a and §4a.
    const markdown = [
      "# A",
      "",
      "The system SHALL respond within 50 ms.",
      "",
      "# B",
      "",
      "Responses take 200 ms.",
      "",
      "# C",
      "",
      "Session tokens MUST NOT be logged.",
      "",
      "# D",
      "",
      "Session tokens SHALL be logged.",
      "",
    ].join("\n");
    const result = await runLine(createWorkbenchState(parseDocument(markdown)), "Spec.Audit", BUILTIN_REGISTRY);
    const body = result.log.at(-1)?.body.split("\n") ?? [];
    const summary = body[1] ?? "";
    expect(summary).toContain("CONTRADICTION: 2 pairs (4 flags)");
    expect(body.filter((line) => line.includes("[CONTRADICTION]"))).toHaveLength(4);
  });
});
