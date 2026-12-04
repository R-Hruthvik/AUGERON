/**
 * Pure model for the Halloween atmosphere: seeded randomness, margin geometry, ember and bat placement, the loop mode,
 * and pointer easing. It has no DOM and no React. HalloweenAtmosphere.tsx draws these values onto the canvas. Every
 * function here returns the same output for the same input.
 *
 * Embers and bats store their place as a side (left or right margin) and a fraction of that margin. Their x is computed
 * from the margin bands at draw time. A margin that resizes, such as when the drawer opens, moves its embers and bats
 * with it, and nothing is reseeded.
 */

/** Embers that drift up through the open margins. */
export const EMBER_COUNT = 28;

/** Seed for every random choice in the atmosphere, so each load lays out the same embers and bats. */
export const ATMOSPHERE_SEED = 1968;

/** The narrowest open margin that still gets sparks, in px. A narrower gap is skipped. */
export const MIN_MARGIN_PX = 48;

/** An ember or bat keeps this many px clear of its margin's edges, so its sway stays off the sheet. */
const EDGE_INSET_PX = 6;

/** Rate of the ember sway, in radians per second. */
const SWAY_RATE_PER_S = 0.7;

const TAU = Math.PI * 2;

/** The margin on either side of the sheet. */
export type Side = "left" | "right";

/** An open margin, in px from the left edge of the viewport. `end` is exclusive. */
export interface MarginBand {
  side: Side;
  start: number;
  end: number;
}

export interface Ember {
  /** The margin this ember belongs to. It never changes, so the ember follows its margin when the margin resizes. */
  side: Side;
  /** Horizontal position inside its margin, from 0 at the inner left edge to 1 at the inner right edge. */
  t: number;
  /** Vertical position as a fraction of the viewport height: 0 is the top edge and 1 is the bottom edge. */
  y: number;
  /** Rise speed in px per second. */
  speed: number;
  /** Sway amplitude in px, applied around the ember's x while it rises. */
  sway: number;
  /** Phase offset in radians for the sway and the flicker, so no two embers move in step. */
  phase: number;
  /** Dot radius in px. */
  radius: number;
  /** 0 draws the ink colour (pumpkin ember), 1 draws the brass colour (tarnished gold). */
  color: 0 | 1;
}

/** A bat or moth silhouette that crosses one margin. Its place is the time it has been crossing, so it is relative. */
export interface Bat {
  side: Side;
  /** 1 crosses from the margin's start to its end, and -1 crosses the other way. */
  direction: 1 | -1;
  /** Time in seconds when the crossing began. */
  startAt: number;
  /** Seconds the crossing takes. */
  duration: number;
  /** Vertical position as a fraction of the viewport height. */
  yFraction: number;
  /** Wingspan in px, from the body to a wing tip. */
  size: number;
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
 * width, which the caller shortens to the left edge of an open drawer. A margin is returned only when it is at least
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
  if (left >= minBand) bands.push({ side: "left", start: 0, end: left });
  if (viewportWidth - right >= minBand) bands.push({ side: "right", start: right, end: viewportWidth });
  return bands;
}

/** The band on one side, or undefined when that margin is closed right now. */
export function bandFor(bands: readonly MarginBand[], side: Side): MarginBand | undefined {
  return bands.find((band) => band.side === side);
}

/** The range where an ember's or bat's centre may sit: the band, inset from both edges. */
function innerRun(band: MarginBand): { min: number; max: number } {
  const min = band.start + EDGE_INSET_PX;
  return { min, max: Math.max(min, band.end - EDGE_INSET_PX) };
}

/**
 * Creates `count` embers. Embers alternate between the left and right margins, so both sides always get embers, even
 * when only one margin is open at seed time. A margin that opens later already has its embers in place. The bands
 * only gate creation: an empty list returns no embers, because there is no room to draw any. The same seed always
 * gives the same embers.
 */
export function createEmbers(count: number, seed: number, bands: readonly MarginBand[]): Ember[] {
  if (bands.length === 0 || count <= 0) return [];
  const random = mulberry32(seed);
  const embers: Ember[] = [];
  for (let index = 0; index < count; index += 1) {
    embers.push({
      side: index % 2 === 0 ? "left" : "right",
      t: random(),
      y: random(),
      speed: 14 + random() * 26,
      sway: 3 + random() * 7,
      phase: random() * TAU,
      radius: 1 + random() * 1.6,
      color: random() < 0.5 ? 0 : 1,
    });
  }
  return embers;
}

/**
 * The x of an ember in px at `time`, or null when its margin is closed. The ember sits at its fraction `t` of the inner
 * run of its current band, swayed a little, and clamped so it never leaves that run.
 */
export function emberX(ember: Ember, bands: readonly MarginBand[], time: number): number | null {
  const band = bandFor(bands, ember.side);
  if (!band) return null;
  const { min, max } = innerRun(band);
  const sway = Math.sin(time * SWAY_RATE_PER_S + ember.phase) * ember.sway;
  return Math.min(Math.max(min + ember.t * (max - min) + sway, min), max);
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

/** How far a bat has crossed, from 0 at the start to 1 at the end. It is clamped to that range. */
export function batProgress(bat: Bat, time: number): number {
  if (bat.duration <= 0) return 1;
  return Math.min(Math.max((time - bat.startAt) / bat.duration, 0), 1);
}

/**
 * The x of a bat in px at `time`, or null when its margin is closed. The bat crosses its current band in proportion to its
 * progress, so a resized band moves the bat with it and its progress does not change.
 */
export function batX(bat: Bat, bands: readonly MarginBand[], time: number): number | null {
  const band = bandFor(bands, bat.side);
  if (!band) return null;
  const progress = batProgress(bat, time);
  const span = band.end - band.start;
  return bat.direction > 0 ? band.start + progress * span : band.end - progress * span;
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
