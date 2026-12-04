import type { JSX } from "react";

/*
 * Halloween-only art for the entry veil. Stateless and presentational. Every mark is an inline SVG built from path,
 * circle, ellipse, and line elements, with no external file. Strokes and fills use currentColor or a CSS class, and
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
 * A raven in woodcut silhouette, perched on the top of the orrery ring. The body is one filled shape with a rim stroke,
 * an eye, a few engraved feather hatches on the wing and tail, and two feet gripping the ring.
 */
function Raven(): JSX.Element {
  return (
    <g className="raven-orrery__bird" transform="translate(240 90) scale(1.12)">
      <path
        className="raven-orrery__body"
        d="M 56 -70 C 46 -73 40 -77 34 -79 C 22 -86 6 -80 -2 -66 C -26 -60 -42 -38 -38 -12 L -74 14 L -62 16 L -68 26 L -30 6 C -18 8 0 4 10 -4 C 20 -16 22 -32 26 -44 C 32 -52 38 -60 40 -64 C 46 -64 52 -66 56 -70 Z"
      />
      <g className="raven-orrery__hatch" fill="none" strokeLinecap="round">
        <path d="M -30 -40 C -22 -34 -16 -24 -14 -10" />
        <path d="M -22 -48 C -12 -40 -6 -28 -4 -12" />
        <path d="M -12 -54 C -2 -46 4 -34 5 -16" />
        <path d="M -34 -24 L -52 2" />
        <path d="M -30 -16 L -62 12" />
        <path d="M 4 -64 C 12 -58 16 -50 16 -42" />
      </g>
      <circle className="raven-orrery__eye" cx={30} cy={-69} r={2.1} />
      <path className="raven-orrery__beak" d="M 44 -70 C 50 -70 54 -70 56 -70 C 52 -67 48 -66 42 -65 Z" />
      <path className="raven-orrery__foot" d="M -6 0 L -6 12 M 4 -2 L 4 12 M -12 12 H 2 M -2 12 H 10" fill="none" strokeLinecap="round" />
    </g>
  );
}

/**
 * The raven on the orrery. It sits at the head of the entry hero. It is decorative, so it is hidden from assistive
 * technology, and the wordmark under it carries the name.
 */
export function RavenOrrery(): JSX.Element {
  return (
    <svg
      className="raven-orrery"
      viewBox="0 0 460 460"
      aria-hidden="true"
      focusable="false"
    >
      <Orrery />
      <Raven />
    </svg>
  );
}
