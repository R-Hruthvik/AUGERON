import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EXIT_CLEAN, EXIT_ERROR, EXIT_FINDINGS, runCheck } from "../src/check.js";
import { formatSarif, formatText, severityOf, type FileReport } from "../src/format.js";

// One broken § reference (BROKEN_REF), one vague term (AMBIGUOUS_TERM), and one placeholder (REQUIREMENT_SMELL).
const MIXED = "# Cache\n\n## Eviction\n\nThe cache SHALL respond fast and TBD.\n\nSee §9.9z for the timing.\n";
const BROKEN = "# Links\n\nSee §9.9z for the timing.\n";

/** Each directory under the fixture root gets a docs folder. Some also get a config file. */
const DIRS = ["plain", "auto", "sev", "bom", "bad", "invalid"];

let root: string;

async function write(relative: string, text: string): Promise<void> {
  const full = join(root, relative);
  await mkdir(join(full, ".."), { recursive: true });
  await writeFile(full, text, "utf8");
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "augeron-config-"));
  for (const dir of DIRS) {
    await write(`${dir}/docs/broken.md`, BROKEN);
    await write(`${dir}/docs/mixed.md`, MIXED);
  }
  // auto: .augeron.json in the working directory disables BROKEN_REF. none.json is an empty config.
  await write("auto/.augeron.json", JSON.stringify({ disable: ["BROKEN_REF"] }));
  await write("auto/none.json", "{}\n");
  // sev: a severity map and no disable list, so every finding still shows.
  await write(
    "sev/.augeron.json",
    JSON.stringify({ severity: { BROKEN_REF: "info", UNVERIFIED_CLAIM: "warning", AMBIGUOUS_TERM: "error" } }),
  );
  // bom: the same disable as auto, with a leading byte-order mark, as some editors write it.
  await write("bom/.augeron.json", `\uFEFF${JSON.stringify({ disable: ["BROKEN_REF"] })}`);
  await write("plain/bad/broken.json", "{ not json");
  await write("plain/invalid/config.json", JSON.stringify({ disable: ["NOPE"], severity: { BROKEN_REF: "note" }, extra: 1 }));
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

/** Runs the check with `dir` (under the fixture root) as the working directory, and captures stdout and stderr. */
async function run(dir: string, args: readonly string[]): Promise<RunResult> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runCheck(args, join(root, dir), {
    stdout: (text) => out.push(text),
    stderr: (text) => err.push(text),
  });
  return { code, stdout: out.join(""), stderr: err.join("") };
}

interface SarifResult {
  ruleId: string;
  level: string;
}

function sarifResults(stdout: string): SarifResult[] {
  const log = JSON.parse(stdout) as { runs: { results: SarifResult[] }[] };
  return log.runs[0]?.results ?? [];
}

describe("--config", () => {
  it("reads the named file, relative to the working directory", async () => {
    const result = await run("plain", ["check", "--config", "../auto/.augeron.json", "docs/broken.md"]);
    expect(result.code).toBe(EXIT_CLEAN);
    expect(result.stdout).toBe("0 findings in 0 files\n");
  });

  it("uses the named file instead of .augeron.json in the working directory", async () => {
    const result = await run("auto", ["check", "--config", "none.json", "docs/broken.md"]);
    expect(result.code).toBe(EXIT_FINDINGS);
    expect(result.stdout).toContain("docs/broken.md:3:1  BROKEN_REF");
  });

  it("exits 2 and names the file when a named config does not exist", async () => {
    const result = await run("plain", ["check", "--config", "nope.json", "docs/broken.md"]);
    expect(result.code).toBe(EXIT_ERROR);
    expect(result.stderr).toBe("augeron: nope.json: cannot read: ENOENT\n");
    expect(result.stdout).toBe("");
  });

  it("exits 2 when the named config is a directory", async () => {
    const result = await run("plain", ["check", "--config", "docs", "docs/broken.md"]);
    expect(result.code).toBe(EXIT_ERROR);
    expect(result.stderr).toContain("docs: cannot read: EISDIR");
  });

  it("exits 2 for an empty --config value, as a usage error", async () => {
    const result = await run("plain", ["check", "--config", "", "docs/broken.md"]);
    expect(result.code).toBe(EXIT_ERROR);
    expect(result.stderr).toContain("--config needs a file name.");
  });

  it("exits 2 and prints the parser message when the file is not JSON", async () => {
    const result = await run("plain", ["check", "--config", "bad/broken.json", "docs/broken.md"]);
    expect(result.code).toBe(EXIT_ERROR);
    expect(result.stderr).toMatch(/^augeron: bad\/broken\.json: not valid JSON: /);
    expect(result.stdout).toBe("");
  });

  it("exits 2 and prints one line per validation error, unknown keys first", async () => {
    const result = await run("plain", ["check", "--config", "invalid/config.json", "docs/broken.md"]);
    expect(result.code).toBe(EXIT_ERROR);
    const lines = result.stderr.trimEnd().split("\n");
    expect(lines).toHaveLength(3);
    expect(lines[0]).toMatch(/^augeron: invalid\/config\.json: unknown key "extra"\./);
    expect(lines[1]).toMatch(/^augeron: invalid\/config\.json: disable\[0\] "NOPE" is not a flag type\./);
    expect(lines[2]).toMatch(/^augeron: invalid\/config\.json: severity\.BROKEN_REF must be/);
    expect(result.stdout).toBe("");
  });

  it("does not read the input files when the config is invalid", async () => {
    const result = await run("plain", ["check", "--config", "invalid/config.json", "docs/missing.md"]);
    expect(result.code).toBe(EXIT_ERROR);
    expect(result.stderr).not.toContain("docs/missing.md");
  });
});

