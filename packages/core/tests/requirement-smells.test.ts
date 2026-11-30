import { describe, it, expect } from "vitest";
import {
  BUILTIN_REGISTRY,
  computeAuditFlags,
  createWorkbenchState,
  flattenNodes,
  parseDocument,
  runLine,
} from "../src/index.js";
import { sentenceMatches } from "../src/analyzers/sentenceMatch.js";
import { smellFlags } from "../src/analyzers/smells.js";
import { vagueTermsIn } from "../src/analyzers/vague.js";
import type { DocNode, NodeFlag } from "../src/types.js";

/** REQUIREMENT_SMELL messages for one node's text. */
function smells(text: string): string[] {
  return smellFlags(text).map((flag) => flag.message);
}

const PLACEHOLDER = (term: string): string => `Placeholder "${term}" leaves the requirement incomplete.`;
const ETC = 'INCOSE R9 open-ended clause "etc.": list every item.';
const AND_OR = 'INCOSE R17/R19 combinator "and/or": say "and" or "or".';
const COMPOUND = "INCOSE R18 compound: one SHALL or MUST per requirement.";

describe("placeholders (NASA ARM)", () => {
  it.each(["TBD", "TBC", "TBR", "TBS"])("flags %s in a modal sentence", (term) => {
    expect(smells(`The cache SHALL expire after ${term} seconds.`)).toEqual([PLACEHOLDER(term)]);
  });

  it("flags a placeholder once per node, however often it repeats", () => {
    expect(smells("The cache SHALL expire after TBD seconds. The cache MUST refresh after TBD seconds.")).toEqual([
      PLACEHOLDER("TBD"),
    ]);
  });

  it("flags a placeholder in a sentence with no modal keyword too", () => {
    expect(smells("The timeout is TBD.")).toEqual([PLACEHOLDER("TBD")]);
  });

  it("does not flag a lowercase tbd, because the match is case-sensitive", () => {
    expect(smells("The cache shall expire after tbd seconds, and the rule is open.")).toEqual([]);
  });

  it("does not flag a placeholder inside backticks", () => {
    expect(smells("The cache SHALL write `TBD` to the log.")).toEqual([]);
  });

  it("does not flag a placeholder that is only part of a longer word", () => {
    expect(smells("The cache SHALL use the TBDLATER policy.")).toEqual([]);
  });

  it("no longer lists TBD in AMBIGUOUS_TERM, so the word is not flagged twice", () => {
    expect(vagueTermsIn("The timeout is TBD and TBC.")).toEqual([]);
  });
});

describe("open-ended clauses (INCOSE R9)", () => {
  it.each([
    ["etc.", "The system SHALL store logs, metrics, etc."],
    ["and so on", "The system SHALL store logs, metrics, and so on."],
    ["including but not limited to", "The system SHALL accept cards, including but not limited to Visa."],
    ["and the like", "The system SHALL accept cards and the like."],
  ])("flags %s in a modal sentence", (phrase, text) => {
    expect(smells(text)).toEqual([
      `INCOSE R9 open-ended clause "${phrase}": list every item.`,
    ]);
  });

  it("matches case-insensitively", () => {
    expect(smells("The system SHALL store logs, metrics, AND SO ON.")).toEqual([
      'INCOSE R9 open-ended clause "and so on": list every item.',
    ]);
  });

  it("does not flag etc. in a non-modal sentence", () => {
    expect(smells("Logs, metrics, etc. are kept for audit.")).toEqual([]);
  });

  it("does not flag etc. in a code span", () => {
    expect(smells("The system SHALL run `etc.` nightly.")).toEqual([]);
  });

  it("does not flag etc. without a dot", () => {
    expect(smells("The system SHALL store logs, metrics, etc and more.")).toEqual([]);
  });
});

describe("combinator (INCOSE R17 and R19)", () => {
  it("flags and/or in a modal sentence", () => {
    expect(smells("The system SHALL accept cards and/or cash.")).toEqual([AND_OR]);
  });

  it("matches AND/OR in capitals", () => {
    expect(smells("The system SHALL accept cards AND/OR cash.")).toEqual([AND_OR]);
  });

  it("does not flag and/or in a code fence", () => {
    expect(smells("```\nThe system SHALL accept cards and/or cash.\n```")).toEqual([]);
  });

  it("does not flag and/or in a non-modal sentence", () => {
    expect(smells("Cards and/or cash are accepted at the desk.")).toEqual([]);
  });

  it("does not flag and/or inside a URL", () => {
    expect(smells("The system SHALL link to https://example.com/and/or/docs.")).toEqual([]);
  });
});

