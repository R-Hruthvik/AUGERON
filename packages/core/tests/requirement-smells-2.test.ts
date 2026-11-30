import { describe, it, expect } from "vitest";
import { computeAuditFlags, flattenNodes, parseDocument } from "../src/index.js";
import {
  MAX_DUPLICATE_FLAGS,
  bcp14CaseFlags,
  smellMessagesIn,
  duplicateRequirementFlags,
  smellFlags,
} from "../src/analyzers/smells.js";
import { vagueTermsIn } from "../src/analyzers/vague.js";
import { sentenceMatches } from "../src/analyzers/sentenceMatch.js";
import type { DocNode, DocumentTree, NodeFlag } from "../src/types.js";

/** REQUIREMENT_SMELL messages for one node's text. */
function smells(text: string): string[] {
  return smellFlags(text).map((flag) => flag.message);
}

/** The node at a § coordinate. Throws when none exists, so a wrong expectation fails loudly. */
function nodeAt(tree: DocumentTree, coordinate: string): DocNode {
  const found = flattenNodes(tree).find((node) => node.coordinate === coordinate);
  if (found === undefined) throw new Error(`no node at ${coordinate}`);
  return found;
}

/** The node whose text starts with `prefix`. Comment blocks are nodes too, so use this when a comment sits nearby. */
function nodeStarting(tree: DocumentTree, prefix: string): DocNode {
  const found = flattenNodes(tree).find((node) => node.rawText.startsWith(prefix));
  if (found === undefined) throw new Error(`no node starts with ${prefix}`);
  return found;
}

/** Messages of every R30 duplicate flag on one node. */
function r30MessagesAt(flags: ReadonlyMap<string, readonly NodeFlag[]>, node: DocNode): string[] {
  return (flags.get(node.id) ?? []).map((flag) => flag.message).filter((message) => message.includes("R30"));
}

/** Every BCP 14 keyword message in a document, in document order. */
function bcpMessages(markdown: string): string[] {
  const nodes = flattenNodes(parseDocument(markdown));
  const flags = bcp14CaseFlags(nodes);
  return nodes.flatMap((node) => (flags.get(node.id) ?? []).map((flag) => flag.message));
}

const ABSOLUTE = (phrase: string): string => `INCOSE R26 absolute "${phrase}": give a measurable bound.`;
const ESCAPE = (phrase: string): string => `INCOSE R8 escape clause "${phrase}": state the condition.`;

describe("absolutes (INCOSE R26)", () => {
  it.each([
    ["always", "The cache SHALL always serve the newest entry."],
    ["every time", "The cache SHALL refresh every time a key changes."],
    ["at all times", "The cache SHALL hold the lock at all times."],
    ["100%", "The cache SHALL serve 100% of reads."],
  ])("flags %s in a modal sentence", (phrase, text) => {
    expect(smells(text)).toEqual([ABSOLUTE(phrase)]);
  });

  it("flags never when it is not after MUST or SHALL", () => {
    expect(smells("The cache SHALL expire entries, and it never retries.")).toEqual([ABSOLUTE("never")]);
  });

  it("does not flag never after MUST, because that is a prohibition", () => {
    expect(smells("The system MUST never log secrets.")).toEqual([]);
  });

  it("does not flag never after lowercase must or shall either", () => {
    expect(smells("The system must never log secrets.")).toEqual([]);
    expect(smells("The system shall never log secrets.")).toEqual([]);
  });

  it("still flags always after MUST, because only never is exempt", () => {
    expect(smells("The system MUST always log errors.")).toEqual([ABSOLUTE("always")]);
  });

  it("writes the phrase in lowercase and matches case-insensitively", () => {
    expect(smells("The system SHALL ALWAYS log errors.")).toEqual([ABSOLUTE("always")]);
    expect(smells("The system SHALL refresh EVERY   TIME a key changes.")).toEqual([ABSOLUTE("every time")]);
  });

  it("flags 100 % with a space before the percent sign", () => {
    expect(smells("The cache SHALL serve 100 % of reads.")).toEqual([ABSOLUTE("100 %")]);
  });

  it("does not flag 100% that is followed by a unit word", () => {
    expect(smells("The cache SHALL flush 100% seconds after a write.")).toEqual([]);
  });

  it("flags 100% that is followed by percent, because percent is not a unit here", () => {
    expect(smells("The cache SHALL flush 100% percent of writes.")).toEqual([ABSOLUTE("100%")]);
  });

  it("does not flag a word that only contains the phrase", () => {
    expect(smells("The cache SHALL retry, nevertheless.")).toEqual([]);
    expect(smells("The cache SHALL read 1100% of keys.")).toEqual([]);
  });

  it("does not flag an absolute in a non-modal sentence", () => {
    expect(smells("Some users always log in from the office.")).toEqual([]);
  });

  it("does not flag an absolute in a code span", () => {
    expect(smells("The cache SHALL run `always` nightly.")).toEqual([]);
  });

  it("reports each distinct phrase once per node", () => {
    expect(smells("The cache SHALL always refresh. The cache SHALL always log, every time.")).toEqual([
      ABSOLUTE("always"),
      ABSOLUTE("every time"),
    ]);
  });
});

