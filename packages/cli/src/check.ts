import { readdir, realpath, stat, writeFile } from "node:fs/promises";
import { extname, join, relative, resolve, sep } from "node:path";
import { parseArgs, TextDecoder } from "node:util";
import { computeAuditFlags, flattenNodes, parseDocument, scoreDocument, type AuditConfig, type FlagType } from "@augeron/core";
import { readRegularFile } from "./bounded-read.js";
import { CONFIG_FILE_NAME, loadAuditConfig } from "./config.js";
import {
  FLAG_TYPES,
  formatJson,
  formatSarif,
  formatText,
  isFlagType,
  type FileReport,
  type Finding,
} from "./format.js";

/** Files over this many UTF-8 bytes are refused. This is the same 200 KB limit the MCP server applies. */
export const MAX_FILE_BYTES = 204_800;

export const EXIT_CLEAN = 0;
export const EXIT_FINDINGS = 1;
export const EXIT_ERROR = 2;

const FORMATS = ["text", "json", "sarif"] as const;
export type OutputFormat = (typeof FORMATS)[number];

function isOutputFormat(value: string): value is OutputFormat {
  return (FORMATS as readonly string[]).includes(value);
}

/** "any" makes every finding fail. A list makes only the findings of those flag types fail. */
export type FailOn = "any" | readonly FlagType[];

export const USAGE = `Usage: augeron check [options] <file|directory>...

Runs the Augeron audit on Markdown files and reports every finding. A directory is searched
recursively for *.md and *.markdown files. node_modules and dot-directories are skipped. A directory with no
Markdown files is an error, so a wrong path in a script fails instead of passing.

Options:
  --format <text|json|sarif>  Output format (default: text).
  --output <file>             Write the report to a file instead of stdout.
  --config <file>             Rule config as JSON. Without this option, .augeron.json in the working
                              directory is used when it exists. See the README for the keys.
  --fail-on <list>            Comma-separated flag types that make the exit code 1, or "any".
                              Types: ${FLAG_TYPES.join(", ")}.
                              The default is "any".
  -q, --quiet                 In text format, print nothing when there are no findings.
  -h, --help                  Show this help.

Exit codes:
  0  No failing findings.
  1  At least one failing finding.
  2  Usage error, an invalid config file, a directory with no Markdown files, or a file that cannot be read
     as UTF-8 or is over ${MAX_FILE_BYTES} bytes.
`;

export interface CheckOptions {
  format: OutputFormat;
  output?: string;
  /** Path of the rule config. When absent, .augeron.json in the working directory is used if it exists. */
  config?: string;
  failOn: FailOn;
  quiet: boolean;
  inputs: readonly string[];
}

export type ParsedArgv =
  | { kind: "check"; options: CheckOptions }
  | { kind: "help" }
  | { kind: "usage"; message: string };

/** A file or directory that could not be checked. `path` is relative to the working directory. */
export interface ToolError {
  path: string;
  message: string;
}

export interface CheckRun {
  files: FileReport[];
  errors: ToolError[];
  /** Given directories that hold no Markdown file, as the user typed them. */
  emptyDirs: string[];
}

export interface CheckIO {
  stdout(text: string): void;
  stderr(text: string): void;
}

