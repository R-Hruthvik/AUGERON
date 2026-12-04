import {
  computeAuditFlags,
  DEFAULT_AUDIT_SEVERITIES,
  flattenNodes,
  MAX_FILE_BYTES,
  parseDocument,
  type AuditConfig,
  type AuditSeverity,
  type DocNode,
  type FlagType,
} from "@augeron/core";

/**
 * A core flag type, FILE_TOO_LARGE for a file over the size limit, or CONFIG_INVALID for a .augeron.json that could not
 * be applied.
 */
export type AugeronDiagnosticCode = FlagType | "FILE_TOO_LARGE" | "CONFIG_INVALID";

/**
 * One finding in editor terms. Lines and characters are 0-based, as VS Code positions are. The end is exclusive.
 * Characters count UTF-16 code units, as they do in VS Code.
 */
export interface AugeronDiagnostic {
  startLine: number;
  startCharacter: number;
  endLine: number;
  endCharacter: number;
  severity: AuditSeverity;
  code: AugeronDiagnosticCode;
  message: string;
  source: "augeron";
}

/** The severity of a flag type. The config's severity for that type wins over the default in core. */
function severityOf(type: FlagType, config: AuditConfig | undefined): AuditSeverity {
  return config?.severity?.[type] ?? DEFAULT_AUDIT_SEVERITIES[type];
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
