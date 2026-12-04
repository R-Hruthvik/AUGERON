import { useEffect, useRef, type JSX } from "react";
import { useShell } from "../state/shellStore";
import { useWorkbench } from "../state/useWorkbenchStore";
import {
  ATMOSPHERE_SEED,
  EMBER_COUNT,
  MIN_MARGIN_PX,
  bandFor,
  batProgress,
  batX,
  createEmbers,
  emberX,
  loopMode,
  marginBands,
  mulberry32,
  nextPointerEase,
  stepEmber,
  type Bat,
  type Ember,
  type LoopMode,
  type MarginBand,
} from "./atmosphereModel";
import { prefersReducedMotion } from "./motion";

/** Canvas pixels per CSS pixel are capped at 2, so a dense screen does not draw four times the pixels. */
const MAX_DPR = 2;
/** A long stall, such as a background tab, advances the animation by at most this many seconds. */
const MAX_STEP_S = 0.1;
/** The share of the remaining pointer distance covered each frame. */
const POINTER_EASE = 0.12;
/** The sheet and drawer rectangles are measured at most this often, in ms, while the loop runs. */
const MEASURE_MS = 500;
/** The drawer's slide. Matches --dur-slow in styles/tokens.css, so the margins are measured once it has settled. */
const DRAWER_SLIDE_MS = 280;
/** Opacity of the bat and moth silhouettes. They are faint so they never compete with the sheet. */
const BAT_ALPHA = 0.35;
const EMBER_ALPHA = 0.85;
/** The glow behind each ember: one pre-rendered sprite, HALO_PX square, with a 2px core and a 10px blur. */
const HALO_PX = 40;
const HALO_CORE_PX = 2;
const HALO_BLUR_PX = 10;
/** Bats cross the margins with a gap between crossings, in seconds. */
const BAT_GAP_S = 14;
const BAT_GAP_JITTER_S = 16;
const BAT_CROSS_MIN_S = 6;
const BAT_CROSS_JITTER_S = 4;
/** Spacing of the mist outline, in px. Smaller is smoother and costs more per frame. */
const MIST_STEP_PX = 12;
const TAU = Math.PI * 2;

interface MistLayer {
  base: number;
  amp: number;
  speed: number;
  phase: number;
  alpha: number;
}

/** Three layers of mist along the bottom quarter. Each layer rolls at its own pace. */
const MIST_LAYERS: readonly MistLayer[] = [
  { base: 0.8, amp: 14, speed: 0.2, phase: 0, alpha: 0.1 },
  { base: 0.87, amp: 18, speed: 0.14, phase: 2.1, alpha: 0.07 },
  { base: 0.93, amp: 10, speed: 0.09, phase: 4.2, alpha: 0.05 },
];

interface AtmosphereColors {
  ink: string;
  brass: string;
  lead: string;
  mark: string;
}

/**
 * The colours come from the design tokens, read once at mount. Canvas does not read var(), so the token value itself is
 * the paint. An empty read falls back to the token name, which canvas ignores, so no literal colour is written here.
 */
function readColors(): AtmosphereColors {
  const css = getComputedStyle(document.documentElement);
  const read = (name: string): string => css.getPropertyValue(name).trim() || name;
  return { ink: read("--ink"), brass: read("--brass"), lead: read("--lead"), mark: read("--mark") };
}

/**
 * One glow sprite, drawn once at mount. It is a small dot with a blur, rendered on an offscreen canvas at the screen's
 * pixel density. The blur is set here, once, instead of on every ember every frame. Each ember then draws this sprite
 * with drawImage. The blur stays in device pixels, as canvas shadows always do, so the glow matches the earlier look.
 */
function buildHalo(color: string, dpr: number): HTMLCanvasElement {
  const sprite = document.createElement("canvas");
  const pixels = Math.ceil(HALO_PX * dpr);
  sprite.width = pixels;
  sprite.height = pixels;
  const ctx = sprite.getContext("2d");
  if (!ctx) return sprite;
  ctx.scale(dpr, dpr);
  ctx.shadowColor = color;
  ctx.shadowBlur = HALO_BLUR_PX;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(HALO_PX / 2, HALO_PX / 2, HALO_CORE_PX, 0, TAU);
  ctx.fill();
  return sprite;
}

