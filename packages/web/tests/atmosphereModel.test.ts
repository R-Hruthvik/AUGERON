import { describe, expect, it } from "vitest";
import {
  ATMOSPHERE_SEED,
  EMBER_COUNT,
  MIN_MARGIN_PX,
  createEmbers,
  loopMode,
  marginBands,
  nextPointerEase,
  stepEmber,
  type Ember,
} from "../src/components/atmosphereModel";

/** A 1440px viewport with a centred sheet of 820px: 310px open on each side. */
const WIDE_BANDS = marginBands(1440, 310, 1130, MIN_MARGIN_PX);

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

  it("places every ember x inside one of the margin bands, clear of the sheet", () => {
    const embers = createEmbers(EMBER_COUNT, ATMOSPHERE_SEED, WIDE_BANDS);

    for (const ember of embers) {
      const band = WIDE_BANDS.find((candidate) => ember.x >= candidate.start && ember.x <= candidate.end);
      expect(band, `ember at x=${ember.x} sits outside every margin band`).toBeDefined();
      expect(ember.minX).toBeGreaterThanOrEqual(band?.start ?? Number.POSITIVE_INFINITY);
      expect(ember.maxX).toBeLessThanOrEqual(band?.end ?? Number.NEGATIVE_INFINITY);
      expect(ember.x).toBeGreaterThanOrEqual(ember.minX);
      expect(ember.x).toBeLessThanOrEqual(ember.maxX);
    }
  });

  it("returns no embers when there is no margin band", () => {
    expect(createEmbers(EMBER_COUNT, ATMOSPHERE_SEED, [])).toEqual([]);
  });
});

describe("marginBands", () => {
  it("returns the open left and right ranges outside the sheet", () => {
    expect(marginBands(1440, 310, 1130, MIN_MARGIN_PX)).toEqual([
      { start: 0, end: 310 },
      { start: 1130, end: 1440 },
    ]);
  });

  it("returns an empty list when both margins are narrower than minBand", () => {
    expect(marginBands(900, 30, 870, 48)).toEqual([]);
  });

  it("keeps only the margin that is wide enough", () => {
    expect(marginBands(1000, 20, 900, 48)).toEqual([{ start: 900, end: 1000 }]);
  });
});

describe("stepEmber", () => {
  const ember: Ember = {
    x: 100,
    y: 0.5,
    speed: 100,
    sway: 4,
    phase: 0,
    radius: 1.5,
    color: 0,
    minX: 94,
    maxX: 106,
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
