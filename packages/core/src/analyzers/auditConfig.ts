// Rule config from .augeron.json. This module validates an untrusted object and filters flags. It does no I/O. The
// front ends read the file, parse the JSON, and pass the result on. `glossary` is applied while the flags are made, in
// smells.ts and audit.ts. `disable` and `disableRules` are applied after suppression comments. `severity` is never read
// here.
import type { AuditConfig, AuditSeverity, FlagType, NodeFlag } from "../types.js";

/** Every flag type. The Record makes the compiler reject a build when core adds a type that has no entry here. */
const FLAG_TYPE_SET: Readonly<Record<FlagType, true>> = {
  UNVERIFIED_CLAIM: true,
  CONTRADICTION: true,
  AMBIGUOUS_TERM: true,
  REQUIREMENT_SMELL: true,
  BROKEN_REF: true,
};

/** Flag type names, in the order of the table above. */
export const AUDIT_FLAG_TYPES: readonly FlagType[] = Object.keys(FLAG_TYPE_SET) as FlagType[];

/** Severity names a config may use. */
export const AUDIT_SEVERITIES: readonly AuditSeverity[] = ["error", "warning", "info"];

/** The size limit, in UTF-8 bytes, for a file that Augeron audits on every surface. */
export const MAX_FILE_BYTES = 204_800;

/**
 * The size limit, in UTF-8 bytes, for a .augeron.json file or a config object sent to a tool. The CLI, the VS Code
 * extension, and the MCP server all check against this value before they parse the config.
 */
export const MAX_CONFIG_BYTES = 64 * 1024;

/**
 * The severity of each flag type when a config gives none. Contradictions and broken references are errors, and the
 * other flag types are warnings. The Record makes the compiler reject a build when core adds a flag type with no entry.
 */
export const DEFAULT_AUDIT_SEVERITIES: Record<FlagType, AuditSeverity> = {
  UNVERIFIED_CLAIM: "warning",
  CONTRADICTION: "error",
  AMBIGUOUS_TERM: "warning",
  REQUIREMENT_SMELL: "warning",
  BROKEN_REF: "error",
};

/** The top-level keys a config may have. Any other key is an error. */
const CONFIG_KEYS: readonly string[] = ["disable", "disableRules", "glossary", "severity"];

const FLAG_TYPE_LIST = AUDIT_FLAG_TYPES.join(", ");

function isFlagType(value: unknown): value is FlagType {
  return typeof value === "string" && Object.hasOwn(FLAG_TYPE_SET, value);
}

