import { describe, expect, it } from "vitest";
import { isRepeatClick } from "../src/components/clickGuard";

describe("isRepeatClick", () => {
  it("lets a single click through", () => {
    expect(isRepeatClick(1)).toBe(false);
  });

  it("lets keyboard activation through, which reports detail 0", () => {
    expect(isRepeatClick(0)).toBe(false);
  });

  it("blocks the second click of a double-click, which reports detail 2", () => {
    expect(isRepeatClick(2)).toBe(true);
  });

  it("blocks each later click of a triple-click", () => {
    expect(isRepeatClick(3)).toBe(true);
  });
});