describe("escape clauses (INCOSE R8)", () => {
  it.each([
    ["where applicable", "The cache SHALL expire entries where applicable."],
    ["as necessary", "The cache SHALL refresh keys as necessary."],
    ["if practicable", "The cache SHALL compress logs if practicable."],
  ])("flags %s in a modal sentence", (phrase, text) => {
    expect(smells(text)).toEqual([ESCAPE(phrase)]);
  });

  it("does not flag an escape clause in a non-modal sentence", () => {
    expect(smells("Expire entries where applicable.")).toEqual([]);
  });

  it.each([
    ["if possible", "The cache SHALL retry if possible."],
    ["as appropriate", "The cache SHALL retry as appropriate."],
    ["where possible", "The cache SHALL compress where possible."],
  ])("does not double-flag %s, which AMBIGUOUS_TERM already catches", (phrase, text) => {
    expect(vagueTermsIn(text)).toEqual([phrase]);
    expect(smells(text)).toEqual([]);
  });
});

describe("duplicate requirements (INCOSE R30)", () => {
  const TWO_HEADINGS = [
    "# Cache",
    "",
    "## Expiry",
    "",
    "The cache SHALL expire entries after 5 minutes.",
    "",
    "## Refresh",
    "",
    "The cache SHALL expire entries after 5 minutes.",
  ].join("\n");

  it("flags the second occurrence under another heading and names the first", () => {
    const tree = parseDocument(TWO_HEADINGS);
    const flags = computeAuditFlags(tree);
    expect(r30MessagesAt(flags, nodeAt(tree, "§1.1a"))).toEqual([]);
    expect(r30MessagesAt(flags, nodeAt(tree, "§1.2a"))).toEqual(["INCOSE R30 duplicate of §1.1a."]);
  });

  it("names the first occurrence for every later copy, once per node", () => {
    const md = `${TWO_HEADINGS}\n\n## Third\n\nThe cache SHALL expire entries after 5 minutes.`;
    const tree = parseDocument(md);
    const flags = computeAuditFlags(tree);
    expect(r30MessagesAt(flags, nodeAt(tree, "§1.2a"))).toEqual(["INCOSE R30 duplicate of §1.1a."]);
    expect(r30MessagesAt(flags, nodeAt(tree, "§1.3a"))).toEqual(["INCOSE R30 duplicate of §1.1a."]);
  });

  it("ignores case, extra whitespace, and trailing punctuation", () => {
    const md = [
      "# Cache",
      "",
      "The cache SHALL expire entries after 5 minutes.",
      "",
      "the  CACHE SHALL expire entries after 5 minutes;",
    ].join("\n");
    const tree = parseDocument(md);
    expect(r30MessagesAt(computeAuditFlags(tree), nodeAt(tree, "§1b"))).toEqual(["INCOSE R30 duplicate of §1a."]);
  });

  it("ignores § coordinates when it compares two sentences", () => {
    const md = [
      "# Cache",
      "",
      "The cache SHALL expire entries after 5 minutes, see §1a.",
      "",
      "The cache SHALL expire entries after 5 minutes, see §9.2b.",
    ].join("\n");
    const tree = parseDocument(md);
    expect(r30MessagesAt(computeAuditFlags(tree), nodeAt(tree, "§1b"))).toEqual(["INCOSE R30 duplicate of §1a."]);
  });

  it("flags a repeat inside the same paragraph against that paragraph", () => {
    const md = "# Cache\n\nThe cache SHALL expire after 5 minutes. The cache SHALL expire after 5 minutes.";
    const tree = parseDocument(md);
    expect(r30MessagesAt(computeAuditFlags(tree), nodeAt(tree, "§1a"))).toEqual(["INCOSE R30 duplicate of §1a."]);
  });

  it("ignores a repeated sentence that is not a requirement", () => {
    const md = "# Cache\n\nThe cache expires entries after 5 minutes.\n\nThe cache expires entries after 5 minutes.";
    const tree = parseDocument(md);
    expect(r30MessagesAt(computeAuditFlags(tree), nodeAt(tree, "§1b"))).toEqual([]);
  });

  it("ignores a copy inside a code fence", () => {
    const md = [
      "# Cache",
      "",
      "The cache SHALL expire entries after 5 minutes.",
      "",
      "## Example",
      "",
      "```md",
      "The cache SHALL expire entries after 5 minutes.",
      "```",
    ].join("\n");
    const tree = parseDocument(md);
    for (const node of flattenNodes(tree)) {
      expect(r30MessagesAt(computeAuditFlags(tree), node)).toEqual([]);
    }
  });

  it("does not flag sentences that differ in one word", () => {
    const md = "# A\n\nThe cache SHALL expire entries after 5 minutes.\n\nThe cache SHALL expire entries after 6 minutes.";
    const tree = parseDocument(md);
    expect(r30MessagesAt(computeAuditFlags(tree), nodeAt(tree, "§1b"))).toEqual([]);
  });

  it("lists at most MAX_DUPLICATE_FLAGS copies, then one notice, so the MCP response stays under its cap", () => {
    const copies = MAX_DUPLICATE_FLAGS + 5;
    const sections = Array.from({ length: copies + 1 }, (_, i) => `## S${i}\n\nThe cache SHALL expire entries after 5 minutes.`);
    const tree = parseDocument(`# Cache\n\n${sections.join("\n\n")}`);
    const nodes = flattenNodes(tree);
    const flags = duplicateRequirementFlags(nodes);
    const messages = nodes.flatMap((node) => r30MessagesAt(flags, node));
    expect(messages).toHaveLength(MAX_DUPLICATE_FLAGS + 1);
    expect(messages.filter((message) => message.includes("not listed"))).toEqual([
      `INCOSE R30 more duplicates not listed (limit ${MAX_DUPLICATE_FLAGS}).`,
    ]);
    expect(messages[0]).toMatch(/^INCOSE R30 duplicate of §1\.1a\.$/);
  });

  it("can be suppressed with augeron-disable-next", () => {
    const md = [
      "# Cache",
      "",
      "## Expiry",
      "",
      "The cache SHALL expire entries after 5 minutes.",
      "",
      "## Refresh",
      "",
      "<!-- augeron-disable-next REQUIREMENT_SMELL -->",
      "",
      "The cache SHALL expire entries after 5 minutes.",
    ].join("\n");
    const tree = parseDocument(md);
    const copies = flattenNodes(tree).filter((node) => node.rawText.startsWith("The cache SHALL expire"));
    const copy = copies[1];
    if (copy === undefined) throw new Error("expected a second copy");
    expect(r30MessagesAt(computeAuditFlags(tree), copy)).toEqual([]);
    expect(r30MessagesAt(duplicateRequirementFlags(flattenNodes(tree)), copy)).toEqual([
      "INCOSE R30 duplicate of §1.1a.",
    ]);
  });
});

