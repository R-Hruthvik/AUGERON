import { describe, expect, it } from "vitest";
import {
  ATMOSPHERE_SEED,
  EMBER_COUNT,
  MIN_MARGIN_PX,
  batProgress,
  batX,
  createEmbers,
  emberX,
  loopMode,
  marginBands,
  nextPointerEase,
  stepEmber,
  type Bat,
  type Ember,
  type MarginBand,
} from "../src/components/atmosphereModel";

/** A 1440px viewport with a centred sheet of 820px: 310px open on each side. */
const WIDE_BANDS = marginBands(1440, 310, 1130, MIN_MARGIN_PX);

/** The same sheet with the drawer open: the right margin shrinks to 170px, and the left margin is unchanged. */
const NARROW_RIGHT_BANDS = marginBands(1300, 310, 1130, MIN_MARGIN_PX);

/** The drawer covers the right margin entirely, so only the left margin stays open. */
const LEFT_ONLY_BANDS = marginBands(1000, 310, 1130, MIN_MARGIN_PX);

/** Sample times across the loop, so a test covers more than the first frame. */
const SAMPLE_TIMES = [0, 0.7, 1.3, 7.9, 42.5];

function bandOf(bands: readonly MarginBand[], side: "left" | "right"): MarginBand {
  const band = bands.find((candidate) => candidate.side === side);
  if (!band) throw new Error(`no ${side} band`);
  return band;
}

describe("createEmbers", () => {
  it("returns exactly EMBER_COUNT embers when there is room for them", () => {
    const embers = createEmbers(EMBER_COUNT, ATMOSPHERE_SEED, WIDE_BANDS);

    expect(EMBER_COUNT).toBe(28);
    expect(embers).toHaveLength(EMBER_COUNT);
  });

  it("is deterministic for the same seed and changes with a different seed", () => {
    const first = createEmbers(EMBER_COUNT, ATMOSPHERE_SEED, WIDE_BANDS);
    const again = createEmbers(EMBER_COUNT, ATMOSPHERE_SEED, WIDE_BANDS);
    const other = createEmbers(EMBER_COUNT, ATMOSPHERE_SEED + 1, WIDE_BANDS);

    expect(again).toEqual(first);
    expect(other).not.toEqual(first);
  });

  it("draws every ember x inside its own margin band, at every sampled time", () => {
    const embers = createEmbers(EMBER_COUNT, ATMOSPHERE_SEED, WIDE_BANDS);

    for (const ember of embers) {
      const band = bandOf(WIDE_BANDS, ember.side);
      for (const time of SAMPLE_TIMES) {
        const x = emberX(ember, WIDE_BANDS, time);
        expect(x, `ember on the ${ember.side} margin has no x`).not.toBeNull();
        expect(x).toBeGreaterThanOrEqual(band.start);
        expect(x).toBeLessThanOrEqual(band.end);
      }
    }
  });

  it("gives both margins embers even when only one margin is open at seed time", () => {
    const embers = createEmbers(EMBER_COUNT, ATMOSPHERE_SEED, LEFT_ONLY_BANDS);
    const right = embers.filter((ember) => ember.side === "right");
    const [firstRight] = right;

    expect(embers).toHaveLength(EMBER_COUNT);
    expect(right).toHaveLength(EMBER_COUNT / 2);
    expect(firstRight).toBeDefined();
    if (firstRight) expect(emberX(firstRight, LEFT_ONLY_BANDS, 0)).toBeNull();
  });

  it("returns no embers when there is no margin band", () => {
    expect(createEmbers(EMBER_COUNT, ATMOSPHERE_SEED, [])).toEqual([]);
  });
});

describe("a margin change moves embers without reseeding them", () => {
  it("moves a right ember with its margin and keeps its place in the margin", () => {
    const real = createEmbers(EMBER_COUNT, ATMOSPHERE_SEED, WIDE_BANDS).find((e) => e.side === "right");
    if (!real) throw new Error("no right ember");
    // Phase 0 makes the sway term sin(0) at time 0, so the x is the exact fraction of the inner run.
    const ember: Ember = { ...real, phase: 0 };

    // Inner run: the band's edges inset by 6px. The same t must land at the same fraction of each band's inner run.
    const fraction = (x: number | null, end: number): number => ((x ?? Number.NaN) - (1130 + 6)) / (end - 6 - (1130 + 6));
    expect(fraction(emberX(ember, WIDE_BANDS, 0), 1440)).toBeCloseTo(ember.t, 10);
    expect(fraction(emberX(ember, NARROW_RIGHT_BANDS, 0), 1300)).toBeCloseTo(ember.t, 10);
  });

  it("leaves the left embers in place when only the right margin changes", () => {
    const embers = createEmbers(EMBER_COUNT, ATMOSPHERE_SEED, WIDE_BANDS);
    const left = embers.filter((ember) => ember.side === "left");

    for (const time of SAMPLE_TIMES) {
      for (const ember of left) {
        expect(emberX(ember, NARROW_RIGHT_BANDS, time)).toBe(emberX(ember, WIDE_BANDS, time));
      }
    }
  });

  it("hides the right embers while the right margin is closed, and restores them unchanged when it reopens", () => {
    const embers = createEmbers(EMBER_COUNT, ATMOSPHERE_SEED, WIDE_BANDS);
    const snapshot = embers.map((ember) => ({ ...ember }));
    const right = embers.filter((ember) => ember.side === "right");

    for (const ember of right) {
      expect(emberX(ember, LEFT_ONLY_BANDS, 3)).toBeNull();
    }
    for (const ember of embers) {
      const x = emberX(ember, WIDE_BANDS, 3);
      expect(x).not.toBeNull();
    }
    expect(embers).toEqual(snapshot);
  });

  it("keeps every ember inside its own margin after a change, at every sampled time", () => {
    const embers = createEmbers(EMBER_COUNT, ATMOSPHERE_SEED, WIDE_BANDS);
    const narrowed = { left: 0, right: 0 };
    const withRightClosed = { left: 0, right: 0 };

    for (const ember of embers) {
      for (const time of SAMPLE_TIMES) {
        // Narrowed right margin: both margins are still open, so each ember must stay inside its own band.
        const band = bandOf(NARROW_RIGHT_BANDS, ember.side);
        const x = emberX(ember, NARROW_RIGHT_BANDS, time);
        expect(x, `ember on the ${ember.side} margin has no x`).not.toBeNull();
        expect(x).toBeGreaterThanOrEqual(band.start);
        expect(x).toBeLessThanOrEqual(band.end);
        narrowed[ember.side] += 1;

        // Right margin closed: a right ember must be hidden, and a left ember must stay inside the open left band.
        const closedX = emberX(ember, LEFT_ONLY_BANDS, time);
        if (ember.side === "right") {
          expect(closedX).toBeNull();
        } else {
          const leftBand = bandOf(LEFT_ONLY_BANDS, "left");
          expect(closedX).toBeGreaterThanOrEqual(leftBand.start);
          expect(closedX).toBeLessThanOrEqual(leftBand.end);
        }
        withRightClosed[ember.side] += 1;
      }
    }

    // Both sides must be exercised in both branches, so neither check is vacuous.
    expect(narrowed.left).toBeGreaterThan(0);
    expect(narrowed.right).toBeGreaterThan(0);
    expect(withRightClosed.left).toBeGreaterThan(0);
    expect(withRightClosed.right).toBeGreaterThan(0);
  });
});

