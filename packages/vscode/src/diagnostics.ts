import {
  computeAuditFlags,
  flattenNodes,
  parseDocument,
  type AuditConfig,
  type DocNode,
  type FlagType,
} from "@augeron/core";

/** Files over this many UTF-8 bytes get one info diagnostic instead of an audit. Same limit as the CLI and MCP server. */
export const MAX_FILE_BYTES = 204_800;

/** Severity names match VS Code's. This module does not import vscode, so the extension maps them to VS Code values. */
export type AugeronSeverity = "error" | "warning" | "info";

/** A core flag type, or FILE_TOO_LARGE for a file over the size limit. */
export type AugeronDiagnosticCode = FlagType | "FILE_TOO_LARGE";

/**
 * One finding in editor terms. Lines and characters are 0-based, as VS Code positions are. The end is exclusive.
 * Characters count UTF-16 code units, as they do in VS Code.
 */
export interface AugeronDiagnostic {
  startLine: number;
  startCharacter: number;
  endLine: number;
  endCharacter: number;
  severity: AugeronSeverity;
  code: AugeronDiagnosticCode;
  message: string;
  source: "augeron";
}

/** The default severity of each flag type. Typed as a Record, so a new core flag type fails the build until it has a severity. */
const SEVERITY: Record<FlagType, AugeronSeverity> = {
  UNVERIFIED_CLAIM: "warning",
  CONTRADICTION: "error",
  AMBIGUOUS_TERM: "warning",
  REQUIREMENT_SMELL: "warning",
  BROKEN_REF: "error",
};

/** The severity of a flag type. The config's severity for that type wins over the default. */
function severityOf(type: FlagType, config: AuditConfig | undefined): AugeronSeverity {
  return config?.severity?.[type] ?? SEVERITY[type];
}

type Range = Pick<AugeronDiagnostic, "startLine" | "startCharacter" | "endLine" | "endCharacter">;

/** Converts a node's 1-based source span into a 0-based range. A node with no span maps to the first character. */
function rangeOf(node: DocNode): Range {
  const span = node.source;
  if (span === undefined) return { startLine: 0, startCharacter: 0, endLine: 0, endCharacter: 0 };
  return {
    startLine: span.startLine - 1,
    startCharacter: span.startColumn - 1,
    endLine: span.endLine - 1,
    endCharacter: span.endColumn - 1,
  };
}

/** UTF-8 byte length of a string, counted without encoding it. Lone surrogates count as U+FFFD, three bytes. */
function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff && index + 1 < text.length) {
      const next = text.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        index += 1;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

function tooLarge(bytes: number): AugeronDiagnostic {
  return {
    startLine: 0,
    startCharacter: 0,
    endLine: 0,
    endCharacter: 0,
    severity: "info",
    code: "FILE_TOO_LARGE",
    message: `File is too large for Augeron to check: ${bytes} bytes, over the ${MAX_FILE_BYTES}-byte limit. Nothing was checked.`,
    source: "augeron",
  };
}

/** Code-unit order, so the result does not depend on the locale. */
function compareText(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

/** Orders by range, then code, severity, and message. Two equal findings are indistinguishable, so the order is total. */
function compareDiagnostics(a: AugeronDiagnostic, b: AugeronDiagnostic): number {
  return (
    a.startLine - b.startLine ||
    a.startCharacter - b.startCharacter ||
    a.endLine - b.endLine ||
    a.endCharacter - b.endCharacter ||
    compareText(a.code, b.code) ||
    compareText(a.severity, b.severity) ||
    compareText(a.message, b.message)
  );
}

/**
 * Runs the deterministic audit on Markdown and returns one diagnostic per flag, at the flagged node's source range.
 * Pure: it does no I/O. The caller reads .augeron.json and passes the result as `config`. The same input and config
 * always give the same output, in the same order. Without a config, every flag keeps its default severity.
 * A file over MAX_FILE_BYTES gives one info diagnostic and is not parsed.
 */
export function toDiagnostics(markdown: string, config?: AuditConfig): AugeronDiagnostic[] {
  const bytes = utf8ByteLength(markdown);
  if (bytes > MAX_FILE_BYTES) return [tooLarge(bytes)];

  const tree = parseDocument(markdown);
  const flagsById = computeAuditFlags(tree, config);
  const out: AugeronDiagnostic[] = [];
  for (const node of flattenNodes(tree)) {
    const range = rangeOf(node);
    for (const flag of flagsById.get(node.id) ?? []) {
      out.push({
        ...range,
        severity: severityOf(flag.type, config),
        code: flag.type,
        message: `${node.coordinate}: ${flag.message}`,
        source: "augeron",
      });
    }
  }
  return out.sort(compareDiagnostics);
}
