import { describe, it, expect } from "vitest";
import { parseDocument, flattenNodes, computeAuditFlags, applyFlags } from "../src/index.js";
import { stem } from "../src/analyzers/contradiction.js";
import type { NodeFlag } from "../src/types.js";

function contradictionsOf(markdown: string): { coordinate: string; flag: NodeFlag }[] {
  const tree = parseDocument(markdown);
  const audited = applyFlags(tree, computeAuditFlags(tree));
  return flattenNodes(audited).flatMap((node) =>
    node.flags.filter((flag) => flag.type === "CONTRADICTION").map((flag) => ({ coordinate: node.coordinate, flag })),
  );
}

function coordinatesOf(markdown: string): string[] {
  return contradictionsOf(markdown).map((item) => item.coordinate).sort();
}

describe("sentence-level scanning inside one paragraph", () => {
  it("flags two conflicting sentences that share one paragraph", () => {
    const found = contradictionsOf(
      "## A\n\nThe checkout API SHALL return a response in under 200 ms for each authorization request. The checkout API SHALL return a response in at least 500 ms for each refund request.\n",
    );
    expect(found.map((item) => item.coordinate)).toEqual(["§1a", "§1a"]);
    expect(found.every((item) => item.flag.relatedCoordinate === "§1a")).toBe(true);
  });

  it("does not flag two agreeing sentences in one paragraph", () => {
    expect(contradictionsOf("## A\n\nThe system SHALL keep latency under 50 ms. The system SHALL keep latency under 0.05 s.\n")).toEqual([]);
  });

  it("does not end a sentence at a decimal point, so an if-clause still scopes its requirement", () => {
    expect(contradictionsOf("## A\n\nIf the load is 1.5 s, the system SHALL keep latency under 50 ms.\n\nThe system SHALL keep latency at 200 ms.\n")).toEqual([]);
  });
});

describe("canonical nouns", () => {
  it("maps the response family to one noun, and that noun stems to itself", () => {
    for (const form of ["response", "responses", "respond", "responds", "responded", "responding"]) {
      expect(stem(form)).toBe("response");
    }
    expect(stem(stem("response"))).toBe("response");
    expect(stem("retained")).toBe("retention");
  });

  it("flags a response-time upper bound against a lower bound on the respond verb", () => {
    expect(coordinatesOf("## A\n\nThe response time SHALL be under 50 ms.\n\nThe service SHALL respond in at least 200 ms.\n")).toEqual(["§1a", "§1b"]);
  });

  it("does not flag 'under 50 ms' against 'within 200 ms', because both are upper bounds and both can hold", () => {
    expect(coordinatesOf("## A\n\nThe response time SHALL be under 50 ms.\n\nThe service SHALL respond within 200 ms.\n")).toEqual([]);
  });
});

describe("NOT REQUIRED", () => {
  it("is not read as an affirmative REQUIRED", () => {
    expect(coordinatesOf("## A\n\nCard numbers are NOT REQUIRED to be encrypted.\n\nCard numbers MUST be stored in plaintext.\n")).toEqual([]);
  });
});

describe("opposite actions", () => {
  it("flags retention of 90 days against deletion after 30 days", () => {
    expect(coordinatesOf("## A\n\nPayment records MUST be retained for 90 days.\n\nPayment records MUST be deleted after 30 days.\n")).toEqual(["§1a", "§1b"]);
  });

  it("does not flag retention of 90 days against deletion after 90 days", () => {
    expect(coordinatesOf("## A\n\nPayment records MUST be retained for 90 days.\n\nPayment records MUST be deleted after 90 days.\n")).toEqual([]);
  });

  it("does not flag retention of 7 days against deletion after 30 days", () => {
    expect(coordinatesOf("## A\n\nPayment records MUST be retained for 7 days.\n\nPayment records MUST be deleted after 30 days.\n")).toEqual([]);
  });

  it("does not flag keeping the cache warm against dropping stale entries, since the objects differ", () => {
    expect(coordinatesOf("## A\n\nThe system SHALL keep the cache warm.\n\nThe system SHALL drop stale entries.\n")).toEqual([]);
  });

  it("flags an allow against a deny on the same object", () => {
    expect(coordinatesOf("## A\n\nThe gateway MUST deny unauthenticated requests.\n\nThe gateway MAY allow unauthenticated requests.\n")).toEqual(["§1a", "§1b"]);
  });
});

describe("encrypted state against plaintext state", () => {
  it("flags encryption at rest against a permitted plaintext store", () => {
    expect(coordinatesOf("## A\n\nCard numbers MUST be encrypted at rest.\n\nCard numbers MAY be stored in plaintext.\n")).toEqual(["§1a", "§1b"]);
  });

  it("does not flag encryption at rest against a negated plaintext store", () => {
    expect(coordinatesOf("## A\n\nCard numbers MUST be encrypted at rest.\n\nCard numbers MUST NOT be stored in plaintext.\n")).toEqual([]);
  });
});

describe("negative controls", () => {
  it("does not flag log retention of 7 days against backup retention of 90 days", () => {
    expect(coordinatesOf("## A\n\nLog retention MUST be 7 days.\n\nBackup retention MUST be 90 days.\n")).toEqual([]);
  });
});
