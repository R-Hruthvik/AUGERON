import { relative, resolve, sep } from "node:path";
import { MAX_CONFIG_BYTES, parseAuditConfig, type AuditConfig } from "@augeron/core";
import { readRegularFile } from "./bounded-read.js";

/** The rule config that `augeron check` reads when --config is not given. It is looked up in the working directory. */
export const CONFIG_FILE_NAME = ".augeron.json";

/** A config file over MAX_CONFIG_BYTES (64 KiB) is refused before it is parsed. The value is shared with the MCP server and VS Code. */
export { MAX_CONFIG_BYTES };

/** The config to apply, or the messages to print on stderr when the file cannot be read, is not JSON, or is not valid. */
export type ConfigLoad = { ok: true; config: AuditConfig | undefined } | { ok: false; messages: string[] };

function describeError(error: unknown): string {
  if (typeof error === "object" && error !== null && "code" in error && typeof error.code === "string") {
    return error.code;
  }
  return error instanceof Error ? error.message : String(error);
}

/**
 * Reads the rule config. With `configPath`, that file must exist. Without it, `.augeron.json` in `cwd` is used when it
 * exists, and a missing file means no config. A leading byte-order mark is ignored. Each message starts with the file's
 * path, relative to `cwd`.
 */
export async function loadAuditConfig(configPath: string | undefined, cwd: string): Promise<ConfigLoad> {
  const absolute = resolve(cwd, configPath ?? CONFIG_FILE_NAME);
  const shown = relative(cwd, absolute).split(sep).join("/");

  let bytes: Buffer;
  try {
    const read = await readRegularFile(absolute, MAX_CONFIG_BYTES);
    if (read.kind === "not-regular") {
      return { ok: false, messages: [`${shown}: cannot read: not a regular file`] };
    }
    if (read.kind === "too-large") {
      const size = read.size === undefined ? "" : `${read.size} bytes, `;
      return { ok: false, messages: [`${shown}: file is ${size}over the ${MAX_CONFIG_BYTES}-byte limit`] };
    }
    bytes = read.bytes;
  } catch (error) {
    if (configPath === undefined && describeError(error) === "ENOENT") return { ok: true, config: undefined };
    return { ok: false, messages: [`${shown}: cannot read: ${describeError(error)}`] };
  }

  let json: unknown;
  try {
    json = JSON.parse(bytes.toString("utf8").replace(/^\uFEFF/, ""));
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return { ok: false, messages: [`${shown}: not valid JSON: ${reason}`] };
  }

  const parsed = parseAuditConfig(json);
  if (parsed.errors.length > 0) {
    return { ok: false, messages: parsed.errors.map((message) => `${shown}: ${message}`) };
  }
  return { ok: true, config: parsed.config };
}
