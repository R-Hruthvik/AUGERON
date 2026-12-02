import { describe, expect, it } from "vitest";
import { computeAuditFlags, flattenNodes, parseAuditConfig, parseDocument } from "../src/index.js";
import type { AuditConfig, FlagType } from "../src/types.js";

interface Row {
  coordinate: string;
  type: FlagType;
  message: string;
}

/** Every flag of a document, in document order, with the coordinate of its node. */
function rowsOf(markdown: string, config?: AuditConfig): Row[] {
  const tree = parseDocument(markdown);
  const flagsById = computeAuditFlags(tree, config);
  return flattenNodes(tree).flatMap((node) =>
    (flagsById.get(node.id) ?? []).map((flag) => ({ coordinate: node.coordinate, type: flag.type, message: flag.message })),
  );
}

const ALL_TYPES: FlagType[] = ["UNVERIFIED_CLAIM", "CONTRADICTION", "AMBIGUOUS_TERM", "REQUIREMENT_SMELL", "BROKEN_REF"];

// "fast" is AMBIGUOUS_TERM. "TBD" is a REQUIREMENT_SMELL placeholder.
const FIXTURE_TERMS = "## Cache\n\nThe cache SHALL respond fast and TBD.\n";

// "It SHALL" is INCOSE R24 (pronoun subject). "at most 5 of" has no unit, so it is INCOSE R40.
const FIXTURE_SMELLS = "## Cache\n\nIt SHALL keep at most 5 of each item.\n";

// "Must" with no BCP 14 boilerplate would not be flagged. The boilerplate line turns the keyword check on.
const FIXTURE_KEYWORD = "# Spec\n\nKeywords follow RFC 8174.\n\nThe API Must return the record.\n";

// "PSIRT" and "SBOM" are undefined acronyms in a modal sentence, so each gets an INCOSE R37 flag.
const FIXTURE_ACRONYMS = "## Alerts\n\nThe PSIRT team SHALL triage each SBOM report.\n";

// "fast" and "as needed" are both vague terms.
const FIXTURE_VAGUE = "## Reply\n\nThe reply MUST stay fast and sent as needed.\n";

describe("disable", () => {
  it("drops every flag of a listed type and keeps the other types", () => {
    const baseline = rowsOf(FIXTURE_TERMS);
    expect(baseline.map((row) => row.type)).toEqual(expect.arrayContaining(["AMBIGUOUS_TERM", "REQUIREMENT_SMELL"]));
    const filtered = rowsOf(FIXTURE_TERMS, { disable: ["AMBIGUOUS_TERM"] });
    expect(filtered).toEqual(baseline.filter((row) => row.type !== "AMBIGUOUS_TERM"));
  });

  it("drops everything when every type is listed", () => {
    expect(rowsOf(FIXTURE_TERMS, { disable: ALL_TYPES })).toEqual([]);
  });

  it("changes nothing when the listed type has no flags in the document", () => {
    expect(rowsOf(FIXTURE_TERMS, { disable: ["BROKEN_REF"] })).toEqual(rowsOf(FIXTURE_TERMS));
  });
});

describe("disableRules", () => {
  it("drops the REQUIREMENT_SMELL flags whose message starts with the prefix", () => {
    const baseline = rowsOf(FIXTURE_SMELLS);
    expect(baseline.map((row) => row.message)).toEqual([
      'INCOSE R24 pronoun "It": name the subject.',
      "INCOSE R40 number 5 has no unit.",
    ]);
    expect(rowsOf(FIXTURE_SMELLS, { disableRules: ["INCOSE R24"] }).map((row) => row.message)).toEqual([
      "INCOSE R40 number 5 has no unit.",
    ]);
  });

  it("does not match a shorter rule number: INCOSE R4 leaves INCOSE R40 in place", () => {
    expect(rowsOf(FIXTURE_SMELLS, { disableRules: ["INCOSE R4"] })).toEqual(rowsOf(FIXTURE_SMELLS));
  });

  it("drops RFC 8174 keyword-case flags", () => {
    const baseline = rowsOf(FIXTURE_KEYWORD);
    expect(baseline.map((row) => row.message)).toEqual(['RFC 8174 keyword "Must": write "MUST".']);
    expect(rowsOf(FIXTURE_KEYWORD, { disableRules: ["RFC 8174"] })).toEqual([]);
  });

  it("only touches REQUIREMENT_SMELL flags, even when a message starts with the prefix", () => {
    const baseline = rowsOf(FIXTURE_VAGUE);
    expect(baseline.every((row) => row.type === "AMBIGUOUS_TERM")).toBe(true);
    expect(rowsOf(FIXTURE_VAGUE, { disableRules: ["Vague term"] })).toEqual(baseline);
  });
});

