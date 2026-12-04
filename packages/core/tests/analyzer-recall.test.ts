import { describe, it, expect } from "vitest";
import { computeAuditFlags, parseDocument } from "../src/index.js";
import { smellFlags } from "../src/analyzers/smells.js";

/** The monotonic clock. The ES2022 lib has no `performance` global, so it is read through globalThis with a narrow type. */
const clock = (globalThis as unknown as { performance: { now(): number } }).performance;

/**
 * Fastest of 5 timed audits after one warm-up. Vitest runs test files in parallel, so a single wall-clock sample
 * swings with load from other files. The fastest sample is the one least slowed by that load. Also returns the
 * flag count of the warm-up audit.
 */
function timedAudit(markdown: string): { elapsed: number; flagCount: number } {
  const flagCount = computeAuditFlags(parseDocument(markdown)).size;
  let fastest = Number.POSITIVE_INFINITY;
  for (let i = 0; i < 5; i += 1) {
    const start = clock.now();
    computeAuditFlags(parseDocument(markdown));
    fastest = Math.min(fastest, clock.now() - start);
  }
  return { elapsed: fastest, flagCount };
}

function flagsOf(markdown: string): { type: string; message: string }[] {
  return [...computeAuditFlags(parseDocument(markdown)).values()].flat();
}

function contradictions(markdown: string): string[] {
  return flagsOf(markdown).filter((flag) => flag.type === "CONTRADICTION").map((flag) => flag.message);
}

describe("a code span does not cross list items", () => {
  it("an unclosed backtick in one item leaves the next item audited", () => {
    const markdown = "# A\n\n- Use `foo for X\n- The system SHALL respond quickly` here.\n";
    expect(flagsOf(markdown).some((flag) => flag.type === "AMBIGUOUS_TERM" && flag.message.includes("quickly"))).toBe(true);
  });
});

describe("passive prohibition against an active permission (#40)", () => {
  it("MUST NOT be modified conflicts with MAY modify on the same object", () => {
    const markdown =
      "# A\n\nThe data of an immutable ConfigMap MUST NOT be modified after creation.\n\n" +
      "# B\n\nOperators MAY modify the data of an immutable ConfigMap.\n";
    expect(contradictions(markdown)).toHaveLength(2);
  });

  it("a synonym verb with lowercase can still conflicts (D01)", () => {
    const markdown =
      "# A\n\nThe data of an immutable ConfigMap MUST NOT be modified after creation.\n\n" +
      "# B\n\nOperators can edit the data of an immutable ConfigMap at any time.\n";
    expect(contradictions(markdown)).toHaveLength(2);
  });

  it("cannot delete conflicts with always delete for the same actor and object (D02)", () => {
    const markdown =
      "# A\n\nControllers cannot delete immutable Secrets.\n\n" +
      "# B\n\nControllers always delete immutable Secrets during garbage collection.\n";
    expect(contradictions(markdown)).toHaveLength(2);
  });

  it("a different object, a different actor, or a scoped clause does not conflict", () => {
    expect(contradictions(
      "# A\n\nThe data of an immutable ConfigMap MUST NOT be modified.\n\n# B\n\nOperators MAY modify the labels of a Deployment.\n",
    )).toEqual([]);
    expect(contradictions(
      "# A\n\nControllers cannot delete immutable Secrets.\n\n# B\n\nAdmins always delete immutable Secrets.\n",
    )).toEqual([]);
    expect(contradictions(
      "# A\n\nThe data of a ConfigMap MUST NOT be modified.\n\n# B\n\nOperators MAY modify the data of a ConfigMap when it is mutable.\n",
    )).toEqual([]);
  });

  it("a pair that the negated-modal rule flags is not flagged twice", () => {
    const markdown =
      "# A\n\nThe card vault MUST NOT retain card numbers.\n\n# B\n\nThe card vault MUST retain card numbers.\n";
    expect(contradictions(markdown)).toHaveLength(2);
  });
});

