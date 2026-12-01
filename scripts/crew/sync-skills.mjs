#!/usr/bin/env node
// Copies power-augeron/skills/* into crew-augeron/skills/. Crew requires app skill paths to stay inside the app
// root, so the Crew App keeps its own copy.
//
// Usage:
//   node scripts/crew/sync-skills.mjs          copy the skills, replacing the app copy
//   node scripts/crew/sync-skills.mjs --check  change nothing; exit 1 when the two trees differ

import { cpSync, existsSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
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

if (check) {
  const want = listFiles(source);
  const have = listFiles(target);
  const differs = [];
  for (const [rel, file] of want) {
    const copy = have.get(rel);
    if (copy === undefined || !readFileSync(file).equals(readFileSync(copy))) differs.push(rel);
  }
  for (const rel of have.keys()) {
    if (!want.has(rel)) differs.push(rel);
  }
  if (differs.length > 0) {
    console.error(`sync-skills: crew-augeron/skills is out of date. Run: node scripts/crew/sync-skills.mjs`);
    for (const rel of differs.sort()) console.error(`  ${rel}`);
    process.exit(1);
  }
  console.log("sync-skills: crew-augeron/skills matches power-augeron/skills");
} else {
  rmSync(target, { recursive: true, force: true });
  cpSync(source, target, { recursive: true });
  console.log(`sync-skills: copied ${[...listFiles(target).keys()].length} files to crew-augeron/skills`);
}
