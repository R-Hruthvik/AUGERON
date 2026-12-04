import type { JSX } from "react";

/*
 * Halloween-only art for the entry veil. Stateless and presentational. Every mark is an inline SVG built from path,
 * circle, line, and g elements, with no external file and no raw colour. Strokes and fills use currentColor or a CSS
 * class, and index.css (halloween scope) sets the colour. ThresholdVeil renders both components only in halloween.
 */

/*
 * Doorway geometry, in a 1000 x 1000 box. The SVG uses preserveAspectRatio "none" so the frame fills the viewport.
 * A "slice" fit would crop the arch apex and the top corners on a 16:9 screen (about 270px off each edge at 1440 x 900).
 */
const LEFT = 60;
const RIGHT = 940;
const APEX_X = 500;
const SPRING_Y = 822;
const BOTTOM = 1000;
const SPAN = RIGHT - LEFT;
const HALF_SPAN = SPAN / 2;

/** One pointed arch side pair. Each side is an arc of radius SPAN - inset, centred on the opposite springer. */
function archPath(inset: number): string {
  const r = SPAN - inset;
  const left = LEFT + inset;
  const right = RIGHT - inset;
  const apexY = SPRING_Y - Math.sqrt(r * r - HALF_SPAN * HALF_SPAN);
  return [
    `M ${left} ${BOTTOM}`,
    `L ${left} ${SPRING_Y}`,
    `A ${r} ${r} 0 0 1 ${APEX_X} ${apexY.toFixed(1)}`,
    `A ${r} ${r} 0 0 1 ${right} ${SPRING_Y}`,
    `L ${right} ${BOTTOM}`,
  ].join(" ");
}

/** Thorns along the left side of the outer arch. Each one points into the doorway. The right side mirrors them. */
const THORN_COUNT = 5;
const THORNS = Array.from({ length: THORN_COUNT }, (_, i) => {
  // The arc runs from the springer (angle pi) to the apex (angle 4pi/3) about the right springer.
  const angle = Math.PI + ((i + 1) / (THORN_COUNT + 1)) * (Math.PI / 3);
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const px = RIGHT + SPAN * cos;
  const py = SPRING_Y + SPAN * sin;
  const inX = -cos; // unit vector from the arc toward its centre, which is the inside of the doorway
  const inY = -sin;
  const sideX = sin; // perpendicular to the inward direction
  const sideY = -cos;
  const base = 5;
  const reach = 16;
  const a = `${(px + sideX * base).toFixed(1)} ${(py + sideY * base).toFixed(1)}`;
  const b = `${(px - sideX * base).toFixed(1)} ${(py - sideY * base).toFixed(1)}`;
  const tip = `${(px + inX * reach).toFixed(1)} ${(py + inY * reach).toFixed(1)}`;
  return `M ${a} L ${tip} L ${b} Z`;
}).join(" ");

/** The corner scroll. It sits in the top-left corner and is mirrored into the other three. */
const SCROLL = "M 8 40 C 8 22 22 8 40 8 C 30 14 24 24 24 34 C 24 40 30 42 34 38";

const SPOKE_COUNT = 7;
const SPOKE_LENGTH = 150;
const WEB_RADII = [56, 98, 140] as const;

/** A cobweb in the top-left corner: spokes from the corner, and three quarter arcs crossing them. */
function Cobweb(): JSX.Element {
  const spokes = Array.from({ length: SPOKE_COUNT }, (_, i) => {
    const angle = (i / (SPOKE_COUNT - 1)) * (Math.PI / 2);
    return (
      <line
        key={`spoke-${i}`}
        x1={0}
        y1={0}
        x2={(SPOKE_LENGTH * Math.cos(angle)).toFixed(1)}
        y2={(SPOKE_LENGTH * Math.sin(angle)).toFixed(1)}
      />
    );
  });
  return (
    <g className="veil__etch">
      {spokes}
      {WEB_RADII.map((r) => (
        <path key={`web-${r}`} d={`M ${r} 0 A ${r} ${r} 0 0 1 0 ${r}`} />
      ))}
    </g>
  );
}

const CORNERS = [
  { key: "tl", transform: undefined, web: true },
  { key: "tr", transform: "translate(1000 0) scale(-1 1)", web: true },
  { key: "bl", transform: "translate(0 1000) scale(1 -1)", web: false },
  { key: "br", transform: "translate(1000 1000) scale(-1 -1)", web: false },
] as const;

/**
 * A full-viewport arched doorway: a pointed-arch hairline, a second inset hairline, thorns along the arch, a cobweb in
 * each top corner, and a scroll in each corner. It is decorative, so it is hidden from assistive technology.
 */
export function DoorwayFrame(): JSX.Element {
  return (
    <svg
      className="veil__frame"
      viewBox="0 0 1000 1000"
      preserveAspectRatio="none"
      aria-hidden="true"
      focusable="false"
    >
      <path d={archPath(0)} />
      <path d={archPath(18)} />
      <path className="veil__thorns" d={THORNS} />
      <path className="veil__thorns" d={THORNS} transform="translate(1000 0) scale(-1 1)" />
      {CORNERS.map((corner) => (
        <g key={corner.key} transform={corner.transform}>
          {corner.web ? <Cobweb /> : null}
          <path d={SCROLL} />
        </g>
      ))}
    </svg>
  );
}

/** A point on a circle of radius r at angle (radians, clockwise from twelve o'clock). */
function polar(r: number, angle: number): { x: string; y: string } {
  return { x: (r * Math.sin(angle)).toFixed(2), y: (-r * Math.cos(angle)).toFixed(2) };
}

const TICK_COUNT = 72;

/** An astrolabe: outer and inner rings, 72 ticks (every fifth tick is long), an orbiting planet, and a raven on the rim. */
export function AstrolabeCrest(): JSX.Element {
  const ticks = Array.from({ length: TICK_COUNT }, (_, i) => {
    const angle = (i / TICK_COUNT) * Math.PI * 2;
    const outer = polar(46, angle);
    const inner = polar(i % 6 === 0 ? 36 : 42, angle);
    return <line key={`tick-${i}`} x1={outer.x} y1={outer.y} x2={inner.x} y2={inner.y} />;
  });
  return (
    <svg
      className="veil__crest-art"
      viewBox="-56 -56 112 112"
      width={96}
      height={96}
      aria-hidden="true"
      focusable="false"
      fill="none"
      stroke="currentColor"
      strokeWidth={1}
    >
      <circle r={46} />
      <circle r={34} strokeWidth={0.6} />
      <g>{ticks}</g>
      <circle r={22} strokeWidth={0.6} strokeDasharray="1 3" />
      <g className="veil__orbit">
        <circle cx={0} cy={-22} r={2.6} fill="currentColor" stroke="none" />
      </g>
      <circle r={4} fill="currentColor" />
      <g fill="currentColor" stroke="none">
        <circle cx={3} cy={-52} r={4} />
        <path d="M -1 -53.5 L -13 -50 L -1 -49 Z" />
      </g>
      <path d="M 2 -48 C 6 -46 8 -42 6 -38" strokeWidth={2.2} strokeLinecap="round" />
    </svg>
  );
}
