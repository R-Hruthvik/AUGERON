import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { access, link, mkdir, mkdtemp, readFile, readlink, rm, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readRegularFile } from "../src/bounded-read.js";
import { checkFiles, checkMarkdown, EXIT_CLEAN, EXIT_ERROR, EXIT_FINDINGS, runCheck } from "../src/check.js";
import { MAX_CONFIG_BYTES } from "../src/config.js";
import { formatSarif, type Finding } from "../src/format.js";
import { handleStdoutError } from "../src/stdout.js";

const POSIX = process.platform !== "win32";
const LINUX = process.platform === "linux";
const DEV_ZERO_EXISTS = POSIX && existsSync("/dev/zero");

/** A run that finishes in this many milliseconds is "quick". Generous enough that a slow CI machine does not flake. */
const QUICK_MS = 2000;

let root: string;

async function write(relative: string, content: string | Buffer): Promise<void> {
  const full = join(root, relative);
  await mkdir(join(full, ".."), { recursive: true });
  await writeFile(full, content);
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "augeron-hardening-"));
  await write("ok/a.md", "# A\n\nPlain text only.\n");
  await write("guard/spec.md", "# Guard\n\nSee §9.9z for the timing.\n");
  await write("guard/cfg.json", "{}\n");
  await write("bad-dir/inside.md", Buffer.from([0xff, 0xfe, 0x41]));
  await write("bin/bad.md", Buffer.from([0xff, 0xfe, 0x41]));
  await write("big/config.json", " ".repeat(MAX_CONFIG_BYTES + 1));
  await write("exact/config.json", `{}${" ".repeat(MAX_CONFIG_BYTES - 2)}`);
  await write("audit/good1.md", "# One\n\nPlain.\n");
  await write("audit/bad.md", "# Bad\n\nBOOM\n");
  await write("audit/good2.md", "# Two\n\nPlain.\n");
  await write("sarif-root/x.md", "# X\n\nSee §9.9z.\n");
  await mkdir(join(root, "sarif-root/sub"), { recursive: true });
  await mkdir(join(root, "out-fail"));
  await mkdir(join(root, "link"));
  await mkdir(join(root, "hard"));
  await mkdir(join(root, "fifo"));
  if (POSIX) execFileSync("mkfifo", [join(root, "fifo/pipe")]);
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

/** Runs the check with `cwd` as the working directory, and captures what it writes to stdout and stderr. */
async function run(args: readonly string[], cwd: string = root): Promise<RunResult> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runCheck(args, cwd, {
    stdout: (text) => out.push(text),
    stderr: (text) => err.push(text),
  });
  return { code, stdout: out.join(""), stderr: err.join("") };
}

async function exists(relative: string): Promise<boolean> {
  try {
    await access(join(root, relative));
    return true;
  } catch {
    return false;
  }
}

