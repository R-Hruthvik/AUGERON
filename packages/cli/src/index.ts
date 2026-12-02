#!/usr/bin/env node
/**
 * Entry point for the `augeron` command. All logic lives in ./check.ts, ./diff.ts, and ./format.ts. This file only
 * picks the command from the process arguments, connects the working directory and streams, and sets the exit code.
 */
import process from "node:process";
import { runCheck } from "./check.js";
import { runDiff } from "./diff.js";

// The reader can close the pipe early, as `augeron check ... | head -c 0` does. Node then emits EPIPE on stdout.
// The report has nowhere to go, so the run ends quietly with the exit code it computed. Other errors still fail.
process.stdout.on("error", (error: NodeJS.ErrnoException) => {
  if (error.code !== "EPIPE") throw error;
});

async function main(): Promise<void> {
  try {
    const argv = process.argv.slice(2);
    const run = argv[0] === "diff" ? runDiff : runCheck;
    process.exitCode = await run(argv, process.cwd(), {
      stdout: (text) => process.stdout.write(text),
      stderr: (text) => process.stderr.write(text),
    });
  } catch (error) {
    process.stderr.write(`augeron: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 2;
  }
}

void main();