function compareText(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

function describeError(error: unknown): string {
  if (typeof error === "object" && error !== null && "code" in error && typeof error.code === "string") {
    return error.code;
  }
  return error instanceof Error ? error.message : String(error);
}

/** Path relative to cwd with forward slashes. This is the path shown in every output format. */
function displayPath(absolute: string, cwd: string): string {
  const shown = relative(cwd, absolute).split(sep).join("/");
  return shown === "" ? "." : shown;
}

/** Parses a --fail-on value. Every entry is checked before "any" is applied, so "any,bogus" is still an error. */
function parseFailOn(raw: string): { ok: true; value: FailOn } | { ok: false; message: string } {
  const names = raw.split(",").map((name) => name.trim());
  for (const name of names) {
    if (name === "") {
      return { ok: false, message: `--fail-on has an empty entry in "${raw}".` };
    }
    if (name !== "any" && !isFlagType(name)) {
      return {
        ok: false,
        message: `--fail-on names an unknown flag type "${name}". Use "any" or one of: ${FLAG_TYPES.join(", ")}.`,
      };
    }
  }
  if (names.includes("any")) return { ok: true, value: "any" };
  const types: FlagType[] = [];
  for (const name of names) {
    if (isFlagType(name) && !types.includes(name)) types.push(name);
  }
  return { ok: true, value: types };
}

/** Wraps parseArgs so an unknown option or a missing value comes back as a message, not a throw. */
function parseFlags(args: readonly string[]) {
  try {
    const result = parseArgs({
      args: [...args],
      allowPositionals: true,
      strict: true,
      options: {
        format: { type: "string" },
        output: { type: "string" },
        config: { type: "string" },
        "fail-on": { type: "string" },
        quiet: { type: "boolean", short: "q" },
        help: { type: "boolean", short: "h" },
      },
    });
    return { ok: true as const, result };
  } catch (error) {
    return { ok: false as const, message: error instanceof Error ? error.message : String(error) };
  }
}

/** Parses the argument vector after the program name. Every mistake comes back as a usage result. */
export function parseArgv(argv: readonly string[]): ParsedArgv {
  const [command, ...rest] = argv;
  if (command === undefined) {
    return {
      kind: "usage",
      message: "missing command. Use: augeron check [options] <file|directory>... or augeron diff <before.md> <after.md>",
    };
  }
  if (command === "-h" || command === "--help") return { kind: "help" };
  if (command !== "check") {
    return { kind: "usage", message: `unknown command "${command}". The commands are "check" and "diff".` };
  }

  const flags = parseFlags(rest);
  if (!flags.ok) return { kind: "usage", message: flags.message };
  const { values, positionals } = flags.result;
  if (values.help === true) return { kind: "help" };

  const format = values.format ?? "text";
  if (!isOutputFormat(format)) {
    return { kind: "usage", message: `--format must be one of: ${FORMATS.join(", ")}. Got "${format}".` };
  }
  if (values.output === "") return { kind: "usage", message: "--output needs a file name." };
  if (values.config === "") return { kind: "usage", message: "--config needs a file name." };

  let failOn: FailOn = "any";
  if (values["fail-on"] !== undefined) {
    const parsed = parseFailOn(values["fail-on"]);
    if (!parsed.ok) return { kind: "usage", message: parsed.message };
    failOn = parsed.value;
  }

  if (positionals.length === 0) return { kind: "usage", message: "no files or directories given." };

  return {
    kind: "check",
    options: {
      format,
      ...(values.output !== undefined ? { output: values.output } : {}),
      ...(values.config !== undefined ? { config: values.config } : {}),
      failOn,
      quiet: values.quiet === true,
      inputs: positionals,
    },
  };
}

const MARKDOWN_EXTENSIONS: ReadonlySet<string> = new Set([".md", ".markdown"]);

/** Adds the Markdown files under `dir`. Subdirectories named node_modules or starting with "." are skipped. */
async function collectMarkdown(dir: string, cwd: string, found: Set<string>, errors: ToolError[]): Promise<void> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (error) {
    errors.push({ path: displayPath(dir, cwd), message: `cannot read directory: ${describeError(error)}` });
    return;
  }
  // Symbolic links are left out, so a link cannot make the walk loop or leave the tree.
  const sorted = [...entries].sort((a, b) => compareText(a.name, b.name));
  for (const entry of sorted) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
      await collectMarkdown(full, cwd, found, errors);
    } else if (entry.isFile() && MARKDOWN_EXTENSIONS.has(extname(entry.name).toLowerCase())) {
      found.add(full);
    }
  }
}

export interface Discovery {
  /** Absolute file paths to check, sorted and without duplicates. */
  files: string[];
  /**
   * Every absolute path the run reads or names as an input file: `files`, plus each named input that is not a directory,
   * including one that could not be stat'd. The --output guard compares against this list.
   */
  inputPaths: string[];
  errors: ToolError[];
  /** Given directories with no Markdown file, as the user typed them. */
  emptyDirs: string[];
}

/**
 * Expands the inputs into files. A named file is checked whatever its extension. A named directory is searched
 * recursively for *.md and *.markdown files.
 */
export async function discoverFiles(inputs: readonly string[], cwd: string): Promise<Discovery> {
  const found = new Set<string>();
  const inputPaths = new Set<string>();
  const errors: ToolError[] = [];
  const emptyDirs: string[] = [];
  for (const input of inputs) {
    const target = resolve(cwd, input);
    let isDirectory: boolean;
    try {
      isDirectory = (await stat(target)).isDirectory();
    } catch (error) {
      errors.push({ path: displayPath(target, cwd), message: `cannot read: ${describeError(error)}` });
      inputPaths.add(target);
      continue;
    }
    if (isDirectory) {
      // A local set, so files already named by another input cannot hide an empty directory.
      const inDir = new Set<string>();
      await collectMarkdown(target, cwd, inDir, errors);
      if (inDir.size === 0) emptyDirs.push(input);
      for (const file of inDir) found.add(file);
    } else {
      found.add(target);
    }
  }
  for (const file of found) inputPaths.add(file);
  return {
    files: [...found].sort(compareText),
    inputPaths: [...inputPaths].sort(compareText),
    errors,
    emptyDirs,
  };
}

