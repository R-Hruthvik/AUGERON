import { describe, it, expect } from "vitest";
import {
  NLI_MAX_PAIRS,
  nliCandidatePairs,
  parseDocument,
  renderNliReport,
  type NliCandidatePair,
} from "../src/index.js";
import { PAYMENTS_SPEC } from "./fixtures/payments-spec.js";

/** Letters-only filler word for index n, so each filler sentence has its own stems. */
function fillerWord(n: number): string {
  let out = "";
  for (let value = n + 1; value > 0; value = Math.floor((value - 1) / 26)) {
    out = String.fromCharCode(97 + ((value - 1) % 26)) + out;
  }
  return `zq${out}`;
}

// 30 sentences about one topic (435 pairs), plus 270 unrelated ones. The topic stems sit in 10% of the
// sentences, which the common-stem filter still allows.
const RETENTION_SPEC = [
  ...Array.from({ length: 30 }, (_, index) => `The reporting archive SHALL retain audit logs for ${index + 1} days.`),
  ...Array.from({ length: 270 }, (_, index) => `The ${fillerWord(index)} SHALL ${fillerWord(index + 1000)}.`),
].join("\n\n");

describe("nliCandidatePairs", () => {
  it("finds requirement pairs in the payments fixture, each across two different paragraphs", () => {
    const pairs = nliCandidatePairs(parseDocument(PAYMENTS_SPEC));
    expect(pairs.length).toBeGreaterThan(0);
    for (const pair of pairs) {
      expect(pair.premise.coordinate).not.toBe(pair.hypothesis.coordinate);
      expect(pair.premise.text).toMatch(/\b(SHALL|MUST|SHOULD|MAY|MUST NOT|SHALL NOT)\b/);
      expect(pair.hypothesis.text).toMatch(/\b(SHALL|MUST|SHOULD|MAY|MUST NOT|SHALL NOT)\b/);
    }
  });

  it("does not pair sentences on a word that most requirements share", () => {
    const spec = Array.from({ length: 20 }, (_, index) => `THE SYSTEM SHALL ${fillerWord(index)} the ledger.`).join("\n\n");
    expect(nliCandidatePairs(parseDocument(`# Spec\n\n${spec}\n`))).toEqual([]);
  });

  it("returns the same pairs in the same order on every call", () => {
    const tree = parseDocument(PAYMENTS_SPEC);
    expect(nliCandidatePairs(tree)).toEqual(nliCandidatePairs(tree));
  });

  it("caps the list at NLI_MAX_PAIRS", () => {
    const tree = parseDocument(`# Retention\n\n${RETENTION_SPEC}\n`);
    expect(nliCandidatePairs(tree)).toHaveLength(NLI_MAX_PAIRS);
  });

  it("keeps only pairs with a sentence in the scope when one is given", () => {
    const tree = parseDocument(`# Retention\n\n${RETENTION_SPEC}\n`);
    const first = tree.indexByCoord["§1a"];
    expect(first).toBeDefined();
    const scope = new Set<string>(first ? [first] : []);
    const pairs = nliCandidatePairs(tree, scope);
    expect(pairs.length).toBeGreaterThan(0);
    for (const pair of pairs) {
      expect([pair.premise.coordinate, pair.hypothesis.coordinate]).toContain("§1a");
    }
  });
});

describe("nliCandidatePairs on templated specs", () => {
  it("finds pairs in 500 templated requirements, capped at NLI_MAX_PAIRS", () => {
    const lines = Array.from({ length: 500 }, (_, i) => `The gateway SHALL keep record ${i + 1} for ${(i + 1) * 3} days.`);
    const pairs = nliCandidatePairs(parseDocument(`# Gateway\n\n${lines.join("\n\n")}\n`));
    expect(pairs.length).toBeGreaterThan(0);
    expect(pairs.length).toBeLessThanOrEqual(NLI_MAX_PAIRS);
  });
});

describe("renderNliReport", () => {
  const pairs: NliCandidatePair[] = [
    {
      premise: { coordinate: "§1a", text: "Data shall be retained for 30 days." },
      hypothesis: { coordinate: "§2a", text: "Data shall be retained for 90 days." },
    },
    {
      premise: { coordinate: "§1b", text: "Logs MUST be kept." },
      hypothesis: { coordinate: "§3a", text: "Logs MUST be deleted." },
    },
  ];

  it("lists only pairs at or above the threshold, highest score first", () => {
    const report = renderNliReport(pairs, [0.91, 0.85]);
    const lines = report.split("\n");
    expect(report).toMatch(/^Advisory\./);
    expect(lines.findIndex((line) => line.startsWith("§1a <-> §2a  0.91"))).toBeGreaterThan(-1);
    expect(lines.findIndex((line) => line.startsWith("§1b <-> §3a  0.85"))).toBeGreaterThan(-1);
    expect(report.indexOf("§1a <-> §2a")).toBeLessThan(report.indexOf("§1b <-> §3a"));
  });

  it("says so when no pair reaches the threshold", () => {
    expect(renderNliReport(pairs, [0.79, 0.1])).toContain("No likely contradictions among 2 candidate pairs.");
  });
});
