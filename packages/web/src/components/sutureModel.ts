import { flattenNodes, type DocumentTree } from "@augeron/core";

/**
 * Presentation model for the crimson suture threads and the wax seal outline. The pairs come from CONTRADICTION flags
 * that Spec.Audit already wrote with a relatedCoordinate. This module reads those flags and runs no analysis.
 */

/** One conflicting pair of paragraphs. `a` comes before `b` in document order. */
export interface SutureThread {
  a: string;
  b: string;
}

/**
 * One thread per conflicting pair. Core writes the flag on both paragraphs, so each pair shows up twice, and a
 * flag whose relatedCoordinate names no node in the tree is dropped. Threads are sorted by document order.
 */
export function sutureThreads(tree: DocumentTree): SutureThread[] {
  const nodes = flattenNodes(tree);
  const orderOf = new Map<string, number>();
  nodes.forEach((node, index) => orderOf.set(node.coordinate, index));

  const seen = new Set<string>();
  const threads: Array<{ first: number; second: number; thread: SutureThread }> = [];
  for (const node of nodes) {
    for (const flag of node.flags) {
      if (flag.type !== "CONTRADICTION" || flag.relatedCoordinate === undefined) continue;
      const own = orderOf.get(node.coordinate);
      const other = orderOf.get(flag.relatedCoordinate);
      if (own === undefined || other === undefined || own === other) continue;
      const first = Math.min(own, other);
      const second = Math.max(own, other);
      const key = `${first}|${second}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const thread: SutureThread =
        own < other
          ? { a: node.coordinate, b: flag.relatedCoordinate }
          : { a: flag.relatedCoordinate, b: node.coordinate };
      threads.push({ first, second, thread });
    }
  }
  threads.sort((x, y) => x.first - y.first || x.second - y.second);
  return threads.map((entry) => entry.thread);
}

/** True only when both ends of the thread are in the set of coordinates the sheet currently draws. */
export function threadsVisible(thread: SutureThread, visibleCoords: ReadonlySet<string>): boolean {
  return visibleCoords.has(thread.a) && visibleCoords.has(thread.b);
}

/** Rounds to two decimals so the path strings stay short and stable. */
function fixed(value: number): string {
  return String(Math.round(value * 100) / 100);
}

/**
 * A cubic Bezier from (ax, ay) to (bx, by). Both control points sit `bulge` px to the left of the ends, so a taut
 * thread sags a few pixels into the margin between its eyelets.
 */
export function suturePath(ax: number, ay: number, bx: number, by: number, bulge: number): string {
  const dy = by - ay;
  return `M ${fixed(ax)} ${fixed(ay)} C ${fixed(ax - bulge)} ${fixed(ay + dy / 3)}, ${fixed(bx - bulge)} ${fixed(by - dy / 3)}, ${fixed(bx)} ${fixed(by)}`;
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
