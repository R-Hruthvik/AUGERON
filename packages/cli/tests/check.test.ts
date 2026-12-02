import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EXIT_CLEAN, EXIT_ERROR, EXIT_FINDINGS, MAX_FILE_BYTES, runCheck, USAGE } from "../src/check.js";
import { FLAG_TYPES } from "../src/format.js";

/** A spec with a contradiction (§1.1a vs §1.2a), unverified numeric claims, and a broken § reference (§1.2b). */
const SPEC = [
  "# Retention", //                                  1
  "", //                                              2
  "## Storage", //                                    3
  "", //                                              4
  "Personal data retention MUST stay under 30 days.", // 5
  "", //                                              6
  "## Deletion", //                                   7
  "", //                                              8
  "The team MUST keep personal data retention at 90 days.", // 9
  "", //                                              10
  "Deletion jobs are described in §9.9z.", //         11
  "", //
].join("\n");

const BROKEN_ONLY = "# Links\n\nSee §9.9z for the timing.\n";
const CLEAN = "# Clean\n\nThis page has no claims.\n";

let root: string;

async function write(relative: string, text: string): Promise<void> {
  const full = join(root, relative);
  await mkdir(join(full, ".."), { recursive: true });
  await writeFile(full, text, "utf8");
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "augeron-cli-"));
  await write("docs/spec.md", SPEC);
  await write("docs/broken.md", BROKEN_ONLY);
  await write("docs/clean.md", CLEAN);
  await write("docs/nested/inner.markdown", "# Inner\n\nPlain text only.\n");
  // None of these may appear in a directory run: node_modules, dot-directories, and non-Markdown files.
  await write("docs/node_modules/pkg/readme.md", "# Pkg\n\nSee §9.9z.\n");
  await write("docs/.hidden/notes.md", "# Hidden\n\nSee §9.9z.\n");
  await write("docs/notes.txt", "See §9.9z.\n");
  // Exactly at the limit is accepted. One byte more is refused.
  await write("edge/exact.md", `# Exact\n\n${"a".repeat(MAX_FILE_BYTES - 9)}`);
  await write("oversize/big.md", `# Big\n\n${"word ".repeat(40_960)}`);
  await mkdir(join(root, "out"));
  // A directory with no Markdown file, and one whose only file is a .txt. Both must fail the run.
  await mkdir(join(root, "blank"));
  await write("notes-only/notes.txt", "See §9.9z.\n");
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

/** Runs the check in the fixture root, and captures what it writes to stdout and stderr. */
async function run(args: readonly string[]): Promise<RunResult> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runCheck(args, root, {
    stdout: (text) => out.push(text),
    stderr: (text) => err.push(text),
  });
  return { code, stdout: out.join(""), stderr: err.join("") };
}

interface JsonFinding {
  type: string;
  coordinate: string;
  message: string;
  relatedCoordinate?: string;
  startLine: number;
  startColumn: number;
  endLine: number;
  endColumn: number;
}

interface JsonFile {
  path: string;
  score: number;
  findings: JsonFinding[];
}

async function runJson(args: readonly string[]): Promise<{ code: number; files: JsonFile[] }> {
  const result = await run(["check", "--format", "json", ...args]);
  const report = JSON.parse(result.stdout) as { files: JsonFile[] };
  return { code: result.code, files: report.files };
}

