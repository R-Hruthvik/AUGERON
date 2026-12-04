import { describe, expect, it } from "vitest";
import { REVEAL_BUDGET_MS, REVEAL_MAX_FRAMES, revealFailureText, revealNode, type RevealDeps } from "../src/components/revealNode";
import { FOLD_MS } from "../src/components/motion";

const FRAME_MS = 16;

/**
 * A fake browser for revealNode. The clock moves only when a frame is requested, so the test controls elapsed time.
 * `presentAt` is the clock value at which the target first renders. Infinity means it never renders.
 */
function fakeBrowser(presentAt: number, options: { frozenClock?: boolean } = {}) {
  let clock = 0;
  const calls = { dispatched: [] as string[], scrolls: 0, selected: [] as string[], frames: 0 };
  const deps: RevealDeps = {
    dispatch: async (line) => {
      calls.dispatched.push(line);
    },
    scroll: () => {
      calls.scrolls += 1;
      return clock >= presentAt;
    },
    select: (nodeId) => {
      calls.selected.push(nodeId);
    },
    now: () => clock,
    nextFrame: async () => {
      calls.frames += 1;
      if (!options.frozenClock) clock += FRAME_MS;
    },
  };
  return { deps, calls, clock: () => clock };
}

const hidden = { id: "node-7", coordinate: "§2.1a", onSheet: false };
const visible = { id: "node-3", coordinate: "§1.1a", onSheet: true };

describe("revealNode", () => {
  it("finds a visible paragraph on the first attempt, with no wait and no view change", async () => {
    const browser = fakeBrowser(0);
    const found = await revealNode(visible, browser.deps);
    expect(found).toBe(true);
    expect(browser.calls.dispatched).toEqual([]);
    expect(browser.calls.frames).toBe(0);
    expect(browser.calls.selected).toEqual(["node-3"]);
  });

  it("runs View.Spec(a) before scrolling to a paragraph the view hides", async () => {
    const browser = fakeBrowser(0);
    await revealNode(hidden, browser.deps);
    expect(browser.calls.dispatched).toEqual(["View.Spec(a)"]);
  });

  it("finds a paragraph that is absent for the first FOLD_MS, because the sheet keeps the outgoing rows during the fold", async () => {
    // The fold keeps the old rows on the sheet for FOLD_MS. The target renders only after that, at the first frame
    // whose clock is past the fold.
    const browser = fakeBrowser(FOLD_MS);
    const found = await revealNode(hidden, browser.deps);
    expect(found).toBe(true);
    expect(browser.calls.selected).toEqual(["node-7"]);
    expect(browser.calls.frames).toBeGreaterThan(0);
    expect(browser.clock()).toBeGreaterThanOrEqual(FOLD_MS);
    expect(browser.clock()).toBeLessThanOrEqual(REVEAL_BUDGET_MS);
  });

  it("keeps retrying for a budget that outlasts the fold", () => {
    expect(REVEAL_BUDGET_MS).toBeGreaterThan(FOLD_MS);
  });

  it("gives up when the paragraph never renders, and does not select it", async () => {
    const browser = fakeBrowser(Number.POSITIVE_INFINITY);
    const found = await revealNode(hidden, browser.deps);
    expect(found).toBe(false);
    expect(browser.calls.selected).toEqual([]);
    // The loop stops at the budget. A frame lasts FRAME_MS, so the retries are bounded.
    expect(browser.calls.frames).toBeLessThanOrEqual(Math.ceil(REVEAL_BUDGET_MS / FRAME_MS) + 1);
    expect(browser.clock()).toBeGreaterThanOrEqual(REVEAL_BUDGET_MS);
  });

  it("gives up when the paragraph renders only after the budget ends", async () => {
    const browser = fakeBrowser(REVEAL_BUDGET_MS + FRAME_MS * 2);
    const found = await revealNode(hidden, browser.deps);
    expect(found).toBe(false);
    expect(browser.calls.selected).toEqual([]);
  });

  it("ends even when the clock never moves, through the frame cap", async () => {
    const browser = fakeBrowser(Number.POSITIVE_INFINITY, { frozenClock: true });
    const found = await revealNode(hidden, browser.deps);
    expect(found).toBe(false);
    expect(browser.calls.frames).toBe(REVEAL_MAX_FRAMES);
  });

  it("rejects when View.Spec(a) rejects, so the caller can report the failure", async () => {
    const failing: Partial<RevealDeps> = {
      dispatch: () => Promise.reject(new Error("dispatch failed")),
    };
    await expect(revealNode(hidden, { ...fakeBrowser(0).deps, ...failing })).rejects.toThrow("dispatch failed");
  });
});

describe("revealFailureText", () => {
  it("says the paragraph is still not on the sheet", () => {
    expect(revealFailureText("§1.2a")).toBe("Could not show §1.2a: it is still not on the sheet.");
  });

  it("does not repeat the View.Spec(a) advice, which the reader already saw", () => {
    expect(revealFailureText("§1.2a")).not.toContain("View.Spec");
  });
});
