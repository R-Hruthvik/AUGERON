#!/usr/bin/env node
/**
 * Entry point for the `augeron` command. All logic lives in ./check.ts and ./format.ts. This file only connects
 * the process arguments, working directory, and streams to runCheck, then sets the exit code.
 */
import process from "node:process";
import { runCheck } from "./check.js";

async function main(): Promise<void> {
  try {
    process.exitCode = await runCheck(process.argv.slice(2), process.cwd(), {
      stdout: (text) => process.stdout.write(text),
      stderr: (text) => process.stderr.write(text),
    });
  } catch (error) {
    process.stderr.write(`augeron: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 2;
  }
}

void main();