/** Position used for a node that has no source span. The first line and column of the file. */
const FALLBACK_POSITION = { startLine: 1, startColumn: 1, endLine: 1, endColumn: 1 } as const;

/** The findings of one Markdown file, and its quality score. */
export interface MarkdownCheck {
  findings: Finding[];
  score: number;
}

/**
 * Parses the Markdown and returns every finding from the full audit, with the document's quality score. Pure: it
 * does no I/O. Findings come back in document order. The formatters sort them again. `config` is applied the same way
 * computeAuditFlags applies it, so a disabled type is absent from the findings and from the score.
 */
export function checkMarkdown(markdown: string, config?: AuditConfig): MarkdownCheck {
  const tree = parseDocument(markdown);
  const flagsById = computeAuditFlags(tree, config);
  const score = scoreDocument(tree, flagsById).score;
  const findings: Finding[] = [];
  for (const node of flattenNodes(tree)) {
    const position = node.source ?? FALLBACK_POSITION;
    for (const flag of flagsById.get(node.id) ?? []) {
      findings.push({
        type: flag.type,
        coordinate: node.coordinate,
        message: flag.message,
        ...(flag.relatedCoordinate !== undefined ? { relatedCoordinate: flag.relatedCoordinate } : {}),
        startLine: position.startLine,
        startColumn: position.startColumn,
        endLine: position.endLine,
        endColumn: position.endColumn,
      });
    }
  }
  return { findings, score };
}

export type ReadResult = { ok: true; text: string } | { ok: false; message: string };

/** Reads one file as strict UTF-8. Files over the size limit, non-regular files, and files that are not UTF-8 are refused. */
export async function readSource(absolute: string): Promise<ReadResult> {
  let bytes: Buffer;
  try {
    const read = await readRegularFile(absolute, MAX_FILE_BYTES);
    if (read.kind === "not-regular") return { ok: false, message: "not a regular file" };
    if (read.kind === "too-large") {
      if (read.size === undefined) {
        return { ok: false, message: `file is over the ${MAX_FILE_BYTES}-byte limit` };
      }
      return { ok: false, message: `file is ${read.size} bytes, over the ${MAX_FILE_BYTES}-byte limit` };
    }
    bytes = read.bytes;
  } catch (error) {
    return { ok: false, message: `cannot read: ${describeError(error)}` };
  }
  try {
    return { ok: true, text: new TextDecoder("utf-8", { fatal: true }).decode(bytes) };
  } catch {
    return { ok: false, message: "cannot read: file is not valid UTF-8" };
  }
}

/** The audit applied to one file's Markdown. `checkMarkdown` is the default. Tests pass a replacement. */
export type MarkdownAudit = (markdown: string, config?: AuditConfig) => MarkdownCheck;

/**
 * Reads and audits each discovered file. A file that fails to read or to audit goes into `errors`, and the rest still
 * run. Split from discovery so the discovery is done once per run.
 */
export async function auditDiscovered(
  discovery: Discovery,
  cwd: string,
  config?: AuditConfig,
  audit: MarkdownAudit = checkMarkdown,
): Promise<CheckRun> {
  const files: FileReport[] = [];
  const errors: ToolError[] = [...discovery.errors];
  for (const absolute of discovery.files) {
    const shown = displayPath(absolute, cwd);
    const source = await readSource(absolute);
    if (!source.ok) {
      errors.push({ path: shown, message: source.message });
      continue;
    }
    let checked: MarkdownCheck;
    try {
      checked = audit(source.text, config);
    } catch (error) {
      errors.push({ path: shown, message: `audit failed: ${describeError(error)}` });
      continue;
    }
    files.push({ path: shown, absolutePath: absolute, score: checked.score, findings: checked.findings });
  }
  return { files, errors, emptyDirs: discovery.emptyDirs };
}

/** Discovers, reads, and audits every file. A file that fails to read goes into `errors`, and the rest still run. */
export async function checkFiles(
  inputs: readonly string[],
  cwd: string,
  config?: AuditConfig,
  audit: MarkdownAudit = checkMarkdown,
): Promise<CheckRun> {
  return auditDiscovered(await discoverFiles(inputs, cwd), cwd, config, audit);
}

