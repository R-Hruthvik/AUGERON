import { isAbsolute } from "node:path";
import { pathToFileURL } from "node:url";
import type { AuditConfig, AuditSeverity, FlagType } from "@augeron/core";

/** The severity a config gives each flag type. */
export type SeverityMap = NonNullable<AuditConfig["severity"]>;

/** The SARIF level for each severity. SARIF has no "info", so info maps to "note", the lowest level SARIF has. */
const SARIF_LEVEL: Readonly<Record<AuditSeverity, "error" | "warning" | "note">> = {
  error: "error",
  warning: "warning",
  info: "note",
};

/**
 * The severity of a flag type. A severity from the config wins. Otherwise contradictions and broken references are
 * errors, and every other flag type is a warning.
 */
export function severityOf(type: FlagType, severity?: SeverityMap): AuditSeverity {
  const configured = severity?.[type];
  if (configured !== undefined) return configured;
  return type === "CONTRADICTION" || type === "BROKEN_REF" ? "error" : "warning";
}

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
 * to the working directory, with forward slashes. `absolutePath` is the file's full path. SARIF uses it for a file
 * outside the working directory, where a relative URI would not be valid.
 */
export interface FileReport {
  path: string;
  absolutePath?: string;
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
    .map((file) => ({
      path: file.path,
      ...(file.absolutePath !== undefined ? { absolutePath: file.absolutePath } : {}),
      score: file.score,
      findings: sortFindings(file.findings),
    }));
}

/**
 * One line per finding, `path:line:col  TYPE  coordinate  message`. Then one line per file that has findings,
 * `path  score S/100`. Then `N findings in M files`. M counts the files that have at least one finding.
 * When the config has a severity map, each finding line also has its severity after the position, as
 * `path:line:col  SEVERITY  TYPE  coordinate  message`. Without a severity map the lines are the same as before.
 */
export function formatText(files: readonly FileReport[], severity?: SeverityMap): string {
  const showSeverity = severity !== undefined && Object.keys(severity).length > 0;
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
      const label = showSeverity ? `${severityOf(finding.type, severity)}  ` : "";
      lines.push(
        `${file.path}:${finding.startLine}:${finding.startColumn}  ${label}${finding.type}  ${finding.coordinate}  ${finding.message}`,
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

/** Encodes each path segment, so a space or "#" in a file name stays a valid URI reference. */
function encodedRelativeUri(path: string): string {
  return path.split("/").map(encodeURIComponent).join("/");
}

/** True when a display path is not inside the working directory: "..", "../x", an absolute path, or a Windows drive path. */
function isOutsideWorkingDir(path: string): boolean {
  return path === ".." || path.startsWith("../") || isAbsolute(path) || /^[A-Za-z]:\//.test(path);
}

/**
 * The SARIF artifact URI. A file inside the working directory gets a relative URI. A file outside it gets a file: URL
 * built from its absolute path, because a relative URI with ".." or a drive letter is not valid.
 */
function sarifUri(file: FileReport): string {
  if (file.absolutePath !== undefined && isOutsideWorkingDir(file.path)) {
    return pathToFileURL(file.absolutePath).href;
  }
  return encodedRelativeUri(file.path);
}

/**
 * A SARIF 2.1.0 log with one run. `partialFingerprints` holds type, coordinate, and message, so GitHub code
 * scanning can match a finding across runs even when its line number moves. A `severity` map sets each result's
 * level. Without one, contradictions and broken references are `error` and the other types are `warning`.
 */
export function formatSarif(files: readonly FileReport[], severity?: SeverityMap): string {
  const results = sortFiles(files).flatMap((file) =>
    file.findings.map((finding) => ({
      ruleId: finding.type,
      level: SARIF_LEVEL[severityOf(finding.type, severity)],
      message: { text: finding.message },
      locations: [
        {
          physicalLocation: {
            artifactLocation: { uri: sarifUri(file) },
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