describe("glossary", () => {
  it("treats an acronym as defined, so it gets no INCOSE R37 flag, and ignores case and extra spaces", () => {
    const baseline = rowsOf(FIXTURE_ACRONYMS).map((row) => row.message);
    expect(baseline).toEqual([
      'INCOSE R37 acronym "PSIRT" is never defined.',
      'INCOSE R37 acronym "SBOM" is never defined.',
    ]);
    expect(rowsOf(FIXTURE_ACRONYMS, { glossary: ["psirt"] }).map((row) => row.message)).toEqual([
      'INCOSE R37 acronym "SBOM" is never defined.',
    ]);
    expect(rowsOf(FIXTURE_ACRONYMS, { glossary: ["  Psirt  ", "SBOM"] })).toEqual([]);
  });

  it("treats a vague term as defined, so it gets no AMBIGUOUS_TERM flag", () => {
    const baseline = rowsOf(FIXTURE_VAGUE).map((row) => row.message);
    expect(baseline).toEqual([
      'Vague term "fast" needs a measurable target.',
      'Vague term "as needed" needs a measurable target.',
    ]);
    expect(rowsOf(FIXTURE_VAGUE, { glossary: ["FAST"] }).map((row) => row.message)).toEqual([
      'Vague term "as needed" needs a measurable target.',
    ]);
    expect(rowsOf(FIXTURE_VAGUE, { glossary: ["As   Needed"] }).map((row) => row.message)).toEqual([
      'Vague term "fast" needs a measurable target.',
    ]);
  });

  it("matches whole words only, so a shorter term does not hide a longer one", () => {
    expect(rowsOf(FIXTURE_VAGUE, { glossary: ["fas"] })).toEqual(rowsOf(FIXTURE_VAGUE));
  });

  it("does not hide flags of other types", () => {
    expect(rowsOf(FIXTURE_TERMS, { glossary: ["TBD"] })).toEqual(rowsOf(FIXTURE_TERMS));
  });
});

describe("order with suppression comments", () => {
  // The first paragraph is hidden by a comment for AMBIGUOUS_TERM. The config runs after that comment.
  const SUPPRESSED = [
    "## Cache",
    "",
    "<!-- augeron-disable-next AMBIGUOUS_TERM -->",
    "",
    "The cache SHALL respond fast and TBD.",
    "",
    "It SHALL keep at most 5 of each item.",
    "",
  ].join("\n");

  it("keeps a suppressed flag hidden and then drops the configured rule", () => {
    const baseline = rowsOf(SUPPRESSED);
    expect(baseline.some((row) => row.message.startsWith("Vague term"))).toBe(false);
    const configured = rowsOf(SUPPRESSED, { disableRules: ["INCOSE R24"] });
    expect(configured.some((row) => row.message.startsWith("Vague term"))).toBe(false);
    expect(configured).toEqual(baseline.filter((row) => !row.message.startsWith("INCOSE R24")));
  });
});

describe("without a config", () => {
  it("gives the same flags as an empty config", () => {
    const markdown = `${FIXTURE_TERMS}\n${FIXTURE_SMELLS}\n${FIXTURE_ACRONYMS}`;
    expect(rowsOf(markdown, {})).toEqual(rowsOf(markdown));
    expect(rowsOf(markdown, undefined)).toEqual(rowsOf(markdown));
  });
});

