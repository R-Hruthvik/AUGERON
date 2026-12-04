import { describe, expect, it } from "vitest";
import { hasMarginCallouts } from "../src/components/marginLane";

describe("hasMarginCallouts", () => {
  it("is false for a paragraph with no flags and no open comments, so its text takes the lane", () => {
    expect(hasMarginCallouts(0, 0)).toBe(false);
  });

  it("is true for a paragraph with a flag", () => {
    expect(hasMarginCallouts(1, 0)).toBe(true);
  });

  it("is true for a paragraph with an open comment and no flag", () => {
    expect(hasMarginCallouts(0, 1)).toBe(true);
  });

  it("is true for a paragraph with both", () => {
    expect(hasMarginCallouts(2, 1)).toBe(true);
  });
});
