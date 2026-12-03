#!/usr/bin/env node
/**
 * Entry point for the `augeron` command. All logic lives in ./check.ts, ./diff.ts, and ./format.ts. This file only
 * picks the command from the process arguments, connects the working directory and streams, and sets the exit code.
 */
import process from "node:process";
import { runCheck } from "./check.js";
import { runDiff } from "./diff.js";
import { handleStdoutError } from "./stdout.js";

// A reader that closes the pipe early (for example `augeron check ... | head -c 0`) makes stdout emit EPIPE. That ends
// the run quietly with the exit code it computed. Any other stdout error is reported on stderr and exits with 2.
process.stdout.on("error", (error: NodeJS.ErrnoException) => {
  handleStdoutError(
    error,
    (text) => process.stderr.write(text),
    (code) => process.exit(code),
  );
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