describe("RFC 8174 keyword case (BCP 14)", () => {
  const BOILERPLATE =
    'The key words "MUST", "MUST NOT", "SHALL", and "SHOULD" are to be interpreted as described in BCP 14 ' +
    "when, and only when, they appear in all capitals.";

  it("is silent without boilerplate, even for mixed-case forms", () => {
    expect(bcpMessages("# Scope\n\nThe system Must log errors and MUST not log secrets.")).toEqual([]);
  });

  it("flags a mixed-case MUST not once the boilerplate is present", () => {
    const md = `# Scope\n\n${BOILERPLATE}\n\nThe cache MUST not expire early.`;
    expect(bcpMessages(md)).toEqual(['RFC 8174 keyword "MUST not": write "MUST NOT".']);
  });

  it("flags mixed-case Must and Shall in the middle of a sentence", () => {
    const md = `# Scope\n\n${BOILERPLATE}\n\nThe cache Must expire entries. The cache Shall log errors.`;
    expect(bcpMessages(md)).toEqual([
      'RFC 8174 keyword "Must": write "MUST".',
      'RFC 8174 keyword "Shall": write "SHALL".',
    ]);
  });

  it("flags SHALL not and SHOULD Not, which are not all capitals", () => {
    const md = `# Scope\n\n${BOILERPLATE}\n\nThe cache SHALL not expire. The cache SHOULD Not log.`;
    expect(bcpMessages(md)).toEqual([
      'RFC 8174 keyword "SHALL not": write "SHALL NOT".',
      'RFC 8174 keyword "SHOULD Not": write "SHOULD NOT".',
    ]);
  });

  it("flags a capitalized keyword that starts a sentence, including a question", () => {
    const md = `# Scope\n\n${BOILERPLATE}\n\nMust log errors. Should the cache fail, alert the team?`;
    expect(bcpMessages(md)).toEqual([
      'RFC 8174 keyword "Must": write "MUST".',
      'RFC 8174 keyword "Should": write "SHOULD".',
    ]);
  });

  it("flags an all-caps keyword that starts a sentence with a lowercase not", () => {
    const md = `# Scope\n\n${BOILERPLATE}\n\nMUST not log secrets.`;
    expect(bcpMessages(md)).toEqual(['RFC 8174 keyword "MUST not": write "MUST NOT".']);
  });

  it("does not flag the all-caps forms or lowercase must and should", () => {
    const md = `# Scope\n\n${BOILERPLATE}\n\nThe cache MUST NOT expire. The cache must not expire. The cache should log.`;
    expect(bcpMessages(md)).toEqual([]);
  });

  it("is turned on by RFC 2119 or RFC 8174 as well as BCP 14", () => {
    expect(bcpMessages("# A\n\nSee RFC 2119 for the terms.\n\nThe cache Must expire.")).toEqual([
      'RFC 8174 keyword "Must": write "MUST".',
    ]);
    expect(bcpMessages("# A\n\nSee RFC 8174 for the terms.\n\nThe cache Must expire.")).toEqual([
      'RFC 8174 keyword "Must": write "MUST".',
    ]);
  });

  it("does not turn on for boilerplate that is only inside a code fence", () => {
    const md = `# A\n\n\`\`\`md\n${BOILERPLATE}\n\`\`\`\n\nThe cache Must expire.`;
    expect(bcpMessages(md)).toEqual([]);
  });

  it("attributes a mixed-case keyword to its own sentence in the f view and the checklist", () => {
    const md = `# A\n\n${BOILERPLATE}\n\nThe cache MUST NOT expire. The cache Must log errors.`;
    const tree = parseDocument(md);
    const node = nodeStarting(tree, "The cache MUST NOT");
    expect(sentenceMatches("The cache MUST NOT expire.", "REQUIREMENT_SMELL", node, new Set())).toBe(false);
    expect(sentenceMatches("The cache Must log errors.", "REQUIREMENT_SMELL", node, new Set())).toBe(true);
  });

  it("suppresses a mixed-case keyword with augeron-disable-next", () => {
    const plain = `# A\n\n${BOILERPLATE}\n\nThe cache Must expire.`;
    const muted = `# A\n\n${BOILERPLATE}\n\n<!-- augeron-disable-next REQUIREMENT_SMELL -->\n\nThe cache Must expire.`;
    const plainTree = parseDocument(plain);
    const mutedTree = parseDocument(muted);
    expect(computeAuditFlags(plainTree).get(nodeStarting(plainTree, "The cache Must").id)?.map((flag) => flag.message))
      .toEqual(['RFC 8174 keyword "Must": write "MUST".']);
    expect(computeAuditFlags(mutedTree).get(nodeStarting(mutedTree, "The cache Must").id)).toEqual([]);
  });
});

