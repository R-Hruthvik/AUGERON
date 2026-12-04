/**
 * Pure model for the Halloween atmosphere: seeded randomness, ember and margin geometry, the loop mode, and pointer
 * easing. It has no DOM and no React. HalloweenAtmosphere.tsx draws these values onto the canvas and into CSS custom
 * properties. Every function here returns the same output for the same input.
 */

/** Embers that drift up through the open margins. */
export const EMBER_COUNT = 28;

/** Seed for every random choice in the atmosphere, so each load lays out the same embers and bats. */
export const ATMOSPHERE_SEED = 1968;

/** The narrowest open margin that still gets sparks, in px. A narrower gap is skipped. */
export const MIN_MARGIN_PX = 48;

/** An ember keeps this many px clear of its margin band's edges, so its sway stays off the sheet. */
const EDGE_INSET_PX = 6;

const TAU = Math.PI * 2;

/** A horizontal run of open space, in px from the left edge of the viewport. `end` is exclusive. */
export interface MarginBand {
  start: number;
  end: number;
}

export interface Ember {
  /** Horizontal centre in px, inside `minX` to `maxX`. */
  x: number;
  /** Vertical position as a fraction of the viewport height: 0 is the top edge and 1 is the bottom edge. */
  y: number;
  /** Rise speed in px per second. */
  speed: number;
  /** Sway amplitude in px, applied around `x` while the ember rises. */
  sway: number;
  /** Phase offset in radians for the sway and the flicker, so no two embers move in step. */
  phase: number;
  /** Dot radius in px. */
  radius: number;
  /** 0 draws the ink colour (pumpkin ember), 1 draws the brass colour (tarnished gold). */
  color: 0 | 1;
  /** Left edge of the margin band this ember belongs to. */
  minX: number;
  /** Right edge of the margin band this ember belongs to. */
  maxX: number;
}

/** `run` animates, `pause` stops until the tab is shown, and `static` draws one frame and stops. */
export type LoopMode = "run" | "pause" | "static";

/**
 * A 32-bit seeded generator (mulberry32). It returns a function that yields floats in [0, 1). The same seed always
 * gives the same sequence.
 */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * The open margins left and right of the sheet. The sheet spans `sheetLeft` to `sheetRight`. `viewportWidth` is the usable
 * width, which the caller shortens to the left edge of an open drawer. A band is returned only when it is at least
 * `minBand` wide. When neither margin qualifies, the result is empty and no sparks draw.
 */
export function marginBands(
  viewportWidth: number,
  sheetLeft: number,
  sheetRight: number,
  minBand: number,
): MarginBand[] {
  const left = Math.min(Math.max(sheetLeft, 0), viewportWidth);
  const right = Math.min(Math.max(sheetRight, 0), viewportWidth);
  const bands: MarginBand[] = [];
  if (left >= minBand) bands.push({ start: 0, end: left });
  if (viewportWidth - right >= minBand) bands.push({ start: right, end: viewportWidth });
  return bands;
}

/**
 * Creates `count` embers spread across the bands in turn (left, right, left, and so on). Every ember's x falls inside
 * its own band, inset by a few px at each edge. The same seed always gives the same embers. Returns an empty array when
 * there is no band to draw in.
 */
export function createEmbers(count: number, seed: number, bands: readonly MarginBand[]): Ember[] {
  if (bands.length === 0 || count <= 0) return [];
  const random = mulberry32(seed);
  const embers: Ember[] = [];
  for (let index = 0; index < count; index += 1) {
    const band = bands[index % bands.length];
    if (!band) continue;
    const minX = band.start + EDGE_INSET_PX;
    const maxX = band.end - EDGE_INSET_PX;
    embers.push({
      x: minX + random() * (maxX - minX),
      y: random(),
      speed: 14 + random() * 26,
      sway: 3 + random() * 7,
      phase: random() * TAU,
      radius: 1 + random() * 1.6,
      color: random() < 0.5 ? 0 : 1,
      minX,
      maxX,
    });
  }
  return embers;
}

/**
 * Moves an ember up by its speed over `dt` seconds. An ember that leaves the top edge reappears at the bottom, so the
 * sparks never run out. The returned ember is a new object, and the input is not changed.
 */
export function stepEmber(ember: Ember, dt: number, viewportHeight: number): Ember {
  if (viewportHeight <= 0) return ember;
  const lifted = ember.y - (ember.speed * dt) / viewportHeight;
  return { ...ember, y: lifted - Math.floor(lifted) };
}

/**
 * Picks how the canvas loop runs. A hidden document pauses the loop, and it takes priority. Reduced motion draws one
 * static frame. Otherwise the loop runs.
 */
export function loopMode(hidden: boolean, reduced: boolean): LoopMode {
  if (hidden) return "pause";
  if (reduced) return "static";
  return "run";
}

/**
 * Moves `current` a fraction `factor` of the way to `target`. The fraction is clamped to [0, 1], so the value
 * approaches the target and never passes it.
 */
export function nextPointerEase(current: number, target: number, factor: number): number {
  const clamped = Math.min(Math.max(factor, 0), 1);
  return current + (target - current) * clamped;
}