/** The open horizontal run beside the sheet: the sheet's own columns, widened to every visible element. */
function sheetSpan(): { left: number; right: number } | null {
  const sheet = document.querySelector(".stage__manuscript")?.getBoundingClientRect();
  if (!sheet) return null;
  let left = sheet.left;
  let right = sheet.right;
  const split = document.querySelector(".split-pane")?.getBoundingClientRect();
  if (split) {
    left = Math.min(left, split.left);
    right = Math.max(right, split.right);
  }
  return { left, right };
}

/** The usable width. An open drawer ends the right-hand margin at its left edge, so sparks never draw under it. */
function usableWidth(viewportWidth: number): number {
  const drawer = document.querySelector(".right-drawer--open")?.getBoundingClientRect();
  return drawer ? Math.min(viewportWidth, drawer.left) : viewportWidth;
}

/** A bat silhouette: two scalloped wings and a body. `flap` raises and lowers the wing tips. */
function traceBat(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, flap: number): void {
  for (const side of [-1, 1] as const) {
    const wingTipY = y - size * (0.2 + flap);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + side * size * 0.5, y - size * (0.6 + flap), x + side * size, wingTipY);
    ctx.quadraticCurveTo(x + side * size * 0.8, y + size * 0.1, x + side * size * 0.6, y + size * 0.2);
    ctx.quadraticCurveTo(x + side * size * 0.45, y + size * 0.05, x + side * size * 0.3, y + size * 0.3);
    ctx.quadraticCurveTo(x + side * size * 0.1, y + size * 0.15, x, y + size * 0.1);
    ctx.closePath();
    ctx.fill();
  }
  ctx.beginPath();
  ctx.ellipse(x, y, size * 0.12, size * 0.28, 0, 0, TAU);
  ctx.fill();
}

/** The gothic corner: a pointed arch with an inner arch and two thorns. Drawn twice, once mirrored by CSS. */
function Flourish({ side }: { side: "left" | "right" }): JSX.Element {
  return (
    <svg
      className={`crypt-atmosphere__flourish crypt-atmosphere__flourish--${side}`}
      viewBox="0 0 120 240"
      aria-hidden="true"
    >
      <path d="M6 236 V104 C6 52 36 22 62 8 C88 22 114 52 114 104 V124" />
      <path d="M16 236 V108 C16 60 40 34 62 22 C84 34 104 60 104 108 V124" />
      <path d="M118 150 C124 140 108 136 104 146" />
      <path className="crypt-atmosphere__thorn" d="M6 176 L-1 166 L11 172 Z" />
      <path className="crypt-atmosphere__thorn" d="M6 196 L-2 206 L12 200 Z" />
    </svg>
  );
}

/**
 * The Halloween ambient layer behind the manuscript. It is mounted only in the halloween theme, so light and dark have
 * no atmosphere markup and no loop. It is inert to the pointer and hidden from assistive technology. The canvas draws
 * the mist, the embers, and the bats, and the pointer moves the lantern spotlight through two custom properties. Every
 * loop stops while the document is hidden. Under reduced motion it draws one static frame and does not loop.
 */
