import { describe, it, expect } from "vitest";
import { vagueTermsIn, VAGUE_TERMS } from "../src/analyzers/vague.js";
import { vagueTermFlags } from "../src/analyzers/audit.js";

describe("AMBIGUOUS_TERM vocabulary (A4 / G12)", () => {
  it("has a curated list of roughly 35 to 40 terms", () => {
    expect(VAGUE_TERMS.length).toBeGreaterThanOrEqual(35);
    expect(VAGUE_TERMS.length).toBeLessThanOrEqual(40);
  });

  it("matches whole words and phrases only", () => {
    expect(vagueTermsIn("It must be robust and user-friendly, as needed.")).toEqual(["robust", "user-friendly", "as needed"]);
    expect(vagueTermsIn("Fastening the cover is not vague.")).toEqual([]);
  });

  it("does not flag a vague word in non-modal prose", () => {
    expect(vagueTermFlags("Simple abstractions make the design intuitive.")).toEqual([]);
  });

  it("flags a vague word in a SHALL or MUST sentence, and not in the prose beside it", () => {
    expect(vagueTermFlags("The API SHALL respond fast. The UI is intuitive.").map((flag) => flag.message)).toEqual([
      'Vague term "fast" needs a measurable target.',
    ]);
  });
});
