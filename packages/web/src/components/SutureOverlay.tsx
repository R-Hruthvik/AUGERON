import { useLayoutEffect, useState, type JSX, type RefObject } from "react";
import { suturePath, threadsVisible, type SutureThread } from "./sutureModel";

/** Width of the margin strip the threads run in, in px. It sits inside the sheet's left padding, clear of the § tags. */
export const SUTURE_STRIP_PX = 32;
/** The x of the eyelet pins and the thread's anchor line, the middle of the strip. */
const PIN_X = 12;
/** How far a taut thread sags to the left, in px. */
const BULGE_PX = 8;
const PIN_RADIUS_PX = 7;
/** Where the stitch lead from each pin ends, at the edge of the § badge column. */
const LEAD_END_X = SUTURE_STRIP_PX - 3;

/** Where each paragraph's § tag sits: its vertical centre in px from the top of the sheet, for the tags on screen. */
export interface SutureEnds {
  /** Height of the sheet in px. The overlay is this tall. */
  height: number;
  ys: ReadonlyMap<string, number>;
}

const NO_ENDS: SutureEnds = { height: 0, ys: new Map() };

/** One thread ready to draw. `hot` is true while the pointer rests on one of its ends. */
export interface DrawnSuture {
  key: string;
  ay: number;
  by: number;
  hot: boolean;
}

/**
 * Reads where the visible § tags sit. A tag counts as visible only when it is in the DOM, has a box, and lies inside the
 * scrolling body's box. View-Spec and Brief hide nodes by leaving them out of the DOM, so those ends are not measured.
 */
function measureEnds(pane: HTMLElement): SutureEnds {
  const paneBox = pane.getBoundingClientRect();
  const body = pane.querySelector<HTMLElement>(".doc-body");
  if (!body) return { height: paneBox.height, ys: new Map() };
  const bodyBox = body.getBoundingClientRect();
  const ys = new Map<string, number>();
  body.querySelectorAll<HTMLElement>("section.node[data-coord]").forEach((section) => {
    const coord = section.dataset.coord;
    const gutter = section.querySelector<HTMLElement>(":scope > .node__row .node__gutter");
    if (!coord || !gutter) return;
    const box = gutter.getBoundingClientRect();
    if (box.height === 0) return;
    if (box.top < bodyBox.top || box.bottom > bodyBox.bottom) return;
    ys.set(coord, box.top + box.height / 2 - paneBox.top);
  });
  return { height: paneBox.height, ys };
}

function sameEnds(a: SutureEnds, b: SutureEnds): boolean {
  if (a.height !== b.height || a.ys.size !== b.ys.size) return false;
  for (const [coord, y] of a.ys) {
    if (b.ys.get(coord) !== y) return false;
  }
  return true;
}

/**
 * Keeps the end positions in step with the sheet. It measures after each render that changes `trigger`, and again on
 * resize, on scroll of the body (coalesced to one frame), and whenever the sheet or its observed box changes size.
 * Pass `active` false to skip all work, for example outside halloween.
 */
export function useSutureEnds(
  paneRef: RefObject<HTMLDivElement>,
  active: boolean,
  trigger: readonly unknown[],
): SutureEnds {
  const [ends, setEnds] = useState<SutureEnds>(NO_ENDS);
  useLayoutEffect(() => {
    const pane = paneRef.current;
    if (!active || !pane) {
      setEnds((prev) => (prev === NO_ENDS ? prev : NO_ENDS));
      return;
    }
    let frame = 0;
    const update = (): void => {
      const next = measureEnds(pane);
      setEnds((prev) => (sameEnds(prev, next) ? prev : next));
    };
    const schedule = (): void => {
      if (frame !== 0) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        update();
      });
    };
    update();

    const body = pane.querySelector<HTMLElement>(".doc-body");
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
    observer?.observe(pane);
    if (body) {
      observer?.observe(body);
      body.addEventListener("scroll", schedule, { passive: true });
    }
    window.addEventListener("resize", schedule);
    return () => {
      if (frame !== 0) window.cancelAnimationFrame(frame);
      observer?.disconnect();
      body?.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
    };
    // The trigger list is a fixed set of values (the projected rows, the source-edit flag, and the brief mode), so its
    // length never changes between renders.
  }, [paneRef, active, ...trigger]);
  return ends;
}

