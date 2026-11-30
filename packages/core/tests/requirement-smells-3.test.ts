import { describe, it, expect } from "vitest";
import { applyFlags, computeAuditFlags, flattenNodes, parseDocument } from "../src/index.js";
import { sentenceMatches } from "../src/analyzers/sentenceMatch.js";
import {
  MAX_ACRONYM_FLAGS,
  smellFlags,
  smellMessagesIn,
  undefinedAcronymFlags,
} from "../src/analyzers/smells.js";

/** REQUIREMENT_SMELL messages for one node's text. */
function smells(text: string): string[] {
  return smellFlags(text).map((flag) => flag.message);
}

/** Messages of every R24 or R40 flag in a sentence. */
function sentenceSmells(sentence: string, code: "R24" | "R40"): string[] {
  return smellMessagesIn(sentence).filter((message) => message.includes(code));
}

/** R37 messages on each node of a document, keyed by § coordinate. Nodes without a flag are left out. */
function acronymsByCoordinate(markdown: string): Map<string, string[]> {
  const nodes = flattenNodes(parseDocument(markdown));
  const flags = undefinedAcronymFlags(nodes);
  const out = new Map<string, string[]>();
  for (const node of nodes) {
    const messages = (flags.get(node.id) ?? []).map((flag) => flag.message);
    if (messages.length > 0) out.set(node.coordinate, messages);
  }
  return out;
}

/** Every R37 message in a document, in document order. */
function acronymMessages(markdown: string): string[] {
  return [...acronymsByCoordinate(markdown).values()].flat();
}

/** CONTRADICTION flags after the audit, as coordinate, message, and the coordinate each one names. */
function contradictionsOf(markdown: string): { coordinate: string; message: string; related: string | undefined }[] {
  const tree = parseDocument(markdown);
  const audited = applyFlags(tree, computeAuditFlags(tree));
  return flattenNodes(audited).flatMap((node) =>
    node.flags
      .filter((flag) => flag.type === "CONTRADICTION")
      .map((flag) => ({ coordinate: node.coordinate, message: flag.message, related: flag.relatedCoordinate })),
  );
}

const PRONOUN = (pronoun: string): string => `INCOSE R24 pronoun "${pronoun}": name the subject.`;
const NO_UNIT = (number: string): string => `INCOSE R40 number ${number} has no unit.`;
const UNDEFINED = (acronym: string): string => `INCOSE R37 acronym "${acronym}" is never defined.`;

describe("pronoun subjects (INCOSE R24)", () => {
  it.each([
    ["It", "It SHALL log the result."],
    ["They", "They MAY retry the request."],
    ["This", "This MUST be logged."],
    ["That", "That SHOULD be reviewed."],
    ["These", "These WILL expire after a day."],
    ["Those", "Those REQUIRED fields must be sent."],
  ])("flags %s followed by a modal at the start of a sentence", (pronoun, text) => {
    expect(sentenceSmells(text, "R24")).toEqual([PRONOUN(pronoun)]);
  });

  it("flags a lowercase modal after the pronoun too, as the modal list already counts lowercase shall", () => {
    expect(sentenceSmells("It must stop.", "R24")).toEqual([PRONOUN("It")]);
  });

  it("does not flag This when a noun follows, such as This section SHALL or This document MUST", () => {
    expect(sentenceSmells("This section SHALL describe the retry policy.", "R24")).toEqual([]);
    expect(sentenceSmells("This document MUST be read first.", "R24")).toEqual([]);
  });

  it("does not flag a pronoun that is not followed by a modal", () => {
    expect(sentenceSmells("It is REQUIRED to log the result.", "R24")).toEqual([]);
  });

  it("does not flag a pronoun in the middle of a sentence", () => {
    expect(sentenceSmells("The log is kept, and it SHALL survive a restart.", "R24")).toEqual([]);
  });

  it("is reported through smellFlags with the same message", () => {
    expect(smells("## A\n\nIt SHALL log the result.")).toEqual([PRONOUN("It")]);
  });
});