describe("augeron check on a file with a contradiction and a broken reference", () => {
  it("prints one text line per finding, the file's score, then the summary, and exits 1", async () => {
    const result = await run(["check", "docs/spec.md"]);
    expect(result.code).toBe(EXIT_FINDINGS);
    const lines = result.stdout.trimEnd().split("\n");
    expect(lines).toHaveLength(7);
    expect(lines[0]).toMatch(/^docs\/spec\.md:5:1  CONTRADICTION  §1\.1a  /);
    expect(lines[1]).toMatch(/^docs\/spec\.md:5:1  UNVERIFIED_CLAIM  §1\.1a  /);
    expect(lines[2]).toMatch(/^docs\/spec\.md:9:1  CONTRADICTION  §1\.2a  /);
    expect(lines[3]).toMatch(/^docs\/spec\.md:9:1  UNVERIFIED_CLAIM  §1\.2a  /);
    expect(lines[4]).toMatch(/^docs\/spec\.md:11:1  BROKEN_REF  §1\.2b  /);
    // §1.1a and §1.2a each lose 50 (CONTRADICTION 40, UNVERIFIED_CLAIM 10). §1.2b loses 25. (50 + 50 + 75) / 3 = 58.33.
    expect(lines[5]).toBe("docs/spec.md  score 58/100");
    expect(lines[6]).toBe("5 findings in 1 file");
  });

  it("puts every finding on the line its node starts at in the file", async () => {
    const source = (await readFile(join(root, "docs/spec.md"), "utf8")).split("\n");
    const { files } = await runJson(["docs/spec.md"]);
    const findings = files[0]?.findings ?? [];
    expect(findings).toHaveLength(5);
    for (const finding of findings) {
      const line = source[finding.startLine - 1] ?? "";
      if (finding.coordinate === "§1.1a") expect(line).toContain("Personal data retention");
      if (finding.coordinate === "§1.2a") expect(line).toContain("The team MUST keep");
      if (finding.coordinate === "§1.2b") expect(line).toContain("§9.9z");
      expect(finding.startColumn).toBe(1);
      expect(finding.endLine).toBe(finding.startLine);
      expect(finding.endColumn).toBe((source[finding.startLine - 1] ?? "").length + 1);
    }
  });

  it("links a contradiction to the paragraph it conflicts with", async () => {
    const { files } = await runJson(["docs/spec.md"]);
    const contradictions = (files[0]?.findings ?? []).filter((f) => f.type === "CONTRADICTION");
    expect(contradictions.map((f) => [f.coordinate, f.relatedCoordinate])).toEqual([
      ["§1.1a", "§1.2a"],
      ["§1.2a", "§1.1a"],
    ]);
  });

  it("reports the score in JSON, as the same value the text line shows", async () => {
    const { files } = await runJson(["docs/spec.md"]);
    expect(files[0]?.score).toBe(58);
    const clean = await runJson(["docs/clean.md"]);
    expect(clean.files[0]?.score).toBe(100);
  });

  it("gives the same output on every run, and whatever order the inputs come in", async () => {
    const first = await run(["check", "docs/spec.md", "docs/broken.md"]);
    const second = await run(["check", "docs/spec.md", "docs/broken.md"]);
    const reversed = await run(["check", "docs/broken.md", "docs/spec.md"]);
    expect(second.stdout).toBe(first.stdout);
    expect(reversed.stdout).toBe(first.stdout);
  });
});

describe("directory discovery", () => {
  it("recurses into subdirectories and skips node_modules, dot-directories, and non-Markdown files", async () => {
    const { files } = await runJson(["docs"]);
    expect(files.map((file) => file.path)).toEqual([
      "docs/broken.md",
      "docs/clean.md",
      "docs/nested/inner.markdown",
      "docs/spec.md",
    ]);
  });

  it("reports the same file once when it is named twice", async () => {
    const { files } = await runJson(["docs/spec.md", "docs", "docs/spec.md"]);
    expect(files.map((file) => file.path).filter((p) => p === "docs/spec.md")).toHaveLength(1);
  });
});

