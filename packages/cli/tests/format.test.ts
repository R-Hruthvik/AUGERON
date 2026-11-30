import { describe, expect, it } from "vitest";
import {
  FLAG_TYPES,
  formatJson,
  formatSarif,
  formatText,
  isFlagType,
  type FileReport,
  type Finding,
} from "../src/format.js";

function finding(overrides: Partial<Finding> & Pick<Finding, "type" | "startLine" | "startColumn">): Finding {
  return {
    coordinate: "§1a",
    message: "A message.",
    endLine: overrides.startLine,
    endColumn: overrides.startColumn + 10,
    ...overrides,
  };
}

/** Scores are given as the formatters receive them. a.md has nodes at 45 and 90, so its score is 68. */
const FILES: FileReport[] = [
  {
    path: "specs/b.md",
    score: 75,
    findings: [
      finding({ type: "BROKEN_REF", coordinate: "§2a", message: "References §9.9z.", startLine: 4, startColumn: 1 }),
    ],
  },
  {
    path: "specs/a.md",
    score: 68,
    findings: [
      finding({ type: "UNVERIFIED_CLAIM", coordinate: "§1.2a", message: "Numeric claim.", startLine: 9, startColumn: 1 }),
      finding({ type: "CONTRADICTION", coordinate: "§1.1a", message: "Conflicts.", relatedCoordinate: "§1.2a", startLine: 5, startColumn: 1 }),
      finding({ type: "AMBIGUOUS_TERM", coordinate: "§1.1a", message: "Vague.", startLine: 5, startColumn: 1 }),
    ],
  },
  { path: "specs/clean.md", score: 100, findings: [] },
];

describe("formatText", () => {
  it("prints one line per finding sorted by file, line, column, then type", () => {
    const lines = formatText(FILES).split("\n");
    expect(lines).toEqual([
      "specs/a.md:5:1  AMBIGUOUS_TERM  §1.1a  Vague.",
      "specs/a.md:5:1  CONTRADICTION  §1.1a  Conflicts.",
      "specs/a.md:9:1  UNVERIFIED_CLAIM  §1.2a  Numeric claim.",
      "specs/b.md:4:1  BROKEN_REF  §2a  References §9.9z.",
      "specs/a.md  score 68/100",
      "specs/b.md  score 75/100",
      "4 findings in 2 files",
      "",
    ]);
  });

  it("prints one score line for each file with findings, and none for a clean file", () => {
    const scoreLines = formatText(FILES).split("\n").filter((line) => line.includes("  score "));
    expect(scoreLines).toEqual(["specs/a.md  score 68/100", "specs/b.md  score 75/100"]);
    expect(formatText(FILES)).not.toContain("clean.md  score");
  });

  it("counts only files that have findings in the summary", () => {
    expect(formatText(FILES).trimEnd().split("\n").at(-1)).toBe("4 findings in 2 files");
  });

  it("prints the zero summary for a clean run", () => {
    expect(formatText([{ path: "clean.md", score: 100, findings: [] }])).toBe("0 findings in 0 files\n");
    expect(formatText([])).toBe("0 findings in 0 files\n");
  });

  it("does not change the order of the input array", () => {
    const before = FILES.map((file) => file.path);
    formatText(FILES);
    expect(FILES.map((file) => file.path)).toEqual(before);
  });
});

describe("formatJson", () => {
  it("wraps files in a version 1 report and keeps clean files", () => {
    const report = JSON.parse(formatJson(FILES)) as {
      version: number;
      files: { path: string; findings: Record<string, unknown>[] }[];
    };
    expect(report.version).toBe(1);
    expect(report.files.map((file) => file.path)).toEqual(["specs/a.md", "specs/b.md", "specs/clean.md"]);
    expect(report.files[2]?.findings).toEqual([]);
  });

  it("gives each file a score, including a clean file", () => {
    const report = JSON.parse(formatJson(FILES)) as { files: { path: string; score: number }[] };
    expect(report.files.map((file) => [file.path, file.score])).toEqual([
      ["specs/a.md", 68],
      ["specs/b.md", 75],
      ["specs/clean.md", 100],
    ]);
  });

  it("puts score after path in each file", () => {
    const report = JSON.parse(formatJson(FILES)) as { files: Record<string, unknown>[] };
    expect(Object.keys(report.files[0] ?? {})).toEqual(["path", "score", "findings"]);
  });

  it("writes the finding fields in the documented shape, and omits relatedCoordinate when absent", () => {
    const report = JSON.parse(formatJson(FILES)) as {
      files: { findings: Record<string, unknown>[] }[];
    };
    const [ambiguous, contradiction] = report.files[0]?.findings ?? [];
    expect(Object.keys(ambiguous ?? {})).toEqual([
      "type",
      "coordinate",
      "message",
      "startLine",
      "startColumn",
      "endLine",
      "endColumn",
    ]);
    expect(contradiction).toEqual({
      type: "CONTRADICTION",
      coordinate: "§1.1a",
      message: "Conflicts.",
      relatedCoordinate: "§1.2a",
      startLine: 5,
      startColumn: 1,
      endLine: 5,
      endColumn: 11,
    });
  });
});

