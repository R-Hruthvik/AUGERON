import { describe, it, expect } from "vitest";
import { flattenNodes, parseDocument } from "../src/index.js";

/**
 * The monotonic clock. The ES2022 lib has no `performance` global, so it is read through globalThis with a narrow type.
 */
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

describe("augeron-disable comment with a long run of spaces", () => {
  it.each([4000, 10000])("parses %i spaces in bounded time, and the comment keeps no flags", (spaces) => {
    const line = `<!-- augeron-disable${" ".repeat(spaces)}x`;
    const markdown = `# A\n\nFirst paragraph.\n\n${line}`;
    const nodes = flattenNodes(parseDocument(markdown));
    const last = nodes.at(-1);
    expect(last?.rawText).toBe(line);
    expect(last?.flags).toEqual([]);
    expect(medianMs(() => parseDocument(markdown))).toBeLessThan(BUDGET_MS);
  });
});

describe("line of 50,000 backticks", () => {
  // The "a" prefix keeps the line out of the fence-opener path, so the backtick scan runs in the markdown readers.
  it("parses in bounded time as one paragraph", () => {
    const line = `a${"`".repeat(50000)} text`;
    expect(flattenNodes(parseDocument(line)).map((node) => node.rawText)).toEqual([line]);
    expect(medianMs(() => parseDocument(line))).toBeLessThan(BUDGET_MS);
  });
});

describe("linear scanners keep the suppression and span rules", () => {
  it("a disable-next comment above a paragraph suppresses that paragraph's flags only", () => {
    const markdown = "# A\n\n<!-- augeron-disable-next -->\n\nThe pipeline takes 300 ms.\n\nThe queue takes 500 ms.\n";
    const nodes = flattenNodes(parseDocument(markdown));
    const pipeline = nodes.find((node) => node.rawText.startsWith("The pipeline"));
    const queue = nodes.find((node) => node.rawText.startsWith("The queue"));
    expect(pipeline?.flags).toEqual([]);
    expect(queue?.flags.map((flag) => flag.type)).toEqual(["UNVERIFIED_CLAIM"]);
  });

  it("a \"<!--\" inside a backtick span does not open a comment", () => {
    const markdown = "# A\n\nType `<!--` to start a comment.\n\nThe pipeline takes 300 ms.\n";
    const nodes = flattenNodes(parseDocument(markdown));
    expect(nodes.map((node) => node.coordinate)).toEqual(["§1", "§1a", "§1b"]);
    expect(nodes[2]?.rawText).toBe("The pipeline takes 300 ms.");
    expect(nodes[2]?.flags.map((flag) => flag.type)).toEqual(["UNVERIFIED_CLAIM"]);
  });
});
