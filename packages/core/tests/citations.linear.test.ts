import { describe, it, expect } from "vitest";
import { citationKeyFlags, claimCitations, normalizeKey, splitDefinitions } from "../src/ast/citations.js";
import { flattenNodes, parseDocument } from "../src/index.js";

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

describe("link-shaped input of 50,000 or 20,000 repeats parses in bounded time", () => {
  it("50,000 \"[\" parses as one paragraph within budget", () => {
    const line = "[".repeat(50000);
    expect(flattenNodes(parseDocument(line)).map((node) => node.rawText)).toEqual([line]);
    expect(medianMs(() => parseDocument(line))).toBeLessThan(BUDGET_MS);
  });

  it("20,000 \"[a](\" parses as one paragraph within budget", () => {
    const line = "[a](".repeat(20000);
    expect(flattenNodes(parseDocument(line)).map((node) => node.rawText)).toEqual([line]);
    expect(medianMs(() => parseDocument(line))).toBeLessThan(BUDGET_MS);
  });
});

describe("definition lines keep the labels the regex gave", () => {
  it.each([
    ["[a]: b", ["a"]],
    ["[ a ]: b", [" a "]],
    ["   [a]:\tb", ["a"]],
    ["[a] b]: x", ["a] b"]],
    ["[[a]]: x", ["[a]"]],
    ["[a][b]: c", ["a][b"]],
  ])("%s is a definition with the label in its list", (line, labels) => {
    expect(splitDefinitions(line)).toEqual({ labels, rest: "" });
  });

  it.each([
    "[ ] :",
    "[ ]: x",
    "[]: x",
    "[a]:",
    "[a]: ",
    "[a]:\u00a0x",
    "[\u00a0]: x",
    "    [a]: b",
    "\t[a]: b",
  ])("%s is not a definition, so it stays in the text", (line) => {
    expect(splitDefinitions(line)).toEqual({ labels: [], rest: line });
  });

  it("blanks the leading definition lines and stops at the first other line", () => {
    expect(splitDefinitions("[x]: y\n[z]: w\nbody text")).toEqual({ labels: ["x", "z"], rest: "\n\nbody text" });
    expect(splitDefinitions("body\n[x]: y")).toEqual({ labels: [], rest: "body\n[x]: y" });
  });
});

describe("reference links and definitions keep their flags", () => {
  it("a reference link whose id has a definition line is not an unverified claim", () => {
    const markdown = "# A\n\nThe pipeline takes 300 ms [bench report][b].\n\n[b]: https://example.com/bench\n";
    const nodes = flattenNodes(parseDocument(markdown));
    expect(nodes.map((node) => node.flags.map((flag) => flag.type))).toEqual([[], [], []]);
  });

  it("the same link without a definition line is an unverified claim", () => {
    const markdown = "# A\n\nThe pipeline takes 300 ms [bench report][b].\n";
    const nodes = flattenNodes(parseDocument(markdown));
    expect(nodes[1]?.flags.map((flag) => flag.type)).toEqual(["UNVERIFIED_CLAIM"]);
  });

  it("a numeric id with no reference entry is a broken citation", () => {
    const markdown = "# A\n\nSee [bench report][7].\n";
    const nodes = flattenNodes(parseDocument(markdown));
    expect(nodes[1]?.flags.map((flag) => flag.message)).toEqual([
      "Citation [7] has no matching entry in the references section.",
    ]);
  });

  it("a bracketed key with a definition line is not broken, and the definition line is not flagged", () => {
    const markdown = "# A\n\nSee [RFC2616] for HTTP.\n\n[RFC2616]: https://example.com/rfc\n";
    const nodes = flattenNodes(parseDocument(markdown));
    expect(nodes.map((node) => node.flags)).toEqual([[], [], []]);
  });

  it("the same key without a definition line is a broken citation", () => {
    const markdown = "# A\n\nSee [RFC2616] for HTTP.\n";
    const nodes = flattenNodes(parseDocument(markdown));
    expect(nodes[1]?.flags.map((flag) => flag.message)).toEqual([
      "Citation [RFC2616] has no matching entry in the references section.",
    ]);
  });

  it("a footnote reference with its footnote definition is not flagged", () => {
    const markdown = "# A\n\nSee [^1] here.\n\n[^1]: The note.\n";
    const nodes = flattenNodes(parseDocument(markdown));
    expect(nodes.map((node) => node.flags)).toEqual([[], [], []]);
  });
});

describe("reference links are read left to right, without overlap, and by id then label", () => {
  it("adjacent links are two matches, and the scan resumes after the first", () => {
    const node = { rawText: "[a][b][c][d]", citations: [] };
    expect(claimCitations(node, new Set(["b", "d"]))).toEqual(["[a][b]", "[c][d]"]);
  });

  it("a third bracket after a link does not start a second link", () => {
    const node = { rawText: "[a][b][c]", citations: [] };
    expect(claimCitations(node, new Set(["b", "c"]))).toEqual(["[a][b]"]);
  });

  it("a link is a claim citation when its id has a key", () => {
    const node = { rawText: "See [bench report][b].", citations: [] };
    expect(claimCitations(node, new Set(["b"]))).toEqual(["[bench report][b]"]);
  });

  it("the id decides, so a label key alone does not count for a link with an id", () => {
    const node = { rawText: "See [bench report][b].", citations: [] };
    expect(claimCitations(node, new Set([normalizeKey("bench report")]))).toEqual([]);
  });

  it("the collapsed form uses its label as the key", () => {
    const node = { rawText: "See [bench report][].", citations: [] };
    expect(claimCitations(node, new Set([normalizeKey("bench report")]))).toEqual(["[bench report][]"]);
  });

  it("the id of a link is checked as a citation, and the link text is not", () => {
    expect(citationKeyFlags("See [7][8].", new Set<string>())).toEqual([
      { type: "BROKEN_REF", message: "Citation [8] has no matching entry in the references section." },
    ]);
  });
});