describe("marginBands", () => {
  it("returns the open left and right ranges outside the sheet", () => {
    expect(marginBands(1440, 310, 1130, MIN_MARGIN_PX)).toEqual([
      { side: "left", start: 0, end: 310 },
      { side: "right", start: 1130, end: 1440 },
    ]);
  });

  it("returns an empty list when both margins are narrower than minBand", () => {
    expect(marginBands(900, 30, 870, 48)).toEqual([]);
  });

  it("keeps only the margin that is wide enough", () => {
    expect(marginBands(1000, 20, 900, 48)).toEqual([{ side: "right", start: 900, end: 1000 }]);
  });
});

describe("bats keep their place across a margin change", () => {
  const bat: Bat = {
    side: "right",
    direction: 1,
    startAt: 0,
    duration: 10,
    yFraction: 0.2,
    size: 12,
  };

  it("crosses the resized margin in proportion to its progress", () => {
    // Halfway across: 0.5 of the margin's span, on either the wide or the narrow right margin.
    expect(batProgress(bat, 5)).toBeCloseTo(0.5, 10);
    expect(batX(bat, WIDE_BANDS, 5)).toBeCloseTo(1130 + 0.5 * (1440 - 1130), 6);
    expect(batX(bat, NARROW_RIGHT_BANDS, 5)).toBeCloseTo(1130 + 0.5 * (1300 - 1130), 6);
  });

  it("is hidden while its margin is closed, and clamps its progress to the crossing", () => {
    expect(batX(bat, LEFT_ONLY_BANDS, 5)).toBeNull();
    expect(batProgress(bat, -1)).toBe(0);
    expect(batProgress(bat, 99)).toBe(1);
  });
});

describe("stepEmber", () => {
  const ember: Ember = {
    side: "left",
    t: 0.5,
    y: 0.5,
    speed: 100,
    sway: 4,
    phase: 0,
    radius: 1.5,
    color: 0,
  };

  it("moves the ember up the viewport", () => {
    // 100 px/s over 1 s on a 1000 px viewport is 0.1 of the height.
    const next = stepEmber(ember, 1, 1000);

    expect(next.y).toBeCloseTo(0.4, 10);
    expect(next.y).toBeLessThan(ember.y);
  });

  it("wraps an ember that leaves the top back to the bottom", () => {
    const nearTop: Ember = { ...ember, y: 0.001 };

    const next = stepEmber(nearTop, 0.1, 1000);

    expect(next.y).toBeGreaterThan(0.9);
    expect(next.y).toBeLessThan(1);
  });

  it("leaves the input ember unchanged", () => {
    const before = { ...ember };

    stepEmber(ember, 1, 1000);

    expect(ember).toEqual(before);
  });
});

describe("loopMode", () => {
  it("pauses while the document is hidden, even under reduced motion", () => {
    expect(loopMode(true, false)).toBe("pause");
    expect(loopMode(true, true)).toBe("pause");
  });

  it("draws one static frame under reduced motion while the document is shown", () => {
    expect(loopMode(false, true)).toBe("static");
  });

  it("runs otherwise", () => {
    expect(loopMode(false, false)).toBe("run");
  });
});

describe("nextPointerEase", () => {
  it("moves a value part of the way toward its target", () => {
    expect(nextPointerEase(0, 100, 0.5)).toBe(50);
    expect(nextPointerEase(0, 100, 0.12)).toBeCloseTo(12, 10);
  });

  it("never overshoots, even with a factor above 1 or repeated steps", () => {
    expect(nextPointerEase(0, 100, 5)).toBe(100);

    let value = 0;
    for (let step = 0; step < 200; step += 1) {
      const next = nextPointerEase(value, 100, 0.3);
      expect(next).toBeGreaterThanOrEqual(value);
      expect(next).toBeLessThanOrEqual(100);
      value = next;
    }
    expect(value).toBeCloseTo(100, 6);
  });
});