describe("past-tense observations are not contradictions", () => {
  it("two measured values with no modal are two reports", () => {
    expect(contradictions("# A\n\nLatency was 10 ms.\n\n# B\n\nLatency was 20 ms.\n")).toEqual([]);
  });

  it("present-tense statements with different values still conflict", () => {
    const markdown =
      "# A\n\nThe API server retries a failed webhook at most 3 times.\n\n" +
      "# B\n\nThe API server retries a failed webhook at most 5 times.\n";
    expect(contradictions(markdown)).toHaveLength(2);
  });
});

describe("requirement smells for recall gaps", () => {
  const r18 = (text: string): boolean => smellFlags(text).some((flag) => flag.message.startsWith("INCOSE R18"));

  it("one SHALL over three comma-separated actions is compound (D11)", () => {
    expect(r18("The controller SHALL validate the object, persist it to etcd, and emit a metric.")).toBe(true);
    expect(r18("The controller SHALL validate, persist, and emit the object.")).toBe(true);
  });

  it("a noun list or a list of adjectives under one SHALL is not compound", () => {
    expect(r18("The logger SHALL record errors, warnings, and notices.")).toBe(false);
    expect(r18("The parser SHALL accept JSON, YAML, and TOML.")).toBe(false);
    expect(r18("The build SHALL be fast, small, and safe.")).toBe(false);
  });

  it("except where is an escape clause (D09)", () => {
    const messages = smellFlags("The API server MUST reject updates, except where the team approved an exception.")
      .map((flag) => flag.message);
    expect(messages).toContain('INCOSE R8 escape clause "except where": state the condition.');
  });

  it("a long requirement copied with its end cut off is a duplicate (D12)", () => {
    const sentence =
      "In order to merge code into a release, there must be an issue that references this proposal and targets a release milestone";
    const markdown = `# A\n\n${sentence} before the freeze of the targeted release.\n\n# B\n\n${sentence} before the freeze\n`;
    const r30 = flagsOf(markdown).filter((flag) => flag.message.startsWith("INCOSE R30"));
    expect(r30.map((flag) => flag.message)).toEqual(["INCOSE R30 duplicate of §1a."]);
  });

  it("two long requirements that only share an opening are not duplicates", () => {
    const opening = "In order to merge code into a release, there must be an issue that references this proposal and";
    const markdown =
      `# A\n\n${opening} targets a release milestone before the freeze of the targeted release.\n\n` +
      `# B\n\n${opening} names an owner.\n`;
    expect(flagsOf(markdown).filter((flag) => flag.message.startsWith("INCOSE R30"))).toEqual([]);
  });
});

describe("audit time on a long single paragraph", () => {
  it("a 186 KB paragraph of conflicting requirements audits in under 500 ms", () => {
    const sentences = [
      "The gateway SHALL respond within 200 ms for every request.",
      "The gateway MUST NOT drop more than 5 messages per hour.",
      "The cache SHALL hold 300 entries for session data.",
      "The cache MUST NOT exceed 400 MB of memory.",
      "Operators MAY restart the worker after 10 minutes.",
    ];
    let body = "";
    for (let i = 0; body.length < 186 * 1024; i += 1) {
      body += `${(sentences[i % sentences.length] ?? "").replace(/\d+/, String(10 + (i % 97)))} `;
    }
    const { elapsed, flagCount } = timedAudit(`# Perf\n\n${body.trim()}\n`);
    expect(flagCount).toBeGreaterThan(0);
    expect(elapsed).toBeLessThan(500);
  });

  it("a 186 KB paragraph of one templated requirement audits in under 500 ms", () => {
    let body = "";
    for (let i = 0; body.length < 186 * 1024; i += 1) body += `The service SHALL respond within ${i % 500} ms. `;
    expect(timedAudit(`# Perf\n\n${body.trim()}\n`).elapsed).toBeLessThan(500);
  });
});
