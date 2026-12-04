import { describe, expect, it } from "vitest";
import { isRepeatActivation, isRepeatClick, nextToggle, runsOnModifiedClick } from "../src/components/clickGuard";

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

describe("nextToggle", () => {
  it("flips on a single click and on keyboard activation", () => {
    expect(nextToggle(false, 1)).toBe(true);
    expect(nextToggle(true, 0)).toBe(false);
  });

  it("leaves a double-click changed once: the first click flips and the second keeps the new value", () => {
    // The first click reads the value false and sets true. The second click reads the value true, with detail 2.
    const afterFirst = nextToggle(false, 1);
    const afterSecond = nextToggle(afterFirst, 2);
    expect(afterSecond).toBe(true);
  });

  it("does not revert a pressed toggle on a double-click that starts from true", () => {
    const afterFirst = nextToggle(true, 1);
    expect(nextToggle(afterFirst, 2)).toBe(false);
  });
});

describe("isRepeatActivation", () => {
  it("is true for an auto-repeat Enter or Space", () => {
    expect(isRepeatActivation("Enter", true)).toBe(true);
    expect(isRepeatActivation(" ", true)).toBe(true);
  });

  it("is false for the first press of Enter or Space", () => {
    expect(isRepeatActivation("Enter", false)).toBe(false);
    expect(isRepeatActivation(" ", false)).toBe(false);
  });

  it("is false for a repeating key that does not activate a control", () => {
    expect(isRepeatActivation("a", true)).toBe(false);
    expect(isRepeatActivation("ArrowRight", true)).toBe(false);
  });
});

describe("runsOnModifiedClick", () => {
  it("runs a Ctrl-click or a Cmd-click", () => {
    expect(runsOnModifiedClick({ detail: 1, ctrlKey: true, metaKey: false })).toBe(true);
    expect(runsOnModifiedClick({ detail: 1, ctrlKey: false, metaKey: true })).toBe(true);
  });

  it("does not run an unmodified click", () => {
    expect(runsOnModifiedClick({ detail: 1, ctrlKey: false, metaKey: false })).toBe(false);
  });

  it("does not run the second Ctrl-click of a double Ctrl-click", () => {
    expect(runsOnModifiedClick({ detail: 2, ctrlKey: true, metaKey: false })).toBe(false);
  });
});