describe("exit codes", () => {
  it("exits 0 when a file has no findings", async () => {
    const result = await run(["check", "docs/clean.md"]);
    expect(result.code).toBe(EXIT_CLEAN);
    expect(result.stdout).toBe("0 findings in 0 files\n");
  });

  it("exits 1 on a broken reference alone", async () => {
    expect((await run(["check", "docs/broken.md"])).code).toBe(EXIT_FINDINGS);
  });

  it("exits 2 when a named file does not exist, and still reports the other files", async () => {
    const result = await run(["check", "docs/spec.md", "docs/missing.md"]);
    expect(result.code).toBe(EXIT_ERROR);
    expect(result.stderr).toContain("docs/missing.md: cannot read: ENOENT");
    expect(result.stdout).toContain("docs/spec.md:11:1  BROKEN_REF");
  });

  it("exits 2 for a file over the 204800-byte limit, with a tool error", async () => {
    const result = await run(["check", "oversize/big.md"]);
    expect(result.code).toBe(EXIT_ERROR);
    expect(result.stderr).toMatch(/^augeron: oversize\/big\.md: file is \d+ bytes, over the 204800-byte limit/);
    expect(result.stdout).toBe("0 findings in 0 files\n");
  });

  it("accepts a file of exactly the 204800-byte limit", async () => {
    expect((await run(["check", "edge/exact.md"])).code).toBe(EXIT_CLEAN);
  });

  it("exits 2 for a usage error: no files, an unknown option, a bad format, or a bad flag type", async () => {
    expect((await run(["check"])).code).toBe(EXIT_ERROR);
    expect((await run(["check", "--bogus", "docs/spec.md"])).code).toBe(EXIT_ERROR);
    expect((await run(["check", "--format", "xml", "docs/spec.md"])).code).toBe(EXIT_ERROR);
    expect((await run(["check", "--fail-on", "NOPE", "docs/spec.md"])).code).toBe(EXIT_ERROR);
    expect((await run(["lint", "docs/spec.md"])).code).toBe(EXIT_ERROR);
  });

  it("names the problem on stderr for a usage error", async () => {
    const result = await run(["check", "--format", "xml", "docs/spec.md"]);
    expect(result.stderr).toContain('--format must be one of: text, json, sarif. Got "xml".');
    expect(result.stderr).toContain(USAGE);
  });

  it("exits 0 for --help and prints the usage text", async () => {
    const result = await run(["check", "--help"]);
    expect(result.code).toBe(EXIT_CLEAN);
    expect(result.stdout).toBe(USAGE);
  });
});

describe("directories with no Markdown files", () => {
  it("exits 2 and names the path when the directory is empty", async () => {
    const result = await run(["check", "blank"]);
    expect(result.code).toBe(EXIT_ERROR);
    expect(result.stderr).toBe("augeron: no Markdown files found under blank\n");
  });

  it("exits 2 when the directory holds only a non-Markdown file", async () => {
    const result = await run(["check", "notes-only"]);
    expect(result.code).toBe(EXIT_ERROR);
    expect(result.stderr).toBe("augeron: no Markdown files found under notes-only\n");
    expect(result.stdout).toBe("0 findings in 0 files\n");
  });

  it("exits 2 for a good file plus an empty directory, and still reports the file", async () => {
    const result = await run(["check", "docs/spec.md", "blank"]);
    expect(result.code).toBe(EXIT_ERROR);
    expect(result.stderr).toBe("augeron: no Markdown files found under blank\n");
    expect(result.stdout).toContain("docs/spec.md:11:1  BROKEN_REF");
  });
});

describe("--fail-on", () => {
  it("prints every finding but exits 0 when no finding has a listed type", async () => {
    const result = await run(["check", "--fail-on", "CONTRADICTION", "docs/broken.md"]);
    expect(result.code).toBe(EXIT_CLEAN);
    expect(result.stdout).toContain("docs/broken.md:3:1  BROKEN_REF  §");
  });

  it("exits 1 when a finding has a listed type", async () => {
    expect((await run(["check", "--fail-on", "BROKEN_REF", "docs/broken.md"])).code).toBe(EXIT_FINDINGS);
    expect((await run(["check", "--fail-on", "CONTRADICTION,BROKEN_REF", "docs/spec.md"])).code).toBe(EXIT_FINDINGS);
  });

  it("treats any as every flag type", async () => {
    expect((await run(["check", "--fail-on", "any", "docs/broken.md"])).code).toBe(EXIT_FINDINGS);
    expect((await run(["check", "--fail-on", "BROKEN_REF,any", "docs/broken.md"])).code).toBe(EXIT_FINDINGS);
  });

  it("exits 0 on a clean file regardless of the list", async () => {
    expect((await run(["check", "--fail-on", "BROKEN_REF", "docs/clean.md"])).code).toBe(EXIT_CLEAN);
  });

  it("accepts every documented flag type name", async () => {
    const all = FLAG_TYPES.join(",");
    expect((await run(["check", "--fail-on", all, "docs/spec.md"])).code).toBe(EXIT_FINDINGS);
  });
});

