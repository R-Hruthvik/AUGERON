#!/usr/bin/env node
// Copies power-augeron/skills/* into crew-augeron/skills/. Crew requires app skill paths to stay inside the app
// root, so the Crew App keeps its own copy.
//
// Usage:
//   node scripts/crew/sync-skills.mjs          copy the skills, replacing the app copy
//   node scripts/crew/sync-skills.mjs --check  change nothing; exit 1 when the two trees differ
//
// A sync copies into a temp folder first and swaps it in, so a failed copy leaves the app copy as it was.
// Filesystem errors exit 2.

import { cpSync, existsSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const source = join(root, "power-augeron", "skills");
const target = join(root, "crew-augeron", "skills");
const check = process.argv.includes("--check");

if (!existsSync(source)) {
  console.error(`sync-skills: missing ${relative(root, source)}`);
  process.exit(2);
}

// Maps each file's path relative to dir (with "/" separators) to its absolute path.
function listFiles(dir) {
  const files = new Map();
  if (!existsSync(dir)) return files;
  for (const rel of readdirSync(dir, { recursive: true })) {
    const full = join(dir, rel);
    if (statSync(full).isFile()) files.set(rel.split(sep).join("/"), full);
  }
  return files;
}

// Copies source to a temp folder next to target, then swaps it in. The old copy is removed only after the swap.
function sync() {
  const parent = dirname(target);
  const temp = join(parent, `.skills-tmp-${process.pid}`);
  const old = join(parent, `.skills-old-${process.pid}`);

  rmSync(temp, { recursive: true, force: true });
  try {
    cpSync(source, temp, { recursive: true });
  } catch (error) {
    rmSync(temp, { recursive: true, force: true });
    throw error;
  }

  let moved = false;
  try {
    if (existsSync(target)) {
      renameSync(target, old);
      moved = true;
    }
    renameSync(temp, target);
  } catch (error) {
    if (moved) renameSync(old, target);
    rmSync(temp, { recursive: true, force: true });
    throw error;
  }
  if (moved) rmSync(old, { recursive: true, force: true });
}

const errorMessage = (error) => (error instanceof Error ? error.message : String(error));

if (check) {
  let differs = [];
  try {
    const want = listFiles(source);
    const have = listFiles(target);
    for (const [rel, file] of want) {
      const copy = have.get(rel);
      if (copy === undefined || !readFileSync(file).equals(readFileSync(copy))) differs.push(rel);
    }
    for (const rel of have.keys()) {
      if (!want.has(rel)) differs.push(rel);
    }
  } catch (error) {
    console.error(`sync-skills: cannot read ${error?.path ?? target}: ${errorMessage(error)}`);
    process.exit(2);
  }
  if (differs.length > 0) {
    console.error(`sync-skills: crew-augeron/skills is out of date. Run: node scripts/crew/sync-skills.mjs`);
    for (const rel of differs.sort()) console.error(`  ${rel}`);
    process.exit(1);
  }
  console.log("sync-skills: crew-augeron/skills matches power-augeron/skills");
} else {
  try {
    sync();
    console.log(`sync-skills: copied ${[...listFiles(target).keys()].length} files to crew-augeron/skills`);
  } catch (error) {
    console.error(`sync-skills: ${errorMessage(error)}`);
    process.exit(2);
  }
}