describe("readRegularFile", () => {
  it.skipIf(!POSIX)("returns not-regular for a FIFO without blocking", async () => {
    const started = performance.now();
    const result = await readRegularFile(join(root, "fifo/pipe"), 1024);
    expect(result).toEqual({ kind: "not-regular" });
    expect(performance.now() - started).toBeLessThan(QUICK_MS);
  });

  it.skipIf(!DEV_ZERO_EXISTS)("returns not-regular for /dev/zero in a few milliseconds", async () => {
    const started = performance.now();
    const result = await readRegularFile("/dev/zero", 1024);
    expect(result).toEqual({ kind: "not-regular" });
    expect(performance.now() - started).toBeLessThan(QUICK_MS);
  });

  it.skipIf(!DEV_ZERO_EXISTS)("returns not-regular for a symlink to /dev/zero", async () => {
    const started = performance.now();
    const alias = join(root, "link/zero");
    await symlink("/dev/zero", alias);
    expect(await readRegularFile(alias, 1024)).toEqual({ kind: "not-regular" });
    expect(performance.now() - started).toBeLessThan(QUICK_MS);
  });

  it.skipIf(!POSIX)("returns not-regular for a UNIX socket", async () => {
    const socketPath = join(root, "sock");
    const server = createServer();
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(socketPath, () => resolve());
    });
    try {
      expect(await readRegularFile(socketPath, 1024)).toEqual({ kind: "not-regular" });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("throws with code EISDIR for a directory", async () => {
    await expect(readRegularFile(join(root, "ok"), 1024)).rejects.toMatchObject({ code: "EISDIR" });
  });

  it("throws with code ENOENT for a missing path, so the caller can describe it", async () => {
    await expect(readRegularFile(join(root, "no-such-file"), 1024)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("reports too-large with the size for a regular file of limit + 1 bytes", async () => {
    await write("limit/eleven.bin", "01234567890");
    expect(await readRegularFile(join(root, "limit/eleven.bin"), 10)).toEqual({ kind: "too-large", size: 11 });
  });

  it("returns the bytes of a regular file of exactly limit bytes", async () => {
    await write("limit/ten.bin", "0123456789");
    const result = await readRegularFile(join(root, "limit/ten.bin"), 10);
    expect(result.kind).toBe("ok");
    expect(result.kind === "ok" ? result.bytes.toString("utf8") : "").toBe("0123456789");
  });

  it("reads a file larger than one 64 KiB chunk, up to the limit, with every byte", async () => {
    const content = Buffer.alloc(150 * 1024, "x");
    content.write("END", content.length - 3);
    await write("limit/multi.bin", content);
    const result = await readRegularFile(join(root, "limit/multi.bin"), 200 * 1024);
    expect(result.kind === "ok" && result.bytes.equals(content)).toBe(true);
  });

  it.skipIf(!LINUX)("reports too-large with no size when a file grows past the limit while it is read", async () => {
    // /proc files report size 0 in stat but produce more bytes than the limit when read.
    const result = await readRegularFile("/proc/self/status", 100);
    expect(result.kind).toBe("too-large");
    expect(result).not.toHaveProperty("size");
  });
});

describe("runCheck on special files", () => {
  it.skipIf(!DEV_ZERO_EXISTS)("exits 2 quickly for /dev/zero, with a stderr message and no stdout", async () => {
    const started = performance.now();
    const result = await run(["check", "/dev/zero"]);
    expect(performance.now() - started).toBeLessThan(QUICK_MS);
    expect(result.code).toBe(EXIT_ERROR);
    expect(result.stderr).toContain("not a regular file");
    expect(result.stdout).toBe("");
  });

  it.skipIf(!POSIX)("exits 2 quickly for a FIFO input, with no stdout", async () => {
    const started = performance.now();
    const result = await run(["check", "fifo/pipe"]);
    expect(performance.now() - started).toBeLessThan(QUICK_MS);
    expect(result.code).toBe(EXIT_ERROR);
    expect(result.stderr).toContain("fifo/pipe: not a regular file");
    expect(result.stdout).toBe("");
  });

  it.skipIf(!DEV_ZERO_EXISTS)("exits 2 quickly for --config /dev/zero", async () => {
    const started = performance.now();
    const result = await run(["check", "--config", "/dev/zero", "ok/a.md"]);
    expect(performance.now() - started).toBeLessThan(QUICK_MS);
    expect(result.code).toBe(EXIT_ERROR);
    expect(result.stderr).toContain("cannot read: not a regular file");
    expect(result.stdout).toBe("");
  });

  it("exits 2 with the too-large message for a config of 64 KiB + 1 bytes", async () => {
    const result = await run(["check", "--config", "big/config.json", "ok/a.md"]);
    expect(result.code).toBe(EXIT_ERROR);
    expect(result.stderr).toBe(
      `augeron: big/config.json: file is ${MAX_CONFIG_BYTES + 1} bytes, over the ${MAX_CONFIG_BYTES}-byte limit\n`,
    );
    expect(result.stdout).toBe("");
  });

  it("accepts a config of exactly 64 KiB", async () => {
    expect((await run(["check", "--config", "exact/config.json", "ok/a.md"])).code).toBe(EXIT_CLEAN);
  });
});

describe("checkFiles with an audit that throws", () => {
  it("keeps the reports of the other files and adds an error for the failing file", async () => {
    const audit = (markdown: string) => {
      if (markdown.includes("BOOM")) throw new Error("audit exploded");
      return checkMarkdown(markdown);
    };
    const result = await checkFiles(["audit"], root, undefined, audit);
    expect(result.files.map((file) => file.path)).toEqual(["audit/good1.md", "audit/good2.md"]);
    expect(result.errors).toEqual([{ path: "audit/bad.md", message: "audit failed: audit exploded" }]);
  });
});

describe("runCheck when every input is unreadable", () => {
  it.each(["text", "json", "sarif"])("prints nothing to stdout in %s format and exits 2", async (format) => {
    const result = await run(["check", "--format", format, "missing.md", "bin/bad.md"]);
    expect(result.code).toBe(EXIT_ERROR);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("augeron: missing.md: cannot read: ENOENT\n");
    expect(result.stderr).toContain("augeron: bin/bad.md: cannot read: file is not valid UTF-8\n");
  });
});

describe("--output never overwrites an input", () => {
  it("refuses an output path equal to an input file, and leaves the input byte-identical", async () => {
    const before = await readFile(join(root, "guard/spec.md"));
    const result = await run(["check", "guard/spec.md", "--output", "guard/spec.md"]);
    expect(result.code).toBe(EXIT_ERROR);
    expect(result.stderr).toBe(
      "augeron: --output guard/spec.md would overwrite an input file. Choose another output path.\n",
    );
    expect(result.stdout).toBe("");
    expect(await readFile(join(root, "guard/spec.md"))).toEqual(before);
  });

  it("refuses an output that is a symlink to an input, and leaves the input byte-identical", async () => {
    const input = join(root, "guard/spec.md");
    const before = await readFile(input);
    await symlink(input, join(root, "link/out.md"));
    const result = await run(["check", "guard/spec.md", "--output", "link/out.md"]);
    expect(result.code).toBe(EXIT_ERROR);
    expect(result.stderr).toContain("--output link/out.md would overwrite an input file.");
    expect(result.stdout).toBe("");
    expect(await readFile(input)).toEqual(before);
    expect(await readlink(join(root, "link/out.md"))).toBe(input);
  });

  it.skipIf(!POSIX)("refuses an output that is a hard link to an input", async () => {
    const input = join(root, "guard/spec.md");
    const before = await readFile(input);
    await link(input, join(root, "hard/out.md"));
    const result = await run(["check", "guard/spec.md", "--output", "hard/out.md"]);
    expect(result.code).toBe(EXIT_ERROR);
    expect(result.stderr).toContain("--output hard/out.md would overwrite an input file.");
    expect(await readFile(input)).toEqual(before);
  });

  it("refuses an output equal to a file found in a directory input, even one that cannot be read", async () => {
    const before = await readFile(join(root, "bad-dir/inside.md"));
    const result = await run(["check", "bad-dir", "--output", "bad-dir/inside.md"]);
    expect(result.code).toBe(EXIT_ERROR);
    expect(result.stderr).toBe(
      "augeron: --output bad-dir/inside.md would overwrite an input file. Choose another output path.\n",
    );
    expect(result.stdout).toBe("");
    expect(await readFile(join(root, "bad-dir/inside.md"))).toEqual(before);
  });

  it("refuses an output equal to the --config file", async () => {
    const result = await run(["check", "--config", "guard/cfg.json", "guard/spec.md", "--output", "guard/cfg.json"]);
    expect(result.code).toBe(EXIT_ERROR);
    expect(result.stderr).toContain("--output guard/cfg.json would overwrite an input file.");
    expect(await readFile(join(root, "guard/cfg.json"), "utf8")).toBe("{}\n");
  });

  it("allows an output that is not an input, such as a text file in an input directory", async () => {
    const result = await run(["check", "guard/spec.md", "--output", "guard/report.txt"]);
    expect(result.code).toBe(EXIT_FINDINGS);
    expect(result.stdout).toBe("");
    expect(await readFile(join(root, "guard/report.txt"), "utf8")).toContain("1 finding in 1 file");
  });
});

describe("--output is not written when the run exits 2", () => {
  it("creates no output file when the only input is missing", async () => {
    const result = await run(["check", "missing.md", "--output", "out-fail/never.txt"]);
    expect(result.code).toBe(EXIT_ERROR);
    expect(result.stdout).toBe("");
    expect(result.stderr).toBe(
      "augeron: missing.md: cannot read: ENOENT\n" +
        "augeron: --output out-fail/never.txt not written because the run failed.\n",
    );
    expect(await exists("out-fail/never.txt")).toBe(false);
  });

  it("keeps the existing file untouched and writes nothing when a partial run fails", async () => {
    await write("out-fail/prior.txt", "previous report\n");
    const result = await run(["check", "guard/spec.md", "missing.md", "--output", "out-fail/prior.txt"]);
    expect(result.code).toBe(EXIT_ERROR);
    expect(result.stderr).toContain("augeron: --output out-fail/prior.txt not written because the run failed.\n");
    expect(await readFile(join(root, "out-fail/prior.txt"), "utf8")).toBe("previous report\n");
  });

  it("writes nothing when the config is invalid", async () => {
    const result = await run(["check", "--config", "big/config.json", "ok/a.md", "--output", "out-fail/config.txt"]);
    expect(result.code).toBe(EXIT_ERROR);
    expect(result.stderr).toContain("augeron: --output out-fail/config.txt not written because the run failed.\n");
    expect(await exists("out-fail/config.txt")).toBe(false);
  });
});

describe("--fail-on validates every entry", () => {
  it("exits 2 for any,bogus and names the bad entry", async () => {
    const result = await run(["check", "--fail-on", "any,bogus", "ok/a.md"]);
    expect(result.code).toBe(EXIT_ERROR);
    expect(result.stderr).toContain('"bogus"');
    expect(result.stdout).toBe("");
  });

  it("exits 2 for bogus,any as well", async () => {
    expect((await run(["check", "--fail-on", "bogus,any", "ok/a.md"])).code).toBe(EXIT_ERROR);
  });

  it("exits 2 for an empty entry next to any", async () => {
    const result = await run(["check", "--fail-on", "any,", "ok/a.md"]);
    expect(result.code).toBe(EXIT_ERROR);
    expect(result.stderr).toContain("--fail-on has an empty entry");
  });
});

describe("SARIF URI for a file outside the working directory", () => {
  it("uses a file: URI with no .. when the input is ../x.md from a subdirectory", async () => {
    const io: string[] = [];
    const errs: string[] = [];
    const code = await runCheck(["check", "../x.md", "--format", "sarif"], join(root, "sarif-root/sub"), {
      stdout: (text) => io.push(text),
      stderr: (text) => errs.push(text),
    });
    expect(code).toBe(EXIT_FINDINGS);
    const log = JSON.parse(io.join("")) as {
      runs: { results: { locations: { physicalLocation: { artifactLocation: { uri: string } } }[] }[] }[];
    };
    const uri = log.runs[0]?.results[0]?.locations[0]?.physicalLocation.artifactLocation.uri ?? "";
    expect(uri.startsWith("file://")).toBe(true);
    expect(uri).not.toContain("..");
    expect(uri).toBe(pathToFileURL(join(root, "sarif-root/x.md")).href);
  });

  it("formats a ../ path as a file: URI built from its absolute path", () => {
    const finding: Finding = {
      type: "BROKEN_REF",
      coordinate: "§1",
      message: "References §9.9z.",
      startLine: 1,
      startColumn: 1,
      endLine: 1,
      endColumn: 2,
    };
    const log = JSON.parse(
      formatSarif([{ path: "../y.md", absolutePath: "/tmp/augeron/y.md", score: 75, findings: [finding] }]),
    ) as { runs: { results: { locations: { physicalLocation: { artifactLocation: { uri: string } } }[] }[] }[] };
    expect(log.runs[0]?.results[0]?.locations[0]?.physicalLocation.artifactLocation.uri).toBe("file:///tmp/augeron/y.md");
  });
});

describe("handleStdoutError", () => {
  function streamError(code: string, message: string): NodeJS.ErrnoException {
    const error: NodeJS.ErrnoException = new Error(message);
    error.code = code;
    return error;
  }

  it("is silent on EPIPE and does not exit", () => {
    const stderr: string[] = [];
    const exits: number[] = [];
    handleStdoutError(streamError("EPIPE", "write EPIPE"), (text) => stderr.push(text), (code) => exits.push(code));
    expect(stderr).toEqual([]);
    expect(exits).toEqual([]);
  });

  it("writes one stderr line and exits 2 once on EIO", () => {
    const stderr: string[] = [];
    const exits: number[] = [];
    handleStdoutError(streamError("EIO", "write EIO"), (text) => stderr.push(text), (code) => exits.push(code));
    expect(stderr).toEqual(["augeron: cannot write to stdout: write EIO\n"]);
    expect(exits).toEqual([2]);
  });
});