describe("parseAuditConfig", () => {
  it("accepts every key and returns the values unchanged", () => {
    const json = {
      disable: ["UNVERIFIED_CLAIM", "BROKEN_REF"],
      disableRules: ["INCOSE R24", "RFC 8174"],
      glossary: ["PSIRT", "as needed"],
      severity: { AMBIGUOUS_TERM: "info", REQUIREMENT_SMELL: "warning", BROKEN_REF: "error" },
    };
    expect(parseAuditConfig(json)).toEqual({ config: json, errors: [] });
  });

  it("accepts an empty object as a config with no rules", () => {
    expect(parseAuditConfig({})).toEqual({ config: {}, errors: [] });
  });

  it.each([
    ["null", null],
    ["an array", []],
    ["a number", 3],
    ["a string", "disable"],
    ["a boolean", true],
    ["undefined", undefined],
  ])("reports %s as not an object, and never throws", (_label, value) => {
    expect(() => parseAuditConfig(value)).not.toThrow();
    const result = parseAuditConfig(value);
    expect(result.config).toEqual({});
    expect(result.errors).toEqual(["The config must be a JSON object."]);
  });

  it("names an unknown key", () => {
    expect(parseAuditConfig({ disabel: [] }).errors).toEqual([
      'unknown key "disabel". The keys are disable, disableRules, glossary, and severity.',
    ]);
  });

  it("reports a __proto__ key as an unknown key, without throwing", () => {
    const json: unknown = JSON.parse('{"__proto__": {"disable": []}}');
    expect(() => parseAuditConfig(json)).not.toThrow();
    expect(parseAuditConfig(json).errors).toHaveLength(1);
  });

  it("rejects a disable value that is not an array", () => {
    expect(parseAuditConfig({ disable: "BROKEN_REF" }).errors).toEqual(['"disable" must be an array of flag type names.']);
  });

  it("rejects an unknown flag type and a non-string entry in disable", () => {
    expect(parseAuditConfig({ disable: ["NOPE"] }).errors).toEqual([
      'disable[0] "NOPE" is not a flag type. Use one of: UNVERIFIED_CLAIM, CONTRADICTION, AMBIGUOUS_TERM, REQUIREMENT_SMELL, BROKEN_REF.',
    ]);
    expect(parseAuditConfig({ disable: [1] }).errors).toEqual([
      "disable[0] is not a string. Use one of: UNVERIFIED_CLAIM, CONTRADICTION, AMBIGUOUS_TERM, REQUIREMENT_SMELL, BROKEN_REF.",
    ]);
  });

  it("rejects empty or non-string disableRules and glossary entries", () => {
    expect(parseAuditConfig({ disableRules: [""] }).errors).toEqual(["disableRules[0] must be a non-empty string."]);
    expect(parseAuditConfig({ glossary: ["  "] }).errors).toEqual(["glossary[0] must be a non-empty string."]);
    expect(parseAuditConfig({ glossary: "PSIRT" }).errors).toEqual(['"glossary" must be an array of strings.']);
  });

  it("trims disableRules and glossary entries", () => {
    expect(parseAuditConfig({ disableRules: [" INCOSE R24 "], glossary: [" PSIRT"] }).config).toEqual({
      disableRules: ["INCOSE R24"],
      glossary: ["PSIRT"],
    });
  });

  it("rejects a severity map with a non-flag key, a bad level, or a non-object value", () => {
    expect(parseAuditConfig({ severity: { NOPE: "error" } }).errors).toEqual([
      'severity "NOPE" is not a flag type. Use one of: UNVERIFIED_CLAIM, CONTRADICTION, AMBIGUOUS_TERM, REQUIREMENT_SMELL, BROKEN_REF.',
    ]);
    expect(parseAuditConfig({ severity: { BROKEN_REF: "note" } }).errors).toEqual([
      'severity.BROKEN_REF must be "error", "warning", or "info".',
    ]);
    expect(parseAuditConfig({ severity: [] }).errors).toEqual([
      '"severity" must be an object that maps flag types to "error", "warning", or "info".',
    ]);
  });

  it("keeps the valid fields and reports each problem", () => {
    const result = parseAuditConfig({ disable: ["BROKEN_REF"], glossary: [3], extra: true });
    expect(result.config).toEqual({ disable: ["BROKEN_REF"] });
    expect(result.errors).toEqual([
      'unknown key "extra". The keys are disable, disableRules, glossary, and severity.',
      "glossary[0] must be a non-empty string.",
    ]);
  });

  it("does not let a severity key named __proto__ change the result", () => {
    const json: unknown = JSON.parse('{"severity": {"__proto__": "error"}}');
    const result = parseAuditConfig(json);
    expect(result.config.severity).toBeUndefined();
    expect(result.errors).toHaveLength(1);
  });
});