describe("compound requirement (INCOSE R18)", () => {
  it("flags two uppercase SHALL in one sentence", () => {
    expect(smells("The system SHALL log errors and SHALL alert operators.")).toEqual([COMPOUND]);
  });

  it("flags a SHALL and a MUST in one sentence", () => {
    expect(smells("The system SHALL log errors and MUST alert operators.")).toEqual([COMPOUND]);
  });

  it("does not flag one SHALL in a sentence", () => {
    expect(smells("The system SHALL log errors.")).toEqual([]);
  });

  it("counts MUST NOT as one MUST", () => {
    expect(smells("The system MUST NOT log secrets.")).toEqual([]);
  });

  it("does not count lowercase must or shall", () => {
    expect(smells("The system must log errors and must alert operators.")).toEqual([]);
  });

  it("does not flag one SHALL in each of two sentences", () => {
    expect(smells("The system SHALL log errors. The system SHALL alert operators.")).toEqual([]);
  });
});

describe("which sentences are requirements", () => {
  it("reads lowercase shall as a modal", () => {
    expect(smells("The system shall store logs, etc.")).toEqual([ETC]);
  });

  it("reads uppercase WILL as a modal", () => {
    expect(smells("The system WILL store logs, etc.")).toEqual([ETC]);
  });

  it("does not read lowercase will or may as a modal", () => {
    expect(smells("The system will store logs, etc.")).toEqual([]);
    expect(smells("Users may upload files, etc.")).toEqual([]);
  });

  it("does not read a heading as a requirement", () => {
    expect(smells("## The system SHALL store logs, etc.")).toEqual([]);
  });

  it("does not read an HTML comment as a requirement", () => {
    expect(smells("The system SHALL log errors. <!-- SHALL alert operators, etc. -->")).toEqual([]);
  });

  it("reads only the visible sentence when a comment sits in the same paragraph", () => {
    expect(smells("<!-- TBD -->\nThe cache SHALL expire after 5 minutes.")).toEqual([]);
  });
});

describe("audit and view integration", () => {
  const SPEC = [
    "# Cache",
    "",
    "The cache SHALL expire after TBD seconds.",
    "",
    "```md",
    "The cache SHALL accept cards and/or cash, etc.",
    "```",
  ].join("\n");

  function nodeStarting(prefix: string): DocNode {
    const found = flattenNodes(parseDocument(SPEC)).find((node) => node.rawText.startsWith(prefix));
    if (!found) throw new Error(`no node starts with ${prefix}`);
    return found;
  }

  function smellsOf(flags: readonly NodeFlag[] | undefined): string[] {
    return (flags ?? []).filter((flag) => flag.type === "REQUIREMENT_SMELL").map((flag) => flag.message);
  }

  it("flags the requirement paragraph in Spec.Audit and leaves the fence alone", () => {
    const tree = parseDocument(SPEC);
    const flags = computeAuditFlags(tree);
    expect(smellsOf(flags.get(nodeStarting("The cache SHALL expire").id))).toEqual([PLACEHOLDER("TBD")]);
    expect(smellsOf(flags.get(nodeStarting("```md").id))).toEqual([]);
  });

  it("counts the smell in the Spec.Audit summary line", async () => {
    const state = await runLine(createWorkbenchState(parseDocument(SPEC)), "Spec.Audit", BUILTIN_REGISTRY);
    expect(state.log.at(-1)?.body.split("\n")[1]).toBe("REQUIREMENT_SMELL: 1");
  });

  it("keeps the smell sentence under the f view when it is a requirement", () => {
    const node = nodeStarting("The cache SHALL expire");
    expect(sentenceMatches("The cache SHALL expire after TBD seconds.", "REQUIREMENT_SMELL", node, new Set())).toBe(true);
    expect(sentenceMatches("The cache SHALL expire after 5 minutes.", "REQUIREMENT_SMELL", node, new Set())).toBe(false);
  });

  it("returns the same flags on every run", () => {
    const text = "The system SHALL accept cards and/or cash, etc. and SHALL log TBD errors.";
    expect(smellFlags(text)).toEqual(smellFlags(text));
  });
});
