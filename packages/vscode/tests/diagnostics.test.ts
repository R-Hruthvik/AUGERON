import { MAX_FILE_BYTES } from "@augeron/core";
import { describe, expect, it } from "vitest";
import { toDiagnostics, type AugeronDiagnostic } from "../src/diagnostics.js";

// Line numbers in the comments are 1-based, as an editor shows them.
const SPEC_LINES = [
  "# Password Reset", // 1
  "", // 2
  "## Token lifetime", // 3
  "", // 4
  "Password reset tokens MUST expire within 15 minutes of issue.", // 5
  "", // 6
  "Reset tokens remain valid for 24 hours after issue.", // 7
  "", // 8
  "See §9.9z for detail.", // 9
  "", // 10
];
const SPEC = SPEC_LINES.join("\n");

/** The text the diagnostic's range covers, read the way VS Code reads a range: UTF-16 columns, lines split on LF or CRLF. */
function textAt(markdown: string, item: AugeronDiagnostic): string {
  const lines = markdown.split("\n").map((line) => (line.endsWith("\r") ? line.slice(0, -1) : line));
  const line = (index: number): string => lines[index] ?? "";
  if (item.startLine === item.endLine) return line(item.startLine).slice(item.startCharacter, item.endCharacter);
  const middle = lines.slice(item.startLine + 1, item.endLine);
  return [line(item.startLine).slice(item.startCharacter), ...middle, line(item.endLine).slice(0, item.endCharacter)].join(
    "\n",
  );
}

function withCode(items: readonly AugeronDiagnostic[], code: AugeronDiagnostic["code"]): AugeronDiagnostic[] {
  return items.filter((item) => item.code === code);
}

describe("positions", () => {
  it("places each contradiction on the line of its paragraph", () => {
    const items = withCode(toDiagnostics(SPEC), "CONTRADICTION");
    expect(items.map((item) => [item.startLine, item.endLine])).toEqual([
      [4, 4],
      [6, 6],
    ]);
    expect(textAt(SPEC, items[0] as AugeronDiagnostic)).toBe(SPEC_LINES[4]);
    expect(textAt(SPEC, items[1] as AugeronDiagnostic)).toBe(SPEC_LINES[6]);
  });

  it("places a broken reference on the line that holds it", () => {
    const items = withCode(toDiagnostics(SPEC), "BROKEN_REF");
    expect(items).toHaveLength(1);
    const item = items[0] as AugeronDiagnostic;
    expect(item.startLine).toBe(8);
    expect(item.endLine).toBe(8);
    expect(item.startCharacter).toBe(0);
    expect(textAt(SPEC, item)).toBe("See §9.9z for detail.");
    expect(item.message).toBe("§1.1c: References §9.9z, which does not exist in this document.");
  });

  it("gives a multi-line paragraph a range that covers every line of it", () => {
    const markdown = ["## Login", "", "Users MUST sign in.", "The page shall load TBD quickly."].join("\n");
    const items = withCode(toDiagnostics(markdown), "REQUIREMENT_SMELL");
    expect(items).toHaveLength(1);
    const item = items[0] as AugeronDiagnostic;
    expect(item.startLine).toBe(2);
    expect(item.endLine).toBe(3);
    expect(textAt(markdown, item)).toBe("Users MUST sign in.\nThe page shall load TBD quickly.");
  });

  it("uses 0-based positions", () => {
    const items = toDiagnostics(SPEC);
    expect(items.length).toBeGreaterThan(0);
    for (const item of items) {
      expect(item.startLine).toBeGreaterThanOrEqual(0);
      expect(item.startCharacter).toBeGreaterThanOrEqual(0);
    }
  });
});

describe("CRLF input", () => {
  it("gives the same diagnostics as the LF version of the document", () => {
    const crlf = SPEC.replace(/\n/g, "\r\n");
    expect(toDiagnostics(crlf)).toEqual(toDiagnostics(SPEC));
  });

  it("keeps ranges on the text when lines end in CRLF", () => {
    const crlf = SPEC.replace(/\n/g, "\r\n");
    const items = withCode(toDiagnostics(crlf), "CONTRADICTION");
    expect(textAt(crlf, items[0] as AugeronDiagnostic)).toBe(SPEC_LINES[4]);
    const broken = withCode(toDiagnostics(crlf), "BROKEN_REF");
    expect(textAt(crlf, broken[0] as AugeronDiagnostic)).toBe("See §9.9z for detail.");
  });
});