describe(".augeron.json in the working directory", () => {
  it("is used when --config is not given", async () => {
    expect((await run("auto", ["check", "docs/broken.md"])).code).toBe(EXIT_CLEAN);
  });

  it("is not needed: a directory without one runs with no config", async () => {
    expect((await run("plain", ["check", "docs/broken.md"])).code).toBe(EXIT_FINDINGS);
  });

  it("ignores a leading byte-order mark", async () => {
    expect((await run("bom", ["check", "docs/broken.md"])).code).toBe(EXIT_CLEAN);
  });

  it("exits 2 when it is present but invalid", async () => {
    await write("bad/.augeron.json", '{"disable": "BROKEN_REF"}');
    const result = await run("bad", ["check", "docs/broken.md"]);
    expect(result.code).toBe(EXIT_ERROR);
    expect(result.stderr).toBe('augeron: .augeron.json: "disable" must be an array of flag type names.\n');
  });
});

describe("disabled findings", () => {
  it("are absent from the report and never count toward --fail-on", async () => {
    const result = await run("auto", ["check", "--fail-on", "BROKEN_REF", "docs/mixed.md"]);
    expect(result.code).toBe(EXIT_CLEAN);
    expect(result.stdout).not.toContain("BROKEN_REF");
    expect(result.stdout).toContain("AMBIGUOUS_TERM");
  });

  it("are left out of the file score", async () => {
    const plain = JSON.parse((await run("plain", ["check", "--format", "json", "docs/broken.md"])).stdout) as {
      files: { score: number }[];
    };
    const auto = JSON.parse((await run("auto", ["check", "--format", "json", "docs/broken.md"])).stdout) as {
      files: { score: number }[];
    };
    expect(plain.files[0]?.score).toBe(75);
    expect(auto.files[0]?.score).toBe(100);
  });
});

describe("severity", () => {
  it("maps info to a SARIF note, and error and warning to their own levels", async () => {
    const results = sarifResults((await run("sev", ["check", "--format", "sarif", "docs/mixed.md"])).stdout);
    const levels = new Map(results.map((result) => [result.ruleId, result.level]));
    expect(levels.get("BROKEN_REF")).toBe("note");
    expect(levels.get("AMBIGUOUS_TERM")).toBe("error");
    expect(levels.get("REQUIREMENT_SMELL")).toBe("warning");
  });

  it("keeps the default SARIF levels when the config has no severity map", async () => {
    const levels = new Map(
      sarifResults((await run("plain", ["check", "--format", "sarif", "docs/mixed.md"])).stdout).map((result) => [
        result.ruleId,
        result.level,
      ]),
    );
    expect(levels.get("BROKEN_REF")).toBe("error");
    expect(levels.get("AMBIGUOUS_TERM")).toBe("warning");
  });

  it("adds the severity to each text line when the config has a severity map", async () => {
    const lines = (await run("sev", ["check", "docs/mixed.md"])).stdout.split("\n");
    expect(lines.find((line) => line.includes("BROKEN_REF"))).toMatch(/^docs\/mixed\.md:\d+:1  info  BROKEN_REF  /);
    expect(lines.find((line) => line.includes("AMBIGUOUS_TERM"))).toMatch(/^docs\/mixed\.md:\d+:1  error  AMBIGUOUS_TERM  /);
    expect(lines.find((line) => line.includes("REQUIREMENT_SMELL"))).toMatch(/^docs\/mixed\.md:\d+:1  warning  REQUIREMENT_SMELL  /);
  });

  it("leaves the text lines unchanged when the config has no severity map", async () => {
    const lines = (await run("plain", ["check", "docs/mixed.md"])).stdout.split("\n");
    expect(lines.find((line) => line.includes("BROKEN_REF"))).toMatch(/^docs\/mixed\.md:\d+:1  BROKEN_REF  /);
  });

  it("leaves the JSON report unchanged", async () => {
    const plain = await run("plain", ["check", "--format", "json", "docs/mixed.md"]);
    const sev = await run("sev", ["check", "--format", "json", "docs/mixed.md"]);
    expect(sev.stdout).toBe(plain.stdout);
  });

  it("uses the default level for a flag type the severity map does not name", () => {
    expect(severityOf("CONTRADICTION", undefined)).toBe("error");
    expect(severityOf("CONTRADICTION", { BROKEN_REF: "info" })).toBe("error");
    expect(severityOf("BROKEN_REF", { BROKEN_REF: "info" })).toBe("info");
    expect(severityOf("UNVERIFIED_CLAIM", undefined)).toBe("warning");
  });
});

describe("format functions with a severity map", () => {
  const FILES: FileReport[] = [
    {
      path: "a.md",
      score: 75,
      findings: [
        {
          type: "BROKEN_REF",
          coordinate: "§1a",
          message: "References §9.9z.",
          startLine: 3,
          startColumn: 1,
          endLine: 3,
          endColumn: 20,
        },
      ],
    },
  ];

  it("maps info to note in SARIF", () => {
    const log = JSON.parse(formatSarif(FILES, { BROKEN_REF: "info" })) as { runs: { results: SarifResult[] }[] };
    expect(log.runs[0]?.results[0]?.level).toBe("note");
  });

  it("prints no severity column for an empty severity map", () => {
    expect(formatText(FILES, {})).toBe(formatText(FILES));
    expect(formatText(FILES, {})).toBe("a.md:3:1  BROKEN_REF  §1a  References §9.9z.\na.md  score 75/100\n1 finding in 1 file\n");
  });

  it("prints the severity column when the map has an entry", () => {
    expect(formatText(FILES, { BROKEN_REF: "info" })).toContain("a.md:3:1  info  BROKEN_REF  §1a  References §9.9z.");
  });
});
