import { describe, it, expect } from "vitest";
import { flattenNodes, parseDocument } from "../src/index.js";
import { brokenRefFlags } from "../src/ast/classifier.js";
import { visibleText, withoutCodeAndLinkText } from "../src/ast/markdown.js";

/** The monotonic clock. The ES2022 lib has no `performance` global, so it is read through globalThis with a narrow type. */
const clock = (globalThis as unknown as { performance: { now(): number } }).performance;

/** Median of 5 timed runs after one warm-up. Inputs are fixed, so the assertions do not depend on random values. */
function medianMs(run: () => unknown): number {
  run();
  const samples: number[] = [];
  for (let i = 0; i < 5; i += 1) {
    const start = clock.now();
    run();
    samples.push(clock.now() - start);
  }
  samples.sort((a, b) => a - b);
  return samples[2] ?? Number.POSITIVE_INFINITY;
}

const BUDGET_MS = 100;

describe("line of 50,000 backticks parses in bounded time", () => {
  const run = "`".repeat(50000);
  it.each([
    ["x", `x${run} text`],
    ["a", `a${run} text`],
  ])("with the %s prefix, the line is one paragraph and parses within budget", (_prefix, line) => {
    const nodes = flattenNodes(parseDocument(line));
    expect(nodes.map((node) => node.rawText)).toEqual([line]);
    expect(medianMs(() => parseDocument(line))).toBeLessThan(BUDGET_MS);
  });
});

describe("link-shaped text of 50,000 or 20,000 repeats is read in bounded time", () => {
  it("50,000 \"[\" with no \"]\" is unchanged and reads within budget", () => {
    const line = "[".repeat(50000);
    expect(withoutCodeAndLinkText(line)).toBe(line);
    expect(medianMs(() => withoutCodeAndLinkText(line))).toBeLessThan(BUDGET_MS);
  });

  it("20,000 \"[a](\" with no \")\" is unchanged and reads within budget", () => {
    const line = "[a](".repeat(20000);
    expect(withoutCodeAndLinkText(line)).toBe(line);
    expect(medianMs(() => withoutCodeAndLinkText(line))).toBeLessThan(BUDGET_MS);
  });

  it("20,000 \"[a](\" closed by one \")\" is one link, and its target is the text between \"(\" and \")\"", () => {
    const line = `${"[a](".repeat(20000)})`;
    expect(withoutCodeAndLinkText(line)).toBe(` ${line.slice(4, -1)} `);
    expect(medianMs(() => withoutCodeAndLinkText(line))).toBeLessThan(BUDGET_MS);
  });
});

describe("code spans hide their text from the readers", () => {
  it("a \"<!--\" inside a code span does not open a comment, so the sentence after it stays visible", () => {
    expect(visibleText("Type `<!--` to start. The pipeline takes 300 ms.")).toContain("The pipeline takes 300 ms.");
  });

  it("a link-shaped reference inside a code span is not a reference, and a plain § reference outside it is", () => {
    expect(withoutCodeAndLinkText("`[a](§9.9z)` x")).not.toContain("§9.9z");
    const flags = brokenRefFlags("Syntax: `[see](§9.9z)` and §8.8z.", {});
    expect(flags.map((flag) => flag.relatedCoordinate)).toEqual(["§8.8z"]);
  });
});

describe("an unclosed comment is still a comment", () => {
  it("text after an unclosed \"<!--\" is removed from the visible text", () => {
    expect(visibleText("Shown.\n<!-- open MUST never end\nand the MUST line")).toBe("Shown.\n \n ");
  });
});
