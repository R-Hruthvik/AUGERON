import { useLayoutEffect, useState, type JSX, type RefObject } from "react";
import { suturePath, threadsVisible, type SutureThread } from "./sutureModel";

/** Width of the margin strip the threads run in, in px. It sits inside the sheet's left padding, clear of the § tags. */
export const SUTURE_STRIP_PX = 24;
/** The x of the eyelet pins and the thread's anchor line, the middle of the strip. */
const PIN_X = SUTURE_STRIP_PX / 2;
/** How far a taut thread sags to the left, in px. */
const BULGE_PX = 10;
const PIN_RADIUS_PX = 3;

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

/**
 * The crimson suture: one taut thread per drawn pair, with a brass eyelet pin at each end. It lives in the left margin
 * of the sheet and ignores the pointer. It draws only in halloween, and the caller mounts it only when a pair is drawn.
 */
export function SutureOverlay({ height, threads }: { height: number; threads: readonly DrawnSuture[] }): JSX.Element | null {
  if (threads.length === 0) return null;
  return (
    <svg className="suture" width={SUTURE_STRIP_PX} height={height} aria-hidden="true" focusable="false">
      {threads.map((thread) => (
        <g key={thread.key} className={thread.hot ? "suture--pulse" : undefined}>
          <path className="suture__thread" d={suturePath(PIN_X, thread.ay, PIN_X, thread.by, BULGE_PX)} />
          <circle className="suture__pin" cx={PIN_X} cy={thread.ay} r={PIN_RADIUS_PX} />
          <circle className="suture__pin" cx={PIN_X} cy={thread.by} r={PIN_RADIUS_PX} />
        </g>
      ))}
    </svg>
  );
}
