import { describe, expect, it } from "vitest";
import { rovingTarget } from "../src/components/rovingFocus";

describe("rovingTarget", () => {
  it("steps one lantern left or right in document order", () => {
    expect(rovingTarget("ArrowRight", 3, 32)).toBe(4);
    expect(rovingTarget("ArrowLeft", 3, 32)).toBe(2);
  });

  it("stops at the first and last lantern instead of wrapping", () => {
    expect(rovingTarget("ArrowLeft", 0, 32)).toBe(0);
    expect(rovingTarget("ArrowRight", 31, 32)).toBe(31);
  });

  it("goes to the first lantern on Home and the last on End", () => {
    expect(rovingTarget("Home", 17, 32)).toBe(0);
    expect(rovingTarget("End", 17, 32)).toBe(31);
  });

  it("returns null for a key that does not move focus along the ridge", () => {
    expect(rovingTarget("Enter", 5, 32)).toBeNull();
    expect(rovingTarget("ArrowDown", 5, 32)).toBeNull();
  });

  it("returns null on an empty ridge and clamps a stale index into range", () => {
    expect(rovingTarget("ArrowRight", 0, 0)).toBeNull();
    expect(rovingTarget("ArrowRight", 40, 32)).toBe(31);
  });
});