describe("missing units after a bound (INCOSE R40)", () => {
  it("flags a bare number at the end of a sentence after at most", () => {
    expect(sentenceSmells("The queue SHALL hold at most 5000.", "R40")).toEqual([NO_UNIT("5000")]);
  });

  it("flags a bare number followed by a comma", () => {
    expect(sentenceSmells("The service SHALL retry up to 3, and log each attempt.", "R40")).toEqual([NO_UNIT("3")]);
  });

  it("flags a bare number followed by a conjunction, and both numbers of a range", () => {
    expect(sentenceSmells("The queue SHALL hold no less than 10 and no more than 20.", "R40")).toEqual([
      NO_UNIT("10"),
      NO_UNIT("20"),
    ]);
  });

  it("flags each bound phrase in the list: at least, within, under, over, exceed, exceeds", () => {
    expect(sentenceSmells("The pool SHALL keep at least 2.", "R40")).toEqual([NO_UNIT("2")]);
    expect(sentenceSmells("The cache SHALL refresh within 5.", "R40")).toEqual([NO_UNIT("5")]);
    expect(sentenceSmells("The job SHALL stop under 9.", "R40")).toEqual([NO_UNIT("9")]);
    expect(sentenceSmells("The job SHALL stop over 9.", "R40")).toEqual([NO_UNIT("9")]);
    expect(sentenceSmells("The queue SHALL NOT exceed 5000.", "R40")).toEqual([NO_UNIT("5000")]);
    expect(sentenceSmells("The queue SHALL reject any load that exceeds 5000.", "R40")).toEqual([NO_UNIT("5000")]);
  });

  it("flags a decimal number", () => {
    expect(sentenceSmells("The client SHALL wait within 1.5.", "R40")).toEqual([NO_UNIT("1.5")]);
  });

  it("flags a number followed by a preposition, because a preposition does not name a unit", () => {
    expect(sentenceSmells("The queue SHALL hold at most 5 per user.", "R40")).toEqual([NO_UNIT("5")]);
  });

  it("does not flag within 5 seconds, because seconds is the unit", () => {
    expect(sentenceSmells("The cache SHALL refresh within 5 seconds.", "R40")).toEqual([]);
  });

  it("does not flag a following noun, which counts as a unit", () => {
    expect(sentenceSmells("The queue SHALL hold at most 5000 entries.", "R40")).toEqual([]);
    expect(sentenceSmells("The gateway SHALL serve up to 3 users.", "R40")).toEqual([]);
  });

  it("does not flag a percent sign, with or without a space", () => {
    expect(sentenceSmells("The cache SHALL hold at most 5%.", "R40")).toEqual([]);
    expect(sentenceSmells("The cache SHALL hold at most 5 %.", "R40")).toEqual([]);
  });

  it("does not flag a currency sign before the number", () => {
    expect(sentenceSmells("The plan SHALL cost at most $5 per month.", "R40")).toEqual([]);
  });

  it("does not flag a number that a bound phrase does not directly introduce", () => {
    expect(sentenceSmells("The queue SHALL hold within a window of 5.", "R40")).toEqual([]);
  });

  it("does not flag a sentence with no modal keyword", () => {
    expect(sentenceSmells("The queue holds at most 5000.", "R40")).toEqual([]);
  });

  it("does not flag a word that only contains a bound phrase", () => {
    expect(sentenceSmells("The queue SHALL understand 5 formats.", "R40")).toEqual([]);
  });
});