describe("--quiet", () => {
  it("prints nothing for a clean run", async () => {
    const result = await run(["check", "--quiet", "docs/clean.md"]);
    expect(result.code).toBe(EXIT_CLEAN);
    expect(result.stdout).toBe("");
  });

  it("still prints the full report when there are findings", async () => {
    const result = await run(["check", "-q", "docs/broken.md"]);
    expect(result.stdout).toContain("1 finding in 1 file");
  });
});

describe("--output", () => {
  it("writes the report to the named file and keeps the exit code", async () => {
    const result = await run(["check", "--output", "out/report.txt", "docs/spec.md"]);
    expect(result.code).toBe(EXIT_FINDINGS);
    expect(result.stdout).toBe("");
    const written = await readFile(join(root, "out/report.txt"), "utf8");
    expect(written.trimEnd().split("\n").at(-1)).toBe("5 findings in 1 file");
    expect(written).toContain("docs/spec.md  score 58/100\n");
  });

  it("writes an empty text report for a clean quiet run", async () => {
    const result = await run(["check", "--quiet", "--output", "out/quiet.txt", "docs/clean.md"]);
    expect(result.code).toBe(EXIT_CLEAN);
    expect(await readFile(join(root, "out/quiet.txt"), "utf8")).toBe("");
  });
});

describe("SARIF output", () => {
  it("writes a SARIF 2.1.0 log whose results all name a rule that is listed", async () => {
    const result = await run(["check", "--format", "sarif", "docs"]);
    expect(result.code).toBe(EXIT_FINDINGS);
    const log = JSON.parse(result.stdout) as {
      $schema: string;
      version: string;
      runs: {
        tool: { driver: { name: string; informationUri: string; rules: { id: string }[] } };
        results: {
          ruleId: string;
          level: string;
          message: { text: string };
          locations: { physicalLocation: { artifactLocation: { uri: string }; region: Record<string, number> } }[];
          partialFingerprints: Record<string, string>;
        }[];
      }[];
    };
    expect(log.$schema).toBe("https://json.schemastore.org/sarif-2.1.0.json");
    expect(log.version).toBe("2.1.0");
    expect(log.runs).toHaveLength(1);
    const run0 = log.runs[0];
    expect(run0?.tool.driver.name).toBe("Augeron");
    expect(run0?.tool.driver.informationUri).toBe("https://github.com/R-Hruthvik/kiroween");

    const ruleIds = new Set((run0?.tool.driver.rules ?? []).map((rule) => rule.id));
    expect(ruleIds).toEqual(new Set(FLAG_TYPES));

    const results = run0?.results ?? [];
    expect(results.length).toBeGreaterThan(0);
    for (const item of results) {
      expect(ruleIds.has(item.ruleId)).toBe(true);
      expect(["error", "warning"]).toContain(item.level);
      expect(item.message.text.length).toBeGreaterThan(0);
      expect(item.partialFingerprints["augeron/v1"]).toMatch(/^[A-Z_]+:§/);
      const location = item.locations[0]?.physicalLocation;
      expect(location?.artifactLocation.uri).toMatch(/^docs\/[a-z\/]+\.(md|markdown)$/);
      expect(location?.region.startLine).toBeGreaterThanOrEqual(1);
    }
    const broken = results.find((item) => item.ruleId === "BROKEN_REF" && item.locations[0]?.physicalLocation.artifactLocation.uri === "docs/spec.md");
    expect(broken?.level).toBe("error");
    expect(broken?.locations[0]?.physicalLocation.region).toEqual({
      startLine: 11,
      startColumn: 1,
      endLine: 11,
      endColumn: "Deletion jobs are described in §9.9z.".length + 1,
    });
  });

  it("gives an empty results array for a clean run", async () => {
    const result = await run(["check", "--format", "sarif", "docs/clean.md"]);
    expect(result.code).toBe(EXIT_CLEAN);
    const log = JSON.parse(result.stdout) as { runs: { results: unknown[] }[] };
    expect(log.runs[0]?.results).toEqual([]);
  });
});