function isSeverity(value: unknown): value is AuditSeverity {
  return typeof value === "string" && (AUDIT_SEVERITIES as readonly string[]).includes(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Reads the disable list. Any entry that is not a flag type makes the whole field invalid, so it is left out. */
function readFlagTypes(value: unknown, errors: string[]): FlagType[] | undefined {
  if (!Array.isArray(value)) {
    errors.push('"disable" must be an array of flag type names.');
    return undefined;
  }
  const items: readonly unknown[] = value;
  const types: FlagType[] = [];
  let valid = true;
  for (const [index, item] of items.entries()) {
    if (isFlagType(item)) {
      types.push(item);
    } else {
      valid = false;
      const shown = typeof item === "string" ? `"${item}" is not a flag type` : "is not a string";
      errors.push(`disable[${index}] ${shown}. Use one of: ${FLAG_TYPE_LIST}.`);
    }
  }
  return valid ? types : undefined;
}

/** Reads a list of non-empty strings. Each entry is trimmed. An invalid entry makes the whole field invalid. */
function readTermList(name: string, value: unknown, errors: string[]): string[] | undefined {
  if (!Array.isArray(value)) {
    errors.push(`"${name}" must be an array of strings.`);
    return undefined;
  }
  const items: readonly unknown[] = value;
  const terms: string[] = [];
  let valid = true;
  for (const [index, item] of items.entries()) {
    const term = typeof item === "string" ? item.trim() : "";
    if (term === "") {
      valid = false;
      errors.push(`${name}[${index}] must be a non-empty string.`);
    } else {
      terms.push(term);
    }
  }
  return valid ? terms : undefined;
}

/** Reads the severity map. Keys must be flag types and values must be severity names. An invalid entry drops the whole map. */
function readSeverity(value: unknown, errors: string[]): Partial<Record<FlagType, AuditSeverity>> | undefined {
  if (!isRecord(value)) {
    errors.push('"severity" must be an object that maps flag types to "error", "warning", or "info".');
    return undefined;
  }
  const severity: Partial<Record<FlagType, AuditSeverity>> = {};
  let valid = true;
  for (const key of Object.keys(value)) {
    const level = value[key];
    if (!isFlagType(key)) {
      valid = false;
      errors.push(`severity "${key}" is not a flag type. Use one of: ${FLAG_TYPE_LIST}.`);
    } else if (!isSeverity(level)) {
      valid = false;
      errors.push(`severity.${key} must be "error", "warning", or "info".`);
    } else {
      severity[key] = level;
    }
  }
  return valid ? severity : undefined;
}

/**
 * Validates an untrusted value, such as the result of JSON.parse on an .augeron.json file. Never throws. Returns the
 * fields that passed, and one message per problem. A field with any problem is left out of `config`, so when `errors`
 * is not empty the caller should not apply the config.
 */
export function parseAuditConfig(json: unknown): { config: AuditConfig; errors: string[] } {
  const errors: string[] = [];
  const config: AuditConfig = {};
  try {
    if (!isRecord(json)) {
      return { config, errors: ["The config must be a JSON object."] };
    }
    for (const key of Object.keys(json)) {
      if (!CONFIG_KEYS.includes(key)) {
        errors.push(`unknown key "${key}". The keys are disable, disableRules, glossary, and severity.`);
      }
    }
    if (Object.hasOwn(json, "disable")) {
      const disable = readFlagTypes(json.disable, errors);
      if (disable !== undefined) config.disable = disable;
    }
    if (Object.hasOwn(json, "disableRules")) {
      const rules = readTermList("disableRules", json.disableRules, errors);
      if (rules !== undefined) config.disableRules = rules;
    }
    if (Object.hasOwn(json, "glossary")) {
      const glossary = readTermList("glossary", json.glossary, errors);
      if (glossary !== undefined) config.glossary = glossary;
    }
    if (Object.hasOwn(json, "severity")) {
      const severity = readSeverity(json.severity, errors);
      if (severity !== undefined) config.severity = severity;
    }
    return { config, errors };
  } catch {
    return { config: {}, errors: ["The config could not be read."] };
  }
}

/** The form a glossary term and a flagged term are compared in: trimmed, lowercase, and with runs of spaces collapsed. */
export function normalizeTerm(term: string): string {
  return term.trim().replace(/\s+/g, " ").toLowerCase();
}

/** The glossary terms in normalized form, for membership tests. Empty when the config has no glossary. */
export function glossaryTerms(config: AuditConfig | undefined): ReadonlySet<string> {
  return new Set((config?.glossary ?? []).map(normalizeTerm));
}

/**
 * True when a REQUIREMENT_SMELL message belongs to a rule prefix. The message must start with the prefix, and the next
 * character must not be a letter or digit. So "INCOSE R3" does not match "INCOSE R30".
 */
export function messageHasRule(message: string, rule: string): boolean {
  if (!message.startsWith(rule)) return false;
  const next = message.charAt(rule.length);
  return next === "" || !/[A-Za-z0-9]/.test(next);
}

/**
 * Drops the flags that the config disables: every flag of a `disable` type, and each REQUIREMENT_SMELL whose message
 * matches a `disableRules` prefix. Returns a new map with one entry per node. The input map is not changed.
 */
export function applyAuditConfig(
  flagsById: ReadonlyMap<string, readonly NodeFlag[]>,
  config: AuditConfig,
): Map<string, NodeFlag[]> {
  const disabled: ReadonlySet<FlagType> = new Set(config.disable ?? []);
  const rules = config.disableRules ?? [];
  const out = new Map<string, NodeFlag[]>();
  for (const [id, flags] of flagsById) {
    out.set(
      id,
      flags.filter((flag) => {
        if (disabled.has(flag.type)) return false;
        if (flag.type !== "REQUIREMENT_SMELL") return true;
        return !rules.some((rule) => messageHasRule(flag.message, rule));
      }),
    );
  }
  return out;
}