describe("message length, suppression, and determinism", () => {
  it("keeps every message under 70 characters", () => {
    const sample = [
      "The cache SHALL always serve 100 % of reads, where applicable, and SHALL never stop.",
      "The system MUST not log TBD values, etc., and/or the like, and so on, every time.",
      "The cache Must and SHALL not expire at all times, as necessary, if practicable.",
    ].join(" ");
    const boiler = `# A\n\nSee BCP 14.\n\n${sample}`;
    const messages = [...smellFlags(sample).map((flag) => flag.message), ...bcpMessages(boiler)];
    expect(messages.length).toBeGreaterThan(0);
    for (const message of messages) expect(message.length).toBeLessThan(70);
  });

  it("suppresses an absolute with augeron-disable-next", () => {
    const plain = "# A\n\nThe cache SHALL always refresh.\n";
    const muted = "# A\n\n<!-- augeron-disable-next REQUIREMENT_SMELL -->\n\nThe cache SHALL always refresh.\n";
    const plainTree = parseDocument(plain);
    const mutedTree = parseDocument(muted);
    expect(computeAuditFlags(plainTree).get(nodeStarting(plainTree, "The cache").id)?.map((f) => f.message))
      .toEqual([ABSOLUTE("always")]);
    expect(computeAuditFlags(mutedTree).get(nodeStarting(mutedTree, "The cache").id)).toEqual([]);
  });

  it("returns the same duplicate and keyword flags on every run", () => {
    const md = "# A\n\nThe cache SHALL expire.\n\n# B\n\nThe cache SHALL expire.\n\nThe cache Must log.";
    const nodes = flattenNodes(parseDocument(md));
    expect(duplicateRequirementFlags(nodes)).toEqual(duplicateRequirementFlags(nodes));
    expect(bcp14CaseFlags(nodes)).toEqual(bcp14CaseFlags(nodes));
  });
});

describe("reviewer follow-ups", () => {
  it("does not read a hyphenated compound such as always-on as an absolute", () => {
    expect(smellMessagesIn("The proxy SHALL run in always-on mode.").filter((m) => m.includes("R26"))).toEqual([]);
  });

  it("does not flag MoSCoW labels as mixed-case keywords", () => {
    const tree = parseDocument("# S\n\nThis spec uses BCP 14 keywords.\n\nMust have: export. Should have: import.\n");
    const flags = [...bcp14CaseFlags(flattenNodes(tree)).values()].flat();
    expect(flags).toEqual([]);
  });
});