describe("severity mapping", () => {
  const MIXED = [
    "## Limits",
    "",
    "Session tokens MUST NOT be logged.",
    "",
    "Session tokens SHALL be logged.",
    "",
    "Pages load in 2 seconds for 24 hours of data.",
    "",
    "The search must be fast.",
    "",
    "The owner is TBD.",
    "",
    "See §9.9z.",
    "",
  ].join("\n");

  it("uses error for CONTRADICTION and BROKEN_REF, and warning for the other flag types", () => {
    const items = toDiagnostics(MIXED);
    const codes = new Set(items.map((item) => item.code));
    expect(codes).toEqual(new Set(["CONTRADICTION", "BROKEN_REF", "UNVERIFIED_CLAIM", "AMBIGUOUS_TERM", "REQUIREMENT_SMELL"]));
    for (const item of items) {
      const expected = item.code === "CONTRADICTION" || item.code === "BROKEN_REF" ? "error" : "warning";
      expect(item.severity, item.code).toBe(expected);
    }
  });

  it("tags every diagnostic with the augeron source", () => {
    for (const item of toDiagnostics(MIXED)) expect(item.source).toBe("augeron");
  });
});

describe("file size cap", () => {
  it("does not check a file of exactly MAX_FILE_BYTES", () => {
    const markdown = `## A\n\nTBD. ${"a".repeat(MAX_FILE_BYTES - Buffer.byteLength("## A\n\nTBD. "))}`;
    expect(Buffer.byteLength(markdown)).toBe(MAX_FILE_BYTES);
    expect(toDiagnostics(markdown).some((item) => item.code === "FILE_TOO_LARGE")).toBe(false);
    expect(toDiagnostics(markdown).some((item) => item.code === "REQUIREMENT_SMELL")).toBe(true);
  });

  it("returns one info diagnostic for a file one byte over the limit", () => {
    const markdown = "a".repeat(MAX_FILE_BYTES + 1);
    const items = toDiagnostics(markdown);
    expect(items).toEqual([
      {
        startLine: 0,
        startCharacter: 0,
        endLine: 0,
        endCharacter: 0,
        severity: "info",
        code: "FILE_TOO_LARGE",
        message: `File is too large for Augeron to check: ${MAX_FILE_BYTES + 1} bytes, over the ${MAX_FILE_BYTES}-byte limit. Nothing was checked.`,
        source: "augeron",
      },
    ]);
  });

  it("counts UTF-8 bytes, not UTF-16 code units", () => {
    // Each "é" is 2 bytes in UTF-8 but 1 UTF-16 unit, so 102400 of them are exactly at the limit.
    const atLimit = "é".repeat(102_400);
    expect(Buffer.byteLength(atLimit)).toBe(MAX_FILE_BYTES);
    expect(toDiagnostics(atLimit).map((item) => item.code)).not.toContain("FILE_TOO_LARGE");

    const over = "é".repeat(102_401);
    expect(toDiagnostics(over).map((item) => item.code)).toEqual(["FILE_TOO_LARGE"]);
  });

  it("counts a surrogate pair as 4 UTF-8 bytes", () => {
    // Each emoji is 4 bytes in UTF-8 and 2 UTF-16 units. 51200 of them are exactly at the limit.
    const atLimit = "😀".repeat(51_200);
    expect(Buffer.byteLength(atLimit)).toBe(MAX_FILE_BYTES);
    expect(toDiagnostics(atLimit).map((item) => item.code)).not.toContain("FILE_TOO_LARGE");

    const over = "😀".repeat(51_201);
    expect(toDiagnostics(over).map((item) => item.code)).toEqual(["FILE_TOO_LARGE"]);
  });
});

describe("determinism", () => {
  it("gives the same diagnostics, in the same order, on every run", () => {
    const first = toDiagnostics(SPEC);
    const second = toDiagnostics(SPEC);
    expect(second).toEqual(first);
  });

  it("does not carry state from an earlier document", () => {
    const alone = toDiagnostics(SPEC);
    toDiagnostics("## Other\n\nThe reply must be fast and 3 days long.\n\nSee §7.7z.\n");
    expect(toDiagnostics(SPEC)).toEqual(alone);
  });

  it("sorts diagnostics by position", () => {
    const items = toDiagnostics(SPEC);
    const sorted = [...items].sort(
      (a, b) => a.startLine - b.startLine || a.startCharacter - b.startCharacter,
    );
    expect(items.map((item) => [item.startLine, item.startCharacter])).toEqual(
      sorted.map((item) => [item.startLine, item.startCharacter]),
    );
  });

  it("returns no diagnostics for an empty document or a clean one", () => {
    expect(toDiagnostics("")).toEqual([]);
    expect(toDiagnostics("## Scope\n\nThe service keeps a copy of each order.\n")).toEqual([]);
  });
});