/** Number of findings whose type makes the run fail under `failOn`. */
export function failingCount(files: readonly FileReport[], failOn: FailOn): number {
  let count = 0;
  for (const file of files) {
    for (const finding of file.findings) {
      if (failOn === "any" || failOn.includes(finding.type)) count += 1;
    }
  }
  return count;
}

/**
 * Runs `augeron check` and returns the exit code. Report text goes through `io`, or into a file with --output.
 * Exit 2 wins over exit 1, so a run with an unreadable file never looks like a plain findings failure.
 */
export async function runCheck(argv: readonly string[], cwd: string, io: CheckIO): Promise<number> {
  const parsed = parseArgv(argv);
  if (parsed.kind === "help") {
    io.stdout(USAGE);
    return EXIT_CLEAN;
  }
  if (parsed.kind === "usage") {
    io.stderr(`augeron: ${parsed.message}\n\n${USAGE}`);
    return EXIT_ERROR;
  }

  const { options } = parsed;
  const discovery = await discoverFiles(options.inputs, cwd);

  // Checked before any output or write. The report must never replace a file the run reads, and the config file
  // is one of those, so a report written over it would break the next run.
  if (options.output !== undefined) {
    const configFile = resolve(cwd, options.config ?? CONFIG_FILE_NAME);
    if (await outputCollides(resolve(cwd, options.output), [...discovery.inputPaths, configFile])) {
      io.stderr(`augeron: --output ${options.output} would overwrite an input file. Choose another output path.\n`);
      return EXIT_ERROR;
    }
  }

  const loaded = await loadAuditConfig(options.config, cwd);
  if (!loaded.ok) {
    for (const message of loaded.messages) {
      io.stderr(`augeron: ${message}\n`);
    }
    if (options.output !== undefined) io.stderr(notWrittenMessage(options.output));
    return EXIT_ERROR;
  }

  const run = await auditDiscovered(discovery, cwd, loaded.config);
  for (const dir of run.emptyDirs) {
    io.stderr(`augeron: no Markdown files found under ${dir}\n`);
  }
  for (const error of run.errors) {
    io.stderr(`augeron: ${error.path}: ${error.message}\n`);
  }

  const totalFindings = run.files.reduce((sum, file) => sum + file.findings.length, 0);
  const severity = loaded.config?.severity;
  let report: string;
  if (options.format === "json") {
    report = formatJson(run.files);
  } else if (options.format === "sarif") {
    report = formatSarif(run.files, severity);
  } else {
    report = options.quiet && totalFindings === 0 ? "" : formatText(run.files, severity);
  }

  let code = EXIT_CLEAN;
  if (run.errors.length > 0 || run.emptyDirs.length > 0) {
    code = EXIT_ERROR;
  } else if (failingCount(run.files, options.failOn) > 0) {
    code = EXIT_FINDINGS;
  }

  if (options.output !== undefined) {
    // An exit-2 run never writes its report. The file keeps whatever it held before.
    if (code === EXIT_ERROR) {
      io.stderr(notWrittenMessage(options.output));
    } else {
      try {
        await writeFile(resolve(cwd, options.output), report, "utf8");
      } catch (error) {
        io.stderr(`augeron: cannot write ${options.output}: ${describeError(error)}\n`);
        code = EXIT_ERROR;
      }
    }
  } else if (report !== "" && !(code === EXIT_ERROR && run.files.length === 0)) {
    // A run that checked no file has no report. Its errors on stderr are the whole output.
    io.stdout(report);
  }
  return code;
}

function notWrittenMessage(output: string): string {
  return `augeron: --output ${output} not written because the run failed.\n`;
}

/**
 * True when `output` names one of the `inputs`, or a file that is the same file as one of them. A symlink or hard
 * link to an input counts, because writing through it would change the input.
 */
async function outputCollides(output: string, inputs: readonly string[]): Promise<boolean> {
  for (const input of inputs) {
    if (input === output) return true;
    if (await isSameExistingFile(output, input)) return true;
  }
  return false;
}

/**
 * True when both paths name the same existing file. Compares the real path first, then the device and inode, which
 * catches a hard link. A path that does not exist is never the same file as another.
 */
async function isSameExistingFile(a: string, b: string): Promise<boolean> {
  try {
    const [realA, realB] = await Promise.all([realpath(a), realpath(b)]);
    if (realA === realB) return true;
    const [infoA, infoB] = await Promise.all([stat(realA), stat(realB)]);
    return infoA.ino !== 0 && infoA.ino === infoB.ino && infoA.dev === infoB.dev;
  } catch {
    return false;
  }
}
