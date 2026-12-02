import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EXIT_CLEAN, EXIT_ERROR, EXIT_FINDINGS, MAX_FILE_BYTES } from "../src/check.js";
import { DIFF_USAGE, runDiff } from "../src/diff.js";

const BEFORE = "# Billing\n\nThe service MUST retry failed charges.\n";
/** The same spec with one more paragraph that has a vague term, so it adds a new AMBIGUOUS_TERM flag. */
const WITH_VAGUE = `${BEFORE}\nThe UI MUST feel intuitive.\n`;
/** A flagged term is removed, and nothing new is added, so the run finds only resolved flags. */
const SPEED_BEFORE = "# Speed\n\nSpeed MUST stay fast.\n";
const SPEED_AFTER = "# Speed\n\nSpeed is measured.\n";

let root: string;

async function write(relative: string, text: string): Promise<void> {
  const full = join(root, relative);
  await mkdir(join(full, ".."), { recursive: true });
  await writeFile(full, text, "utf8");
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "augeron-diff-"));
  await write("docs/before.md", BEFORE);
  await write("docs/same.md", BEFORE);
  await write("docs/vague.md", WITH_VAGUE);
  await write("docs/speed-before.md", SPEED_BEFORE);
  await write("docs/speed-after.md", SPEED_AFTER);
  // "# A" followed by two bytes that are not valid UTF-8.
  await writeFile(join(root, "docs/latin1.md"), Buffer.from([0x23, 0x20, 0x41, 0xff, 0xfe, 0x0a]));
  await write("oversize/big.md", "a".repeat(MAX_FILE_BYTES + 1));
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

/** Runs `augeron diff` with the given arguments, in the fixture root, and captures stdout and stderr. */
async function run(args: readonly string[]): Promise<RunResult> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runDiff(["diff", ...args], root, {
    stdout: (text) => out.push(text),
    stderr: (text) => err.push(text),
  });
  return { code, stdout: out.join(""), stderr: err.join("") };
}

describe("augeron diff exit codes", () => {
  it("exits 0 and prints the summary when the two versions are identical", async () => {
    const result = await run(["docs/before.md", "docs/same.md"]);
    expect(result.code).toBe(EXIT_CLEAN);
    expect(result.stdout).toBe(
      "0 new flags, 0 resolved, 0 added, 0 removed, 0 changed paragraphs. Score 100 -> 100.\n",
    );
    expect(result.stderr).toBe("");
  });

  it("exits 1 when the after version has a flag the before version does not", async () => {
    const result = await run(["docs/before.md", "docs/vague.md"]);
    expect(result.code).toBe(EXIT_FINDINGS);
    expect(result.stdout).toContain("1 new flag, 0 resolved, 1 added, 0 removed, 0 changed paragraphs.");
    expect(result.stdout).toContain("### New flags\n- §1b [AMBIGUOUS_TERM] Vague term \"intuitive\"");
  });

  it("exits 0 when the after version only resolves flags", async () => {
    const result = await run(["docs/speed-before.md", "docs/speed-after.md"]);
    expect(result.code).toBe(EXIT_CLEAN);
    expect(result.stdout).toContain("0 new flags, 1 resolved,");
    expect(result.stdout).toContain("### Resolved flags\n- §1a [AMBIGUOUS_TERM] Vague term \"fast\"");
    expect(result.stdout).not.toContain("### New flags");
  });

  it("exits 2 when a file does not exist, names it on stderr, and prints no comparison", async () => {
    const result = await run(["docs/missing.md", "docs/same.md"]);
    expect(result.code).toBe(EXIT_ERROR);
    expect(result.stderr).toContain("augeron: docs/missing.md: cannot read: ENOENT");
    expect(result.stdout).toBe("");
  });

  it("exits 2 for a file over the size limit", async () => {
    const result = await run(["oversize/big.md", "docs/before.md"]);
    expect(result.code).toBe(EXIT_ERROR);
    expect(result.stderr).toMatch(/^augeron: oversize\/big\.md: file is \d+ bytes, over the 204800-byte limit/);
    expect(result.stdout).toBe("");
  });

  it("exits 2 for a file that is not UTF-8", async () => {
    const result = await run(["docs/latin1.md", "docs/before.md"]);
    expect(result.code).toBe(EXIT_ERROR);
    expect(result.stderr).toContain("augeron: docs/latin1.md: cannot read: file is not valid UTF-8");
  });

  it("exits 2 for a usage error: one file, three files, a bad format, or an unknown option", async () => {
    expect((await run(["docs/before.md"])).code).toBe(EXIT_ERROR);
    expect((await run(["docs/before.md", "docs/same.md", "docs/vague.md"])).code).toBe(EXIT_ERROR);
    expect((await run(["--format", "sarif", "docs/before.md", "docs/same.md"])).code).toBe(EXIT_ERROR);
    expect((await run(["--bogus", "docs/before.md", "docs/same.md"])).code).toBe(EXIT_ERROR);
  });

  it("prints the usage text on stderr for a usage error", async () => {
    const result = await run(["docs/before.md"]);
    expect(result.stderr).toContain("augeron: diff needs exactly two files, the before version and the after version. Got 1.");
    expect(result.stderr).toContain(DIFF_USAGE);
    expect(result.stdout).toBe("");
  });

  it("exits 0 and prints the usage text for --help", async () => {
    const result = await run(["--help"]);
    expect(result.code).toBe(EXIT_CLEAN);
    expect(result.stdout).toBe(DIFF_USAGE);
  });
});

describe("augeron diff --format json", () => {
  it("prints the comparison object, with the exit code from the new flags", async () => {
    const result = await run(["--format", "json", "docs/before.md", "docs/vague.md"]);
    expect(result.code).toBe(EXIT_FINDINGS);
    const comparison = JSON.parse(result.stdout) as {
      added: { coordinate: string; role: string; text: string }[];
      removed: unknown[];
      changed: unknown[];
      newFlags: { coordinate: string; type: string; message: string }[];
      resolvedFlags: unknown[];
      beforeScore: number;
      afterScore: number;
    };
    expect(comparison.added).toEqual([
      { coordinate: "§1b", role: "Requirement", text: "The UI MUST feel intuitive." },
    ]);
    expect(comparison.removed).toEqual([]);
    expect(comparison.changed).toEqual([]);
    expect(comparison.newFlags).toEqual([
      { coordinate: "§1b", type: "AMBIGUOUS_TERM", message: 'Vague term "intuitive" needs a measurable target.' },
    ]);
    expect(comparison.resolvedFlags).toEqual([]);
    expect(comparison.beforeScore).toBe(100);
    // The requirement scores 100, and the flagged paragraph scores 85 (one AMBIGUOUS_TERM). (100 + 85) / 2 = 92.5, rounded to 93.
    expect(comparison.afterScore).toBe(93);
  });

  it("gives the same output on every run", async () => {
    const first = await run(["--format", "json", "docs/before.md", "docs/vague.md"]);
    const second = await run(["--format", "json", "docs/before.md", "docs/vague.md"]);
    expect(second.stdout).toBe(first.stdout);
  });
});
