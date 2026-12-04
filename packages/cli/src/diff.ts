import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { compareDocuments, MAX_FILE_BYTES, renderComparison } from "@augeron/core";
import { loadAuditConfig } from "./config.js";
import {
  EXIT_CLEAN,
  EXIT_ERROR,
  EXIT_FINDINGS,
  readSource,
  type CheckIO,
} from "./check.js";

const FORMATS = ["text", "json"] as const;
export type DiffFormat = (typeof FORMATS)[number];

function isDiffFormat(value: string): value is DiffFormat {
  return (FORMATS as readonly string[]).includes(value);
}

/**
 * The usage text. --config works like `augeron check`: without it, .augeron.json in the working directory is applied
 * when it exists. A config error exits 2 before any file is read.
 */
export const DIFF_USAGE = `Usage: augeron diff [options] <before.md> <after.md>

Compares two versions of one spec. Reports the flags that are new or resolved, the paragraphs that were
added, removed, or changed, and the quality score of each version. Makes no network calls.

Options:
  --format <text|json>  Output format (default: text). JSON is the comparison object itself.
  --config <file>       Rule config as JSON, applied to both versions. Same keys as check.
                        Without it, .augeron.json in the working directory is used when it exists.
  -h, --help            Show this help.

Exit codes:
  0  No new flags.
  1  At least one new flag.
  2  Usage error, an invalid or unreadable config file, or a file that cannot be read as UTF-8 or is over
     ${MAX_FILE_BYTES} bytes.
`;

export type ParsedDiffArgv =
  | { kind: "diff"; format: DiffFormat; config?: string; before: string; after: string }
  | { kind: "help" }
  | { kind: "usage"; message: string };

/** Wraps parseArgs so an unknown option or a missing value comes back as a message, not a throw. */
function parseFlags(args: readonly string[]) {
  try {
    return {
      ok: true as const,
      result: parseArgs({
        args: [...args],
        allowPositionals: true,
        strict: true,
        options: {
          format: { type: "string" },
          config: { type: "string" },
          help: { type: "boolean", short: "h" },
        },
      }),
    };
  } catch (error) {
    return { ok: false as const, message: error instanceof Error ? error.message : String(error) };
  }
}

/** Parses the argument vector, where argv[0] is "diff". Every mistake comes back as a usage result. */
export function parseDiffArgv(argv: readonly string[]): ParsedDiffArgv {
  const flags = parseFlags(argv.slice(1));
  if (!flags.ok) return { kind: "usage", message: flags.message };
  const { values, positionals } = flags.result;
  if (values.help === true) return { kind: "help" };

  const format = values.format ?? "text";
  if (!isDiffFormat(format)) {
    return { kind: "usage", message: `--format must be one of: text, json. Got "${format}".` };
  }
  if (values.config === "") return { kind: "usage", message: "--config needs a file name." };
  if (positionals.length !== 2) {
    return {
      kind: "usage",
      message: `diff needs exactly two files, the before version and the after version. Got ${positionals.length}.`,
    };
  }
  const [before = "", after = ""] = positionals;
  return {
    kind: "diff",
    format,
    ...(values.config !== undefined ? { config: values.config } : {}),
    before,
    after,
  };
}

/**
 * Runs `augeron diff` and returns the exit code. The config is loaded first, the same way `check` loads it. Both files
 * are read as UTF-8 with the same size limit as `check`. Exit 2 means a usage, config, or read error, so no comparison
 * is printed. Exit 1 means at least one flag is new.
 */
export async function runDiff(argv: readonly string[], cwd: string, io: CheckIO): Promise<number> {
  const parsed = parseDiffArgv(argv);
  if (parsed.kind === "help") {
    io.stdout(DIFF_USAGE);
    return EXIT_CLEAN;
  }
  if (parsed.kind === "usage") {
    io.stderr(`augeron: ${parsed.message}\n\n${DIFF_USAGE}`);
    return EXIT_ERROR;
  }

  const loaded = await loadAuditConfig(parsed.config, cwd);
  if (!loaded.ok) {
    for (const message of loaded.messages) {
      io.stderr(`augeron: ${message}\n`);
    }
    return EXIT_ERROR;
  }

  const before = await readSource(resolve(cwd, parsed.before));
  const after = await readSource(resolve(cwd, parsed.after));
  if (!before.ok || !after.ok) {
    if (!before.ok) io.stderr(`augeron: ${parsed.before}: ${before.message}\n`);
    if (!after.ok) io.stderr(`augeron: ${parsed.after}: ${after.message}\n`);
    return EXIT_ERROR;
  }

  const comparison = compareDocuments(before.text, after.text, loaded.config);
  const report =
    parsed.format === "json" ? `${JSON.stringify(comparison, null, 2)}\n` : `${renderComparison(comparison)}\n`;
  io.stdout(report);
  return comparison.newFlags.length > 0 ? EXIT_FINDINGS : EXIT_CLEAN;
}
