import { describe, it, expect } from "vitest";
import { computeAuditFlags, flattenNodes, parseDocument } from "../src/index.js";
import { claimOf, classificationFlags, quantityMatches, splitSentences } from "../src/ast/classifier.js";
import { proseForAudit, visibleText } from "../src/ast/markdown.js";
import { smellFlags, undefinedAcronymFlags } from "../src/analyzers/smells.js";
import { vagueTermFlags } from "../src/analyzers/audit.js";

function messagesOf(markdown: string): string[] {
  const tree = parseDocument(markdown);
  return [...computeAuditFlags(tree).values()].flat().map((flag) => flag.message);
}

describe("code spans protect their contents from opening a comment", () => {
  it("a span that holds a whole comment example keeps the text after it", () => {
    const text = "Use `<!-- example -->` to hide text. The pipeline takes 300 ms.";
    expect(visibleText(text)).toContain("The pipeline takes 300 ms.");
    expect(proseForAudit(text)).toContain("The pipeline takes 300 ms.");
  });

  it("a span that crosses a line end inside a paragraph does not open a comment", () => {
    const markdown = "# A\n\nType `<!--\nexample` to start a note.\n\nThe pipeline takes 300 ms.\n";
    const nodes = flattenNodes(parseDocument(markdown));
    expect(nodes.map((node) => node.coordinate)).toEqual(["§1", "§1a", "§1b"]);
    expect(proseForAudit("Type `<!--\nexample` to start. It takes 300 ms.")).toContain("It takes 300 ms.");
    expect(visibleText("Type `<!--\nexample` to start. It takes 300 ms.")).toContain("It takes 300 ms.");
  });

  it("a backtick with no closer in the paragraph is literal, so a real comment still opens", () => {
    const markdown = "# A\n\nPress ` then <!--\nhidden\n\nstill hidden -->\n\nVisible.\n";
    const nodes = flattenNodes(parseDocument(markdown));
    expect(nodes.map((node) => node.coordinate)).toEqual(["§1", "§1a", "§1b"]);
  });
});

describe("Markdown table rows are not sentences", () => {
  const table = [
    "| Prefix | Rule |",
    "| --- | --- |",
    "| `Placeholder` | Placeholder words: TBD, TBC. The system SHALL flag etc. and/or always where applicable. |",
    "| R18 | The tool SHALL parse and MUST emit 200 KB faster. |",
  ].join("\n");

  it("smell, vague-term, and claim checks skip table rows", () => {
    expect(smellFlags(table)).toEqual([]);
    expect(vagueTermFlags("| Key | Meaning |\n|---|---|\n| a | The cache SHALL be fast. |")).toEqual([]);
    expect(classificationFlags("Claim", [], table)).toEqual([]);
  });

  it("a table written without outer pipes is dropped too", () => {
    expect(smellFlags("Key | Meaning\n---|---\nTBD | the value SHALL be etc.")).toEqual([]);
    expect(smellFlags("---|:---:\n")).toEqual([]);
  });

  it("prose next to a table is still checked", () => {
    expect(smellFlags("| a | b |\n|---|---|\n\nThe cache SHALL store TBD entries.")).toHaveLength(1);
  });
});

describe("decades are not seconds", () => {
  it("1980s, 1970s, 2020s, and '80s are not quantities", () => {
    for (const text of ["the 1980s", "the 1970s look", "the 2020s", "the '80s"]) {
      expect(quantityMatches(text)).toEqual([]);
    }
    expect(classificationFlags("Claim", [], "Inspired by 1980s workstations.")).toEqual([]);
  });

  it("a real seconds value still counts", () => {
    expect(quantityMatches("It took 10s.").map((match) => match[0])).toEqual(["10s"]);
    expect(quantityMatches("It took 1980 s.").map((match) => match[0])).toEqual(["1980 s"]);
    expect(quantityMatches("The job finishes in 1800s or 1200s.").map((match) => match[0])).toEqual(["1800s", "1200s"]);
  });
});

