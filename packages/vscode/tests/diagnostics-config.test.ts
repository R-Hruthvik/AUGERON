import type { AuditConfig } from "@augeron/core";
import { MAX_FILE_BYTES } from "@augeron/core";
import { describe, expect, it } from "vitest";
import { toDiagnostics, type AugeronDiagnostic } from "../src/diagnostics.js";

// Line 3 has a broken § reference (BROKEN_REF). Line 5 has a vague term (AMBIGUOUS_TERM, "fast" and "as needed")
// and a placeholder (REQUIREMENT_SMELL, "TBD").
const MIXED = [
  "## Cache", // 1
  "", // 2
  "See §9.9z for the timing.", // 3
  "", // 4
  "The cache SHALL respond fast, as needed, and TBD.", // 5
  "", // 6
].join("\n");

function codesAndSeverities(items: readonly AugeronDiagnostic[]): string[] {
  return items.map((item) => `${item.code}:${item.severity}`);
}

describe("toDiagnostics with a config", () => {
  it("gives the same diagnostics as no config when the config is empty", () => {
    expect(toDiagnostics(MIXED, {})).toEqual(toDiagnostics(MIXED));
  });

  it("keeps the default severities when the config has no severity map", () => {
    expect(codesAndSeverities(toDiagnostics(MIXED))).toEqual([
      "BROKEN_REF:error",
      "AMBIGUOUS_TERM:warning",
      "AMBIGUOUS_TERM:warning",
      "REQUIREMENT_SMELL:warning",
    ]);
  });

  it("applies a severity from the config, including info, to its flag type only", () => {
    const config: AuditConfig = { severity: { BROKEN_REF: "info", AMBIGUOUS_TERM: "error" } };
    expect(codesAndSeverities(toDiagnostics(MIXED, config))).toEqual([
      "BROKEN_REF:info",
      "AMBIGUOUS_TERM:error",
      "AMBIGUOUS_TERM:error",
      "REQUIREMENT_SMELL:warning",
    ]);
  });

  it("changes only the severity, not the code, message, or range", () => {
    const plain = toDiagnostics(MIXED);
    const restyled = toDiagnostics(MIXED, { severity: { BROKEN_REF: "info", REQUIREMENT_SMELL: "info" } });
    expect(restyled.map(({ severity: _severity, ...rest }) => rest)).toEqual(
      plain.map(({ severity: _severity, ...rest }) => rest),
    );
  });

  it("drops every flag of a disabled type", () => {
    const items = toDiagnostics(MIXED, { disable: ["BROKEN_REF", "AMBIGUOUS_TERM"] });
    expect(items.map((item) => item.code)).toEqual(["REQUIREMENT_SMELL"]);
  });

  it("drops REQUIREMENT_SMELL flags whose rule prefix matches", () => {
    const items = toDiagnostics(MIXED, { disableRules: ["Placeholder"] });
    expect(items.some((item) => item.code === "REQUIREMENT_SMELL")).toBe(false);
    expect(items.some((item) => item.code === "BROKEN_REF")).toBe(true);
  });

  it("treats a glossary term as defined, so it gets no AMBIGUOUS_TERM diagnostic", () => {
    const items = toDiagnostics(MIXED, { glossary: ["FAST"] });
    const messages = items.filter((item) => item.code === "AMBIGUOUS_TERM").map((item) => item.message);
    expect(messages).toEqual(['§1b: Vague term "as needed" needs a measurable target.']);
  });

  it("does not change the config it is given", () => {
    const config: AuditConfig = { disable: ["BROKEN_REF"], glossary: ["fast"], severity: { AMBIGUOUS_TERM: "info" } };
    const before = JSON.stringify(config);
    toDiagnostics(MIXED, config);
    expect(JSON.stringify(config)).toBe(before);
  });

  it("gives the same result on every call with the same config", () => {
    const config: AuditConfig = { disableRules: ["INCOSE R24"], severity: { BROKEN_REF: "info" } };
    expect(toDiagnostics(MIXED, config)).toEqual(toDiagnostics(MIXED, config));
  });

  it("still gives one info diagnostic for a file over the size limit, whatever the config", () => {
    const big = `# Big\n\n${"word ".repeat(Math.ceil(MAX_FILE_BYTES / 5) + 1)}`;
    const items = toDiagnostics(big, { severity: { BROKEN_REF: "error" }, disable: ["BROKEN_REF"] });
    expect(items.map((item) => [item.code, item.severity])).toEqual([["FILE_TOO_LARGE", "info"]]);
  });
});