/** The threads whose two ends are both drawn right now, in document order. */
export function drawnThreads(
  threads: readonly SutureThread[],
  ends: SutureEnds,
  hoveredCoord: string | null,
): DrawnSuture[] {
  const visible = new Set(ends.ys.keys());
  return threads
    .filter((thread) => threadsVisible(thread, visible))
    .map((thread) => ({
      key: `${thread.a}|${thread.b}`,
      ay: ends.ys.get(thread.a) ?? 0,
      by: ends.ys.get(thread.b) ?? 0,
      hot: hoveredCoord !== null && (thread.a === hoveredCoord || thread.b === hoveredCoord),
    }));
}

/** One brass eyelet pin: a halo, a gradient brass ring, a dark hole, and a crimson cap line. Decorative. */
function Eyelet({ y }: { y: number }): JSX.Element {
  return (
    <g className="suture__eyelet">
      <circle className="suture__halo" cx={PIN_X} cy={y} r={PIN_RADIUS_PX * 2.2} fill="url(#suture-halo)" />
      <circle className="suture__pin" cx={PIN_X} cy={y} r={PIN_RADIUS_PX} fill="url(#suture-brass)" />
      <circle className="suture__pin-ring" cx={PIN_X} cy={y} r={PIN_RADIUS_PX * 0.64} />
      <circle className="suture__pin-hole" cx={PIN_X} cy={y} r={PIN_RADIUS_PX * 0.4} />
      <path
        className="suture__pin-cap"
        d={`M ${PIN_X - 2.6} ${y + 0.4} Q ${PIN_X} ${y - 3} ${PIN_X + 2.6} ${y + 0.4}`}
      />
    </g>
  );
}

/**
 * The crimson suture: one taut, glowing thread per drawn pair, strung on a brass eyelet pin at each end, with a short
 * stitch lead from each pin to its § badge. It lives in the left gutter of the sheet and ignores the pointer. It draws
 * only in halloween, and the caller mounts it only when a pair is drawn. Each thread draws itself in on mount.
 */
export function SutureOverlay({ height, threads }: { height: number; threads: readonly DrawnSuture[] }): JSX.Element | null {
  if (threads.length === 0) return null;
  return (
    <svg className="suture" width={SUTURE_STRIP_PX} height={height} aria-hidden="true" focusable="false">
      <defs>
        <radialGradient id="suture-brass" cx="34%" cy="28%" r="85%">
          <stop offset="0" className="suture__stop suture__stop--hi" />
          <stop offset="0.35" className="suture__stop suture__stop--mid" />
          <stop offset="1" className="suture__stop suture__stop--lo" />
        </radialGradient>
        <radialGradient id="suture-halo">
          <stop offset="0" className="suture__stop suture__stop--glow" />
          <stop offset="1" className="suture__stop suture__stop--clear" />
        </radialGradient>
      </defs>
      {threads.map((thread) => {
        const d = suturePath(PIN_X, thread.ay, PIN_X, thread.by, BULGE_PX);
        return (
          <g key={thread.key} className={thread.hot ? "suture__group suture--pulse" : "suture__group"}>
            <path className="suture__glow" d={d} pathLength={1} />
            <path className="suture__shade" d={d} pathLength={1} />
            <path className="suture__thread" d={d} pathLength={1} />
            <path className="suture__core" d={d} pathLength={1} />
            <path className="suture__fibre" d={d} />
            {[thread.ay, thread.by].map((y) => (
              <path key={`lead-${y}`} className="suture__lead" d={`M ${PIN_X} ${y} H ${LEAD_END_X}`} />
            ))}
            <Eyelet y={thread.ay} />
            <Eyelet y={thread.by} />
          </g>
        );
      })}
    </svg>
  );
}