describe("undefined acronyms (INCOSE R37)", () => {
  it("flags an acronym in a modal sentence that no text defines", () => {
    expect(acronymMessages("## A\n\nThe PSIRT SHALL respond within 2 days.\n")).toEqual([UNDEFINED("PSIRT")]);
  });

  it("flags only the first use of an undefined acronym", () => {
    const markdown = "## A\n\nThe team SHALL triage PSIRT reports.\n\n## B\n\nThe PSIRT MUST close them.\n";
    expect(acronymMessages(markdown)).toEqual([UNDEFINED("PSIRT")]);
    expect([...acronymsByCoordinate(markdown).keys()]).toEqual(["§1a"]);
  });

  it("accepts a Full Name (ACR) definition in visible prose", () => {
    const markdown =
      "## A\n\nThe Product Security Incident Response Team (PSIRT) reviews reports.\n\n" +
      "## B\n\nThe PSIRT SHALL respond within 2 days.\n";
    expect(acronymMessages(markdown)).toEqual([]);
  });

  it("accepts an ACR (Full Name) definition", () => {
    const markdown = "## A\n\nThe PSIRT (Product Security Incident Response Team) SHALL respond.\n";
    expect(acronymMessages(markdown)).toEqual([]);
  });

  it("accepts a definition that appears after the first use", () => {
    const markdown =
      "## A\n\nThe PSIRT SHALL respond within 2 days.\n\n## B\n\nProduct Security Incident Response Team (PSIRT) owns it.\n";
    expect(acronymMessages(markdown)).toEqual([]);
  });

  it("accepts an acronym that a heading defines with a colon or dash", () => {
    expect(acronymMessages("## PSIRT: Product Security Incident Response\n\nThe PSIRT SHALL respond.\n")).toEqual([]);
    expect(acronymMessages("## A\n\nThe PSIRT SHALL respond.\n\n## PSIRT - Product Security\n")).toEqual([]);
  });

  it("accepts an acronym that a table row defines with a colon", () => {
    const markdown = "## A\n\n| Term | Meaning |\n| --- | --- |\n| PSIRT: | Product Security Incident Response Team |\n\n## B\n\nThe PSIRT SHALL respond.\n";
    expect(acronymMessages(markdown)).toEqual([]);
  });

  it("does not accept a parenthesized name whose initials do not spell the acronym", () => {
    expect(acronymMessages("## A\n\nOur Security Team (PSIRT) SHALL respond.\n")).toEqual([UNDEFINED("PSIRT")]);
  });

  it("does not flag API, which is a common acronym", () => {
    expect(acronymMessages("## A\n\nThe API SHALL return JSON over HTTPS.\n")).toEqual([]);
  });

  it("does not flag a common acronym with trailing digits, such as HTTP2", () => {
    expect(acronymMessages("## A\n\nThe server SHALL speak HTTP2.\n")).toEqual([]);
  });

  it("does not flag BCP 14 keywords, EARS keywords, or placeholders", () => {
    expect(acronymMessages("## A\n\nThe client MUST NOT retry.\n")).toEqual([]);
    expect(acronymMessages("## A\n\nWHEN the link fails, THE system SHALL retry.\n")).toEqual([]);
    expect(acronymMessages("## A\n\nThe limit SHALL be TBD.\n")).toEqual([]);
  });

  it("does not read an acronym in a code span", () => {
    expect(acronymMessages("## A\n\nThe client SHALL call `VXQ` on start.\n")).toEqual([]);
  });

  it("does not read a bracketed citation key as a usage", () => {
    expect(acronymMessages("## A\n\nThe service SHALL follow the profile [NISTX].\n")).toEqual([]);
  });

  it("does not read an acronym in a sentence with no modal keyword", () => {
    expect(acronymMessages("## A\n\nThe PSIRT team reviews reports.\n")).toEqual([]);
  });

  it("does not read an acronym inside a heading", () => {
    expect(acronymMessages("## Handling PSIRT reports\n\nThe team SHALL respond.\n")).toEqual([]);
  });

  it("is reported by the audit with the R37 message", () => {
    const tree = parseDocument("## A\n\nThe PSIRT SHALL respond.\n");
    const flags = flattenNodes(applyFlags(tree, computeAuditFlags(tree))).flatMap((node) => node.flags);
    expect(flags.map((flag) => flag.message)).toContain(UNDEFINED("PSIRT"));
  });

  it("can be suppressed with augeron-disable-next", () => {
    const markdown = "## A\n\n<!-- augeron-disable-next REQUIREMENT_SMELL -->\n\nThe PSIRT SHALL respond.\n";
    expect(acronymMessages(markdown)).toEqual([UNDEFINED("PSIRT")]);
    const tree = parseDocument(markdown);
    const audited = flattenNodes(applyFlags(tree, computeAuditFlags(tree)));
    expect(audited.flatMap((node) => node.flags.map((flag) => flag.message))).not.toContain(UNDEFINED("PSIRT"));
  });

  it("lists at most MAX_ACRONYM_FLAGS acronyms, then one notice, so the response stays small", () => {
    const sentences = Array.from({ length: MAX_ACRONYM_FLAGS + 10 }, (_, i) => `The unit XQ${i} SHALL report.`);
    const messages = acronymMessages(`## A\n\n${sentences.join(" ")}\n`);
    expect(messages).toHaveLength(MAX_ACRONYM_FLAGS + 1);
    expect(messages[0]).toBe(UNDEFINED("XQ0"));
    expect(messages[MAX_ACRONYM_FLAGS]).toBe(`INCOSE R37 more undefined acronyms not listed (limit ${MAX_ACRONYM_FLAGS}).`);
  });

  it("is attributed to its modal sentence by the f view and the checklist", () => {
    const markdown = "## A\n\nThe service keeps logs. The PSIRT SHALL respond within 2 days.\n";
    const tree = parseDocument(markdown);
    const audited = applyFlags(tree, computeAuditFlags(tree));
    const node = flattenNodes(audited).find((item) => item.coordinate === "§1a");
    if (node === undefined) throw new Error("no node at §1a");
    expect(node.flags.map((flag) => flag.message)).toContain(UNDEFINED("PSIRT"));
    const reason = "The PSIRT SHALL respond within 2 days.";
    expect(sentenceMatches(reason, "REQUIREMENT_SMELL", node, new Set())).toBe(true);
    expect(sentenceMatches("The service keeps logs.", "REQUIREMENT_SMELL", node, new Set())).toBe(false);
  });
});

