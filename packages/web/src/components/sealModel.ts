/**
 * Presentation geometry for the crimson wax seal on halloween callouts. It is pure: it returns an SVG path string and
 * reads nothing from the document. The thread logic lives in sutureModel.ts.
 */

/** Rounds to two decimals so the path strings stay short and stable. */
function fixed(value: number): string {
  return String(Math.round(value * 100) / 100);
}

/**
 * A closed outline with `lobes` scallops around (cx, cy), for the wax seal badge. Each scallop is a quadratic curve
 * from one vertex to the next, bowed outward past the circle of radius r.
 */
export function scallopPath(cx: number, cy: number, r: number, lobes: number): string {
  const step = (Math.PI * 2) / lobes;
  const point = (angle: number, radius: number): string =>
    `${fixed(cx + radius * Math.cos(angle))} ${fixed(cy + radius * Math.sin(angle))}`;
  const parts: string[] = [];
  for (let i = 0; i < lobes; i += 1) {
    const start = i * step - Math.PI / 2;
    const control = point(start + step / 2, r * 1.35);
    const end = point(start + step, r);
    parts.push(i === 0 ? `M ${point(start, r)}` : "", `Q ${control} ${end}`);
  }
  return `${parts.filter((part) => part.length > 0).join(" ")} Z`;
}
