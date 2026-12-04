import { describe, expect, it } from "vitest";
import { configProblemDiagnostic, configSizeProblem, parseConfigText } from "../src/configFile.js";

describe("configSizeProblem", () => {
  it("allows a file of exactly 64 KiB and refuses one byte more", () => {
    expect(configSizeProblem(65_536)).toBeNull();
    expect(configSizeProblem(65_537)).toBe("file is 65537 bytes, over the 65536-byte limit");
  });
});

describe("parseConfigText", () => {
  it("returns the config for a valid file", () => {
    const loaded = parseConfigText('{"disable":["BROKEN_REF"],"disableRules":["Placeholder"]}');
    expect(loaded).toEqual({ kind: "ok", config: { disable: ["BROKEN_REF"], disableRules: ["Placeholder"] } });
  });

  it("accepts a leading byte order mark", () => {
    expect(parseConfigText('\uFEFF{"glossary":["SLA"]}')).toEqual({ kind: "ok", config: { glossary: ["SLA"] } });
  });

  it("reports text that is not JSON", () => {
    const loaded = parseConfigText("{ disable: ");
    expect(loaded.kind).toBe("invalid");
    if (loaded.kind !== "invalid") return;
    expect(loaded.problems).toHaveLength(1);
    expect(loaded.problems[0]).toMatch(/^not valid JSON: /);
  });

  it("reports every schema problem and gives no config", () => {
    const loaded = parseConfigText('{"color":"red","disable":["NOT_A_FLAG"]}');
    expect(loaded.kind).toBe("invalid");
    if (loaded.kind !== "invalid") return;
    expect(loaded.problems.some((problem) => problem.includes('unknown key "color"'))).toBe(true);
    expect(loaded.problems.some((problem) => problem.includes("disable[0]"))).toBe(true);
  });
});

describe("configProblemDiagnostic", () => {
  it("is a persistent warning anchored at the start of the file, and joins every problem", () => {
    const diagnostic = configProblemDiagnostic(["unknown key \"color\".", "glossary must be an array."]);
    expect(diagnostic.severity).toBe("warning");
    expect(diagnostic.code).toBe("CONFIG_INVALID");
    expect(diagnostic.source).toBe("augeron");
    expect([diagnostic.startLine, diagnostic.startCharacter, diagnostic.endLine, diagnostic.endCharacter]).toEqual([
      0, 0, 0, 0,
    ]);
    expect(diagnostic.message).toBe(
      'Augeron did not apply this config, so the audit ran with default rules: unknown key "color".; glossary must be an array.',
    );
  });
});