describe("quantifier conflicts (contradiction rule Q)", () => {
  it("flags All against No on the same subject, modal, and verb, on both nodes", () => {
    const markdown = "## A\n\nAll admins MAY delete accounts.\n\n## B\n\nNo admin MAY delete accounts.\n";
    expect(contradictionsOf(markdown)).toEqual([
      {
        coordinate: "§1a",
        message: '"All admins MAY delete accounts." contradicts "No admin MAY delete accounts." in §2a.',
        related: "§2a",
      },
      {
        coordinate: "§2a",
        message: '"No admin MAY delete accounts." contradicts "All admins MAY delete accounts." in §1a.',
        related: "§1a",
      },
    ]);
  });

  it("pairs None of the with All, and Every or Each with No", () => {
    const markdown = "## A\n\nNone of the admins MUST sign in.\n\n## B\n\nEvery admin MUST sign in.\n";
    expect(contradictionsOf(markdown).map((item) => item.coordinate)).toEqual(["§1a", "§2a"]);
    const each = "## A\n\nEach user SHALL log in.\n\n## B\n\nNo user SHALL log in.\n";
    expect(contradictionsOf(each).map((item) => item.coordinate)).toEqual(["§1a", "§2a"]);
  });

  it("pairs two sentences in the same paragraph, and each names its own coordinate", () => {
    const markdown = "## A\n\nAll admins MAY delete accounts. No admin MAY delete accounts.\n";
    const items = contradictionsOf(markdown);
    expect(items.map((item) => item.related)).toEqual(["§1a", "§1a"]);
  });

  it("treats plural and singular subjects as the same noun", () => {
    const markdown = "## A\n\nAll admins MAY delete accounts.\n\n## B\n\nNo admin MAY delete accounts.\n";
    expect(contradictionsOf(markdown)).toHaveLength(2);
  });

  it("does not pair two universal clauses", () => {
    const markdown = "## A\n\nAll admins MAY delete accounts.\n\n## B\n\nEvery admin MAY delete accounts.\n";
    expect(contradictionsOf(markdown)).toEqual([]);
  });

  it("does not pair clauses with different verbs", () => {
    const markdown = "## A\n\nAll admins MAY delete accounts.\n\n## B\n\nNo admin MAY view accounts.\n";
    expect(contradictionsOf(markdown)).toEqual([]);
  });

  it("does not pair clauses with different modals", () => {
    const markdown = "## A\n\nAll admins MUST delete accounts.\n\n## B\n\nNo admin MAY delete accounts.\n";
    expect(contradictionsOf(markdown)).toEqual([]);
  });

  it("does not pair clauses with different objects", () => {
    const markdown = "## A\n\nAll admins MAY delete accounts.\n\n## B\n\nNo admin MAY delete invoices.\n";
    expect(contradictionsOf(markdown)).toEqual([]);
  });

  it("does not pair a qualified object with the bare object it narrows", () => {
    const markdown =
      "## A\n\nEach request SHALL include a token.\n\n## B\nNo request SHALL include a token without a signature.\n";
    expect(contradictionsOf(markdown)).toEqual([]);
  });

  it("pairs when one side names no object, because the verb alone is the same", () => {
    const markdown = "## A\n\nAll admins MAY delete accounts.\n\n## B\n\nNo admin MAY delete.\n";
    expect(contradictionsOf(markdown).map((item) => item.coordinate)).toEqual(["§1a", "§2a"]);
  });

  it("does not pair a different subject", () => {
    const markdown = "## A\n\nAll admins MAY delete accounts.\n\n## B\n\nNo guest MAY delete accounts.\n";
    expect(contradictionsOf(markdown)).toEqual([]);
  });

  it("does not read No more than as a quantifier", () => {
    const markdown = "## A\n\nAll admins MAY delete accounts.\n\n## B\n\nNo more than 5 admins MAY delete accounts.\n";
    expect(contradictionsOf(markdown)).toEqual([]);
  });

  it("does not pair a negated modal, which is handled by the polarity rules", () => {
    const markdown = "## A\n\nAll admins MUST NOT delete accounts.\n\n## B\n\nNo admin MUST NOT delete accounts.\n";
    expect(contradictionsOf(markdown)).toEqual([]);
  });
});

describe("message length", () => {
  it("keeps every R24, R40, and R37 message under 70 characters", () => {
    const sample = [
      "It SHALL log the result.",
      "The queue SHALL hold at most 5000 and no less than 10.",
    ].join(" ");
    const messages = [...smellFlags(sample).map((flag) => flag.message), ...acronymMessages("## A\n\nThe PSIRT SHALL respond.\n")];
    expect(messages.length).toBeGreaterThan(0);
    for (const message of messages) expect(message.length).toBeLessThan(70);
  });
});
