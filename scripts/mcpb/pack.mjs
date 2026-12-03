#!/usr/bin/env node
/**
 * Packs the Augeron MCP server as an MCPB bundle, <outDir>/augeron-mcp-<version>.mcpb.
 *
 * Usage: node scripts/mcpb/pack.mjs [outDir]   (default outDir: packages/mcp-server/mcpb-build)
 *
 * Run `npm run build` first. The script stages the manifest, the compiled server, and the production
 * dependencies in <outDir>/stage, then calls the pinned @anthropic-ai/mcpb CLI through npx. It adds no
 * dependency to the repo. Node built-ins only.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const MCPB_CLI = "@anthropic-ai/mcpb@2.1.2";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const serverDir = join(repoRoot, "packages", "mcp-server");
const coreDir = join(repoRoot, "packages", "core");
const outDir = resolve(repoRoot, process.argv[2] ?? join("packages", "mcp-server", "mcpb-build"));
const stageDir = join(outDir, "stage");

// The script deletes outDir, so only a direct mcpb-<name> child of packages/mcp-server may be used.
const OUT_DIR_NAME = /^mcpb-[A-Za-z0-9._-]+$/;

function refuseOutDir(reason) {
  console.error(
    `pack.mjs: refusing to use ${outDir}: ${reason}. ` +
      "Pass a directory named mcpb-<name> directly inside packages/mcp-server, or omit the argument.",
  );
  process.exit(2);
}

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function fail(message) {
  console.error(`pack.mjs: ${message}`);
  process.exit(1);
}

// On Windows, npm and npx are .cmd shims. Node 18.20.2+ and 20.12.2+ refuse to spawn .cmd files without a shell.
const win = process.platform === "win32";
const npm = win ? "npm.cmd" : "npm";
const npx = win ? "npx.cmd" : "npx";

function run(command, args, options = {}) {
  if (win) {
    // With a shell, cmd.exe re-parses the joined command line, so these characters could change what runs.
    const unsafe = args.find((arg) => /["&|<>^%\r\n]/.test(arg));
    if (unsafe !== undefined) {
      fail(
        `refusing to run ${command} with argument ${JSON.stringify(unsafe)}: ` +
          'it contains a character cmd.exe interprets (" & | < > ^ % or a newline)',
      );
    }
  }
  const result = spawnSync(command, args, { stdio: "inherit", shell: win, ...options });
  if (result.error) fail(`${command} failed to start: ${result.error.message}`);
  if (result.status !== 0) fail(`${command} ${args.join(" ")} exited with ${result.status}`);
}

if (!existsSync(dirname(outDir)) || realpathSync(dirname(outDir)) !== realpathSync(serverDir)) {
  refuseOutDir("its parent is not packages/mcp-server");
}
if (!OUT_DIR_NAME.test(basename(outDir))) {
  refuseOutDir("its name does not match mcpb-<name>");
}
if (existsSync(outDir) && lstatSync(outDir).isSymbolicLink()) {
  refuseOutDir("it is a symbolic link");
}

const serverPkg = readJson(join(serverDir, "package.json"));
const version = serverPkg.version;
const manifest = readJson(join(serverDir, "mcpb", "manifest.json"));
const serverJson = readJson(join(repoRoot, "server.json"));

if (manifest.version !== version) fail(`manifest.json version ${manifest.version} != package version ${version}`);
if (serverJson.version !== version) fail(`server.json version ${serverJson.version} != package version ${version}`);

for (const path of [join(serverDir, "dist", "index.js"), join(coreDir, "dist", "index.js")]) {
  if (!existsSync(path)) fail(`${path} is missing. Run npm run build first.`);
}

// External runtime dependencies only. Workspace packages (@augeron/*) are copied from the repo instead.
const externalDeps = Object.fromEntries(
  Object.entries(serverPkg.dependencies ?? {}).filter(([name]) => !name.startsWith("@augeron/")),
);

rmSync(outDir, { recursive: true, force: true });
const stage = stageDir;
mkdirSync(stage, { recursive: true });

cpSync(join(serverDir, "mcpb", "manifest.json"), join(stage, "manifest.json"));
cpSync(join(serverDir, "dist"), join(stage, "server"), { recursive: true });

// Stage package.json has no workspace references, so npm installs only the external dependencies.
writeFileSync(
  join(stage, "package.json"),
  `${JSON.stringify(
    { name: "augeron-mcp-bundle", version, private: true, type: "module", dependencies: externalDeps },
    null,
    2,
  )}\n`,
);
run(npm, ["install", "--omit=dev", "--no-package-lock", "--no-audit", "--no-fund", "--ignore-scripts"], {
  cwd: stage,
});

// @augeron/core is a workspace package, so copy its built output and manifest in as a normal package.
const coreDest = join(stage, "node_modules", "@augeron", "core");
mkdirSync(coreDest, { recursive: true });
cpSync(join(coreDir, "package.json"), join(coreDest, "package.json"));
cpSync(join(coreDir, "dist"), join(coreDest, "dist"), { recursive: true });

const bundlePath = join(outDir, `augeron-mcp-${version}.mcpb`);
rmSync(bundlePath, { force: true });
run(npx, ["-y", MCPB_CLI, "pack", stage, bundlePath]);

if (!existsSync(bundlePath)) fail(`mcpb pack did not produce ${bundlePath}`);
const bytes = readFileSync(bundlePath);
const sha256 = createHash("sha256").update(bytes).digest("hex");
const sizeKiB = (statSync(bundlePath).size / 1024).toFixed(1);

console.log(`bundle: ${bundlePath}`);
console.log(`size: ${sizeKiB} KiB (${bytes.length} bytes)`);
console.log(`sha256: ${sha256}`);
