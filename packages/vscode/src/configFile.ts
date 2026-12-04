import { MAX_CONFIG_BYTES, parseAuditConfig, type AuditConfig } from "@augeron/core";
import type { AugeronDiagnostic } from "./diagnostics.js";

/** The rule config. It is read from the root of each workspace folder. */
export const CONFIG_FILE_NAME = ".augeron.json";

/** The result of reading a workspace folder's .augeron.json. */
export type ConfigLoad =
  | { readonly kind: "missing" }
  | { readonly kind: "ok"; readonly config: AuditConfig }
  | { readonly kind: "invalid"; readonly problems: readonly string[] };

/** The text of an error, for a message. */
export function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * The problem to report when a .augeron.json is over MAX_CONFIG_BYTES, or null when its size is allowed. The CLI refuses
 * the same files with the same limit, and its message has the same wording.
 */
export function configSizeProblem(bytes: number): string | null {
  if (bytes <= MAX_CONFIG_BYTES) return null;
  return `file is ${bytes} bytes, over the ${MAX_CONFIG_BYTES}-byte limit`;
}

/** Parses the text of a .augeron.json. A leading byte order mark is allowed. Pure: the caller reads the file. */
export function parseConfigText(text: string): ConfigLoad {
  let json: unknown;
  try {
    json = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch (error) {
    return { kind: "invalid", problems: [`not valid JSON: ${describeError(error)}`] };
  }
  const parsed = parseAuditConfig(json);
  if (parsed.errors.length > 0) return { kind: "invalid", problems: parsed.errors };
  return { kind: "ok", config: parsed.config };
}

/**
 * The persistent warning shown on a .augeron.json that Augeron could not apply. It is anchored at line 0, column 0 of
 * the file as a zero-width range, so it appears on the file in the Problems panel. The audit then runs with no config.
 */
export function configProblemDiagnostic(problems: readonly string[]): AugeronDiagnostic {
  return {
    startLine: 0,
    startCharacter: 0,
    endLine: 0,
    endCharacter: 0,
    severity: "warning",
    code: "CONFIG_INVALID",
    message: `Augeron did not apply this config, so the audit ran with default rules: ${problems.join("; ")}`,
    source: "augeron",
  };
}
