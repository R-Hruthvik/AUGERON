import { useEffect, useRef, type JSX } from "react";
import { prefersReducedMotion } from "./motion";

/*
 * Halloween-only art for the entry veil. Stateless and presentational. Every mark is an inline SVG built from path,
 * circle, ellipse, and line elements. Strokes and fills use currentColor or a CSS class, and
 * index.css (halloween scope) sets the colour. The orrery rings follow the engraved celestial dial of the umbra
 * reference: a hairline ring, a dotted ring, a tilted orbit, cardinal ticks, and a compass star.
 */

const TAU = Math.PI * 2;

/** A point on a circle of radius r about (cx, cy), at an angle in radians clockwise from twelve o'clock. */
function polar(cx: number, cy: number, r: number, angle: number): { x: string; y: string } {
  return { x: (cx + r * Math.sin(angle)).toFixed(2), y: (cy - r * Math.cos(angle)).toFixed(2) };
}

const CX = 230;
const CY = 270;
const TICKS = 60;

/** The orrery: rings, tick marks, a tilted orbit with two planets, and a compass star at the hub. */
function Orrery(): JSX.Element {
  const ticks = Array.from({ length: TICKS }, (_, i) => {
    const angle = (i / TICKS) * TAU;
    const long = i % 5 === 0;
    const a = polar(CX, CY, 171, angle);
    const b = polar(CX, CY, long ? 158 : 164, angle);
    return <line key={`tick-${i}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} strokeWidth={long ? 0.9 : 0.5} />;
  });
  return (
    <g className="raven-orrery__rings" fill="none" stroke="currentColor">
      <circle cx={CX} cy={CY} r={171} strokeWidth={0.9} />
      <circle cx={CX} cy={CY} r={180} strokeWidth={0.5} strokeDasharray="1 13" />
      <circle cx={CX} cy={CY} r={134} strokeWidth={0.45} />
      <circle cx={CX} cy={CY} r={96} strokeWidth={0.45} strokeDasharray="2 5" />
      <g>{ticks}</g>
      <g className="raven-orrery__orbit">
        <ellipse cx={CX} cy={CY} rx={210} ry={88} transform={`rotate(-29 ${CX} ${CY})`} strokeWidth={0.55} />
        <circle cx={79} cy={192} r={3.2} fill="currentColor" stroke="none" />
        <circle cx={377} cy={365} r={2.6} fill="currentColor" stroke="none" />
      </g>
      <path d={`M${CX} 100V ${CY - 150}M${CX} ${CY + 150}V440M60 ${CY}H80M380 ${CY}H400`} strokeWidth={0.7} />
      <g transform={`translate(${CX} ${CY})`} strokeWidth={0.6}>
        <path d="M0 -62L9 -9L62 0L9 9L0 62L-9 9L-62 0L-9 -9Z" />
        <path d="M0 -96V96M-96 0H96M-68 -68L68 68M68 -68L-68 68" strokeWidth={0.4} />
        <circle r={12} />
        <circle r={4} fill="currentColor" stroke="none" />
      </g>
    </g>
  );
}

/**
 * The raven woodcut (public/art/raven-woodcut.svg) centred on the engraved orrery rings. It is decorative, so it is hidden
 * from assistive technology, and the wordmark under it carries the name. The image is a same-origin file, so the CSP
 * (img-src 'self') allows it.
 */
export function RavenOrrery(): JSX.Element {
  return (
    <div className="raven-stage" aria-hidden="true">
      <svg className="raven-orrery" viewBox="0 0 460 460" focusable="false">
        <Orrery />
      </svg>
      <img className="raven-woodcut" src="/art/raven-woodcut.svg" alt="" width={90} height={135} decoding="async" />
    </div>
  );
}

/** A corner scroll with a briar curl and two thorns, drawn in the top-left and mirrored into the other three corners. */
const FILIGREE =
  "M 4 150 C 4 70 30 30 90 8 M 14 150 C 14 84 38 44 92 22 M 90 8 C 70 14 62 28 66 40 C 70 50 82 50 86 42 M 4 100 L 18 94 L 6 88 Z M 30 52 L 44 52 L 36 40 Z M 60 22 L 70 32 L 74 18 Z";

const FILIGREE_CORNERS = [
  { key: "tl", transform: undefined },
  { key: "tr", transform: "translate(1000 0) scale(-1 1)" },
  { key: "bl", transform: "translate(0 1000) scale(1 -1)" },
  { key: "br", transform: "translate(1000 1000) scale(-1 -1)" },
] as const;

/** Gothic corner filigree for the entry veil. Four brass hairline scrolls, one per corner. Decorative. */
export function VeilFiligree(): JSX.Element {
  return (
    <svg className="veil__filigree" viewBox="0 0 1000 1000" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">
      {FILIGREE_CORNERS.map((corner) => (
        <g key={corner.key} transform={corner.transform}>
          <path d={FILIGREE} />
        </g>
      ))}
    </svg>
  );
}

const DUST_COUNT = 46;

interface Mote {
  x: number;
  y: number;
  r: number;
  vy: number;
  vx: number;
  phase: number;
  warm: boolean;
}

/** A tiny seeded generator, so the motes lay out the same on every load. */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Drifting dust and embers for the entry veil. One canvas fills the viewport. Motes rise slowly through the lamp's pool.
 * The loop stops while the tab is hidden, and under reduced motion it draws one still frame. No network, no external file.
 */
export function VeilDust(): JSX.Element {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const canvas = ref.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    const ctx = context;
    const css = getComputedStyle(document.documentElement);
    const brass = css.getPropertyValue("--brass").trim() || "gold";
    const ink = css.getPropertyValue("--ink").trim() || "orange";
    const random = seeded(1987);
    let width = 0;
    let height = 0;
    let raf = 0;
    let last = 0;
    const motes: Mote[] = Array.from({ length: DUST_COUNT }, () => ({
      x: random(),
      y: random(),
      r: 0.6 + random() * 1.6,
      vy: 0.012 + random() * 0.03,
      vx: (random() - 0.5) * 0.006,
      phase: random() * Math.PI * 2,
      warm: random() < 0.35,
    }));

    const resize = (): void => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const draw = (time: number): void => {
      ctx.clearRect(0, 0, width, height);
      for (const mote of motes) {
        // Motes brighten near the lamp's pool: the horizontal centre, upper half.
        const pool = Math.max(0, 1 - Math.hypot(mote.x - 0.5, (mote.y - 0.3) * 0.8) * 1.6);
        const twinkle = 0.6 + 0.4 * Math.sin(time * 1.6 + mote.phase);
        ctx.globalAlpha = Math.min(1, (0.12 + pool * 0.7) * twinkle);
        ctx.fillStyle = mote.warm ? ink : brass;
        ctx.beginPath();
        ctx.arc(mote.x * width, mote.y * height, mote.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    };

    const frame = (now: number): void => {
      raf = 0;
      const dt = last === 0 ? 0 : Math.min((now - last) / 1000, 0.1);
      last = now;
      for (const mote of motes) {
        mote.y -= mote.vy * dt;
        mote.x += mote.vx * dt;
        if (mote.y < -0.02) {
          mote.y = 1.02;
          mote.x = random();
        }
      }
      draw(now / 1000);
      if (!document.hidden) raf = window.requestAnimationFrame(frame);
    };

    const refresh = (): void => {
      if (raf !== 0) {
        window.cancelAnimationFrame(raf);
        raf = 0;
      }
      last = 0;
      if (prefersReducedMotion()) draw(0);
      else if (!document.hidden) raf = window.requestAnimationFrame(frame);
    };

    resize();
    refresh();
    const onResize = (): void => {
      resize();
      refresh();
    };
    window.addEventListener("resize", onResize);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      if (raf !== 0) window.cancelAnimationFrame(raf);
      window.removeEventListener("resize", onResize);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);
  return <canvas ref={ref} className="veil__dust" aria-hidden="true" />;
}