export function HalloweenAtmosphere(): JSX.Element {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const resyncRef = useRef<(() => void) | null>(null);
  const drawer = useShell((s) => s.drawer);
  const pinned = useShell((s) => s.pinned);
  const splitCoord = useWorkbench((s) => s.splitCoord);

  useEffect(() => {
    const root = rootRef.current;
    const canvas = canvasRef.current;
    if (!root || !canvas) return;
    const context = canvas.getContext("2d");
    if (!context) return;
    const ctx = context;
    const colors = readColors();
    const halo = buildHalo(colors.ink, Math.min(window.devicePixelRatio || 1, MAX_DPR));
    const random = mulberry32(ATMOSPHERE_SEED);
    const reducedQuery = window.matchMedia("(prefers-reduced-motion: reduce)");

    let width = 0;
    let height = 0;
    let bands: MarginBand[] = [];
    let bandsKey = "";
    let embers: Ember[] = [];
    let bat: Bat | null = null;
    let nextBatAt = 6;
    let time = 0;
    let lastFrame = 0;
    let lastMeasure = Number.NEGATIVE_INFINITY;
    let rafId = 0;
    let tracking = false;
    let pointerSeen = false;
    const pointer = { x: 0, y: 0 };
    const spot = { x: 0, y: 0 };

    const centre = (): void => {
      pointer.x = width / 2;
      pointer.y = height / 2;
    };

    const resizeCanvas = (): void => {
      width = window.innerWidth;
      height = window.innerHeight;
      const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
      canvas.width = Math.max(1, Math.round(width * dpr));
      canvas.height = Math.max(1, Math.round(height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const measureBands = (): void => {
      const span = sheetSpan();
      const next = span ? marginBands(usableWidth(width), span.left, span.right, MIN_MARGIN_PX) : [];
      const key = next.map((band) => `${band.side}:${band.start}:${band.end}`).join("|");
      if (key === bandsKey) return;
      bandsKey = key;
      // Embers are seeded only when the margins appear from nothing, and cleared when none is left. Any other change,
      // such as a drawer opening and narrowing the right margin, only moves the existing embers and bats. They keep
      // their side and their place in it, so nothing is reseeded and nothing jumps.
      if (next.length === 0) embers = [];
      else if (bands.length === 0) embers = createEmbers(EMBER_COUNT, ATMOSPHERE_SEED, next);
      bands = next;
    };

    const writeSpot = (): void => {
      root.style.setProperty("--mx", `${spot.x.toFixed(1)}px`);
      root.style.setProperty("--my", `${spot.y.toFixed(1)}px`);
    };

    const onPointer = (event: PointerEvent): void => {
      pointer.x = event.clientX;
      pointer.y = event.clientY;
      pointerSeen = true;
    };

    const setTracking = (on: boolean): void => {
      if (on === tracking) return;
      tracking = on;
      if (on) window.addEventListener("pointermove", onPointer);
      else window.removeEventListener("pointermove", onPointer);
    };

    const spawnBat = (): Bat | null => {
      const band = bands[Math.floor(random() * bands.length)];
      if (!band) return null;
      return {
        side: band.side,
        startAt: time,
        duration: BAT_CROSS_MIN_S + random() * BAT_CROSS_JITTER_S,
        yFraction: 0.06 + random() * 0.22,
        size: 10 + random() * 6,
        direction: random() < 0.5 ? 1 : -1,
      };
    };

    const step = (dt: number): void => {
      time += dt;
      embers = embers.map((ember) => stepEmber(ember, dt, height));
      if (bat === null) {
        if (time >= nextBatAt && bands.length > 0) bat = spawnBat();
      } else if (time - bat.startAt >= bat.duration) {
        bat = null;
        nextBatAt = time + BAT_GAP_S + random() * BAT_GAP_JITTER_S;
      }
      spot.x = nextPointerEase(spot.x, pointer.x, POINTER_EASE);
      spot.y = nextPointerEase(spot.y, pointer.y, POINTER_EASE);
    };

    const drawMist = (): void => {
      ctx.fillStyle = colors.lead;
      for (const layer of MIST_LAYERS) {
        ctx.globalAlpha = layer.alpha;
        ctx.beginPath();
        ctx.moveTo(0, height);
        for (let x = 0; x <= width; x += MIST_STEP_PX) {
          const crest =
            Math.sin(x * 0.006 + time * layer.speed + layer.phase) +
            0.5 * Math.sin(x * 0.017 - time * layer.speed * 1.7);
          ctx.lineTo(x, height * layer.base - layer.amp * crest);
        }
        ctx.lineTo(width, height);
        ctx.closePath();
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    };

    const drawEmbers = (): void => {
      if (embers.length === 0) return;
      for (const ember of embers) {
        // An ember whose margin is closed right now is skipped. It keeps its place and returns with the margin.
        const x = emberX(ember, bands, time);
        if (x === null) continue;
        const y = ember.y * height;
        // Fade in near the bottom and out near the top, so a wrapping spark never pops into view.
        const fade = Math.min(1, ember.y / 0.15, (1 - ember.y) / 0.15);
        const flicker = 0.65 + 0.35 * Math.sin(time * 2.3 + ember.phase * 1.7);
        ctx.globalAlpha = Math.max(0, fade) * flicker * EMBER_ALPHA;
        ctx.drawImage(halo, x - HALO_PX / 2, y - HALO_PX / 2, HALO_PX, HALO_PX);
        ctx.fillStyle = ember.color === 0 ? colors.ink : colors.brass;
        ctx.beginPath();
        ctx.arc(x, y, ember.radius, 0, TAU);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    };

    const drawBat = (): void => {
      if (bat === null) return;
      const band = bandFor(bands, bat.side);
      const x = batX(bat, bands, time);
      if (!band || x === null) return;
      const progress = batProgress(bat, time);
      ctx.save();
      // The clip keeps the silhouette inside its margin, so it never crosses the sheet.
      ctx.beginPath();
      ctx.rect(band.start, 0, band.end - band.start, height);
      ctx.clip();
      ctx.globalAlpha = BAT_ALPHA * Math.sin(progress * Math.PI);
      ctx.fillStyle = colors.mark;
      traceBat(ctx, x, bat.yFraction * height, bat.size, Math.sin(time * 7) * 0.25);
      ctx.restore();
    };

    const draw = (): void => {
      ctx.clearRect(0, 0, width, height);
      drawMist();
      drawEmbers();
      drawBat();
      writeSpot();
    };

    const frame = (now: number): void => {
      rafId = 0;
      const reduced = prefersReducedMotion();
      const mode: LoopMode = loopMode(document.hidden, reduced);
      if (mode !== "run") {
        refresh();
        return;
      }
      const dt = lastFrame === 0 ? 0 : Math.min((now - lastFrame) / 1000, MAX_STEP_S);
      lastFrame = now;
      if (now - lastMeasure >= MEASURE_MS) {
        lastMeasure = now;
        measureBands();
      }
      step(dt);
      draw();
      rafId = window.requestAnimationFrame(frame);
    };

    const start = (): void => {
      if (rafId !== 0) return;
      lastFrame = 0;
      rafId = window.requestAnimationFrame(frame);
    };

    const stop = (): void => {
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
      rafId = 0;
    };

    /** Brings the loop in line with the document and the reduced-motion setting. Also runs on every media change. */
    function refresh(): void {
      const reduced = prefersReducedMotion();
      const mode = loopMode(document.hidden, reduced);
      setTracking(!reduced);
      if (mode === "run") {
        start();
        return;
      }
      stop();
      if (mode === "static") {
        // Reduced motion does not follow the pointer. The spot rests at the centre, and one frame is drawn.
        centre();
        spot.x = pointer.x;
        spot.y = pointer.y;
        draw();
      }
    }

    const onResize = (): void => {
      resizeCanvas();
      if (!pointerSeen) centre();
      measureBands();
      refresh();
    };

    resizeCanvas();
    centre();
    spot.x = pointer.x;
    spot.y = pointer.y;
    measureBands();
    refresh();

    resyncRef.current = (): void => {
      measureBands();
      refresh();
    };
    window.addEventListener("resize", onResize);
    document.addEventListener("visibilitychange", refresh);
    reducedQuery.addEventListener("change", refresh);

    return () => {
      stop();
      setTracking(false);
      resyncRef.current = null;
      window.removeEventListener("resize", onResize);
      document.removeEventListener("visibilitychange", refresh);
      reducedQuery.removeEventListener("change", refresh);
    };
  }, []);

  // A drawer or a split opened or closed changes the margins. The effect re-measures them now, and again once the drawer's
  // slide has settled, because the drawer's rectangle is still moving during the slide. The cleanup clears the timer.
  useEffect(() => {
    resyncRef.current?.();
    const settled = window.setTimeout(() => resyncRef.current?.(), DRAWER_SLIDE_MS);
    return () => window.clearTimeout(settled);
  }, [drawer, pinned, splitCoord]);

  return (
    <div ref={rootRef} className="crypt-atmosphere" aria-hidden="true">
      <canvas ref={canvasRef} className="crypt-atmosphere__canvas" />
      <Flourish side="left" />
      <Flourish side="right" />
      <span className="crypt-atmosphere__rune crypt-atmosphere__rune--nls">1968 NLS §</span>
      <span className="crypt-atmosphere__rune crypt-atmosphere__rune--oberon">1987 OBERON</span>
      <div className="crypt-atmosphere__spot" />
      <div className="crypt-atmosphere__vignette" />
    </div>
  );
}