describe("placeholders", () => {
  it("a quoted TBD names the rule, so it is not flagged", () => {
    expect(smellFlags('The linter SHALL flag the word "TBD" in requirements.')).toEqual([]);
    expect(smellFlags("Write \u201cTBC\u201d only in drafts.")).toEqual([]);
    expect(smellFlags("Use `TBD` as the marker.")).toEqual([]);
  });

  it("a bare TBD is still a placeholder", () => {
    expect(smellFlags("The retention period SHALL be TBD.")).toEqual([
      { type: "REQUIREMENT_SMELL", message: 'Placeholder "TBD" leaves the requirement incomplete.' },
    ]);
  });
});

describe("R37 skips EARS and documentation keywords", () => {
  it("THE SYSTEM SHALL and ACTION REQUIRED are not acronyms", () => {
    const tree = parseDocument("# A\n\nWHEN a file opens, THE SYSTEM SHALL parse it.\n\n**ACTION REQUIRED:** Reviewers MUST sign off. NOTE: TODO FIXME INFO WARN.\n");
    const flags = [...undefinedAcronymFlags(flattenNodes(tree)).values()].flat();
    expect(flags).toEqual([]);
  });

  it("an undefined acronym is still flagged", () => {
    const tree = parseDocument("# A\n\nThe QZX service SHALL reply.\n");
    const flags = [...undefinedAcronymFlags(flattenNodes(tree)).values()].flat();
    expect(flags.map((flag) => flag.message)).toEqual(['INCOSE R37 acronym "QZX" is never defined.']);
  });
});

describe("UNVERIFIED_CLAIM", () => {
  it("the same numeric claim in two sentences of one node is flagged once", () => {
    const flags = classificationFlags("Claim", [], "Files up to 200 KB load. Larger than 200 KB is refused.");
    expect(flags.map((flag) => flag.message)).toEqual([
      'Numeric claim "200 KB" has no citation, evidence link, or § reference.',
    ]);
  });

  it("a comparative adjective after a determiner describes a thing", () => {
    expect(claimOf("Analyze Requirements is the slower pass that uses an LLM.")).toBeNull();
    expect(classificationFlags("Claim", [], "It is the slower pass that uses an LLM.")).toEqual([]);
  });

  it("a comparative that compares is still a claim", () => {
    expect(claimOf("The new cache is faster.")).toEqual({ kind: "comparative", trigger: "faster" });
    expect(claimOf("This is the faster than average path.")).toEqual({ kind: "comparative", trigger: "faster" });
    expect(claimOf("The cache reduces load.")).toEqual({ kind: "comparative", trigger: "reduces" });
  });
});

describe("sentence splitting", () => {
  it('"No." ends a sentence unless a number follows', () => {
    expect(splitSentences("The fallback is No. The cache SHALL store 5 entries.")).toEqual([
      "The fallback is No.",
      "The cache SHALL store 5 entries.",
    ]);
    expect(splitSentences("See No. 5 for details.")).toEqual(["See No. 5 for details."]);
  });

  it('a label letter such as "option A." ends a sentence, and initials do not', () => {
    expect(splitSentences("We chose option A. The cache SHALL hold 5 entries.")).toEqual([
      "We chose option A.",
      "The cache SHALL hold 5 entries.",
    ]);
    expect(splitSentences("Use plan A. The ledger SHALL answer.")).toEqual(["Use plan A.", "The ledger SHALL answer."]);
    expect(splitSentences("Ask J. Smith about it.")).toEqual(["Ask J. Smith about it."]);
    expect(splitSentences("Written by A. A. Milne in 1926.")).toEqual(["Written by A. A. Milne in 1926."]);
  });
});

describe("real-doc phrasing", () => {
  it("README-style table rows and a decade reference give no findings", () => {
    const markdown = [
      "# Spec",
      "",
      "Inspired by 1980s workstations.",
      "",
      "| Token | What it does |",
      "| --- | --- |",
      "| `Spec.Audit` | Flags placeholders (TBD), etc., and/or, always, 200 KB, 200 KB. |",
      "",
    ].join("\n");
    expect(messagesOf(markdown)).toEqual([]);
  });
});
