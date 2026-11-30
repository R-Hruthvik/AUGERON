import type { FlagType } from "@augeron/core";

/**
 * One short description per flag type. The Record type makes the compiler reject a build when core adds a flag
 * type that has no description, so every SARIF rule id has text.
 */
const RULE_TEXT: Record<FlagType, string> = {
  UNVERIFIED_CLAIM: "A claim has no citation, evidence link, or § reference.",
  CONTRADICTION: "Two sentences in the document conflict with each other.",
  AMBIGUOUS_TERM: "A vague term needs a measurable target.",
  REQUIREMENT_SMELL: "A requirement is incomplete or hard to test.",
  BROKEN_REF: "A reference points at a § coordinate or citation that does not exist.",
};

/**
 * Every flag type in core's FlagType union, in the order the SARIF rules list them. The cast is safe because
 * RULE_TEXT is typed Record<FlagType, string>, so its keys are exactly the union.
 */
export const FLAG_TYPES: readonly FlagType[] = Object.keys(RULE_TEXT) as FlagType[];

export function isFlagType(value: string): value is FlagType {
  return Object.hasOwn(RULE_TEXT, value);
}

/** A flag placed in the source. Positions are 1-based, and the end is exclusive, as in core's DocNode.source. */
export interface Finding {
  type: FlagType;
  coordinate: string;
  message: string;
  relatedCoordinate?: string;
  startLine: number;
  startColumn: number;
  endLine: number;
  endColumn: number;
}

/**
 * The findings of one file, and its quality score from core's scoreDocument (0 to 100). `path` is already relative
 * to the working directory, with forward slashes.
 */
export interface FileReport {
  path: string;
  score: number;
  findings: readonly Finding[];
}

function compareText(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

/** Orders findings by line, column, then type. Array sort is stable, so equal keys keep the audit order. */
function sortFindings(findings: readonly Finding[]): Finding[] {
  return [...findings].sort(
    (a, b) =>
      a.startLine - b.startLine || a.startColumn - b.startColumn || compareText(a.type, b.type),
  );
}

/** Orders files by path, and orders each file's findings. The input is not changed. */
function sortFiles(files: readonly FileReport[]): FileReport[] {
  return [...files]
    .sort((a, b) => compareText(a.path, b.path))
    .map((file) => ({ path: file.path, score: file.score, findings: sortFindings(file.findings) }));
}

/**
 * One line per finding, `path:line:col  TYPE  coordinate  message`. Then one line per file that has findings,
 * `path  score S/100`. Then `N findings in M files`. M counts the files that have at least one finding.
 */
export function formatText(files: readonly FileReport[]): string {
  const lines: string[] = [];
  const scoreLines: string[] = [];
  let findingCount = 0;
  let filesWithFindings = 0;
  for (const file of sortFiles(files)) {
    if (file.findings.length > 0) {
      filesWithFindings += 1;
      scoreLines.push(`${file.path}  score ${file.score}/100`);
    }
    for (const finding of file.findings) {
      findingCount += 1;
      lines.push(
        `${file.path}:${finding.startLine}:${finding.startColumn}  ${finding.type}  ${finding.coordinate}  ${finding.message}`,
      );
    }
  }
  lines.push(...scoreLines);
  lines.push(`${findingCount} ${findingCount === 1 ? "finding" : "findings"} in ${filesWithFindings} ${filesWithFindings === 1 ? "file" : "files"}`);
  return `${lines.join("\n")}\n`;
}

function jsonFinding(finding: Finding): Record<string, unknown> {
  return {
    type: finding.type,
    coordinate: finding.coordinate,
    message: finding.message,
    ...(finding.relatedCoordinate !== undefined ? { relatedCoordinate: finding.relatedCoordinate } : {}),
    startLine: finding.startLine,
    startColumn: finding.startColumn,
    endLine: finding.endLine,
    endColumn: finding.endColumn,
  };
}

/**
 * `{ version: 1, files: [{ path, score, findings }] }`. Every checked file appears, including files with no findings.
 */
export function formatJson(files: readonly FileReport[]): string {
  const report = {
    version: 1,
    files: sortFiles(files).map((file) => ({
      path: file.path,
      score: file.score,
      findings: file.findings.map(jsonFinding),
    })),
  };
  return `${JSON.stringify(report, null, 2)}\n`;
}

const SARIF_SCHEMA = "https://json.schemastore.org/sarif-2.1.0.json";
const INFORMATION_URI = "https://github.com/R-Hruthvik/kiroween";
const PARTIAL_FINGERPRINT_KEY = "augeron/v1";

/** Contradictions and broken references are errors. Every other flag type is a warning. */
function sarifLevel(type: FlagType): "error" | "warning" {
  return type === "CONTRADICTION" || type === "BROKEN_REF" ? "error" : "warning";
}

/** Encodes each path segment, so a space or "#" in a file name stays a valid URI reference. */
function sarifUri(path: string): string {
  return path.split("/").map(encodeURIComponent).join("/");
}

/**
 * A SARIF 2.1.0 log with one run. `partialFingerprints` holds type, coordinate, and message, so GitHub code
 * scanning can match a finding across runs even when its line number moves.
 */
export function formatSarif(files: readonly FileReport[]): string {
  const results = sortFiles(files).flatMap((file) =>
    file.findings.map((finding) => ({
      ruleId: finding.type,
      level: sarifLevel(finding.type),
      message: { text: finding.message },
      locations: [
        {
          physicalLocation: {
            artifactLocation: { uri: sarifUri(file.path) },
            region: {
              startLine: finding.startLine,
              startColumn: finding.startColumn,
              endLine: finding.endLine,
              endColumn: finding.endColumn,
            },
          },
        },
      ],
      partialFingerprints: {
        [PARTIAL_FINGERPRINT_KEY]: `${finding.type}:${finding.coordinate}:${finding.message}`,
      },
    })),
  );
  const log = {
    $schema: SARIF_SCHEMA,
    version: "2.1.0",
    runs: [
      {
        tool: {
          driver: {
            name: "Augeron",
            informationUri: INFORMATION_URI,
            rules: FLAG_TYPES.map((type) => ({ id: type, shortDescription: { text: RULE_TEXT[type] } })),
          },
        },
        results,
      },
    ],
  };
  return `${JSON.stringify(log, null, 2)}\n`;
}