describe("formatSarif", () => {
  const log = JSON.parse(formatSarif(FILES)) as Record<string, unknown>;
  const run = (log.runs as Record<string, unknown>[])[0] as Record<string, unknown>;
  const driver = (run.tool as { driver: Record<string, unknown> }).driver;
  const rules = driver.rules as { id: string; shortDescription: { text: string } }[];
  const results = run.results as {
    ruleId: string;
    level: string;
    message: { text: string };
    locations: { physicalLocation: { artifactLocation: { uri: string }; region: Record<string, number> } }[];
    partialFingerprints: Record<string, string>;
  }[];

  it("declares the SARIF 2.1.0 schema, version and one run", () => {
    expect(log.$schema).toBe("https://json.schemastore.org/sarif-2.1.0.json");
    expect(log.version).toBe("2.1.0");
    expect(log.runs).toHaveLength(1);
  });

  it("names the tool Augeron and links to the project", () => {
    expect(driver.name).toBe("Augeron");
    expect(driver.informationUri).toBe("https://github.com/R-Hruthvik/kiroween");
  });

  it("lists one rule per flag type, each with a description", () => {
    expect(rules.map((rule) => rule.id)).toEqual([...FLAG_TYPES]);
    for (const rule of rules) expect(rule.shortDescription.text.length).toBeGreaterThan(0);
  });

  it("maps CONTRADICTION and BROKEN_REF to error, and every other type to warning", () => {
    const levels = Object.fromEntries(results.map((result) => [result.ruleId, result.level]));
    expect(levels).toEqual({
      AMBIGUOUS_TERM: "warning",
      CONTRADICTION: "error",
      UNVERIFIED_CLAIM: "warning",
      BROKEN_REF: "error",
    });
  });

  it("gives each result a message, a forward-slash relative uri, a region, and a fingerprint", () => {
    const first = results[0];
    expect(first?.message.text).toBe("Vague.");
    expect(first?.locations[0]?.physicalLocation.artifactLocation.uri).toBe("specs/a.md");
    expect(first?.locations[0]?.physicalLocation.region).toEqual({
      startLine: 5,
      startColumn: 1,
      endLine: 5,
      endColumn: 11,
    });
    expect(first?.partialFingerprints).toEqual({ "augeron/v1": "AMBIGUOUS_TERM:§1.1a:Vague." });
  });

  it("encodes characters that are not valid in a URI reference", () => {
    const spaced = formatSarif([
      { path: "my specs/draft #1.md", score: 75, findings: [finding({ type: "BROKEN_REF", startLine: 1, startColumn: 1 })] },
    ]);
    const result = (JSON.parse(spaced).runs[0].results as { locations: { physicalLocation: { artifactLocation: { uri: string } } }[] }[])[0];
    expect(result?.locations[0]?.physicalLocation.artifactLocation.uri).toBe("my%20specs/draft%20%231.md");
  });

  it("has no results for a clean run, and still lists every rule", () => {
    const clean = JSON.parse(formatSarif([{ path: "clean.md", score: 100, findings: [] }]));
    expect(clean.runs[0].results).toEqual([]);
    expect(clean.runs[0].tool.driver.rules).toHaveLength(FLAG_TYPES.length);
  });
});

describe("isFlagType", () => {
  it("accepts the five core flag types and rejects anything else", () => {
    for (const type of FLAG_TYPES) expect(isFlagType(type)).toBe(true);
    expect(isFlagType("any")).toBe(false);
    expect(isFlagType("broken_ref")).toBe(false);
  });
});
