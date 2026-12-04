import { useMemo, useRef, useState, type CSSProperties, type FocusEvent, type JSX, type KeyboardEvent, type MouseEvent } from "react";
import { useWorkbench } from "../state/useWorkbenchStore";
import { isRepeatClick } from "./clickGuard";
import { lanternsFor, isDenseRidge, RIDGE_LANTERN_PX, sheetVisibleIds, type Lantern, type LanternTone } from "./lanternModel";
import { noteRevealFailure, revealNode } from "./revealNode";
import { rovingTarget } from "./rovingFocus";

const TONE_LABEL: Record<LanternTone, string> = {
  normal: "section",
  contradiction: "contradiction",
  broken: "broken reference",
};

/**
 * The § ridge in the crypt header: a slim gothic hairline with one lantern per section, in document order. A plain
 * click on a lantern selects its section and scrolls the sheet to it. When the current view or Brief mode does not
 * draw the section, the click runs View.Spec(a) first. That is a documented plain-click exception to product.md 1a.
 *
 * The ridge is one Tab stop. The Tab stop is the lantern focus last reached, else the first selected lantern, else the
 * first lantern. ArrowLeft and ArrowRight move focus along the ridge in document order, and Home and End go to the ends.
 */
export function LanternRidge(): JSX.Element {
  const tree = useWorkbench((s) => s.wb.history.present);
  const view = useWorkbench((s) => s.wb.activeViewSpec);
  const level = useWorkbench((s) => s.wb.activeLevel);
  const brief = useWorkbench((s) => s.wb.activeBrief);
  const selectedIds = useWorkbench((s) => s.wb.selectedNodeIds);
  const lanterns = useMemo(
    () => lanternsFor(tree, sheetVisibleIds(tree, view, level, brief)),
    [tree, view, level, brief],
  );
  const ridgeRef = useRef<HTMLDivElement | null>(null);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const stopId = tabStopId(lanterns, focusedId, selectedIds);
  // Above 24 lanterns the 24px hit areas would overlap on one row, so the ridge becomes a sideways scroll track
  // with at least 24px per lantern (see .lantern-ridge--dense in index.css). At 24 or fewer it is the single row.
  const dense = isDenseRidge(lanterns.length);

  const onClick = (event: MouseEvent<HTMLDivElement>): void => {
    if (isRepeatClick(event.detail)) return;
    const lantern = pickLantern(event, lanterns);
    if (!lantern) return;
    const { coordinate } = lantern;
    void revealNode({ id: lantern.id, coordinate, onSheet: !lantern.dimmed }).then(
      (found) => {
        if (!found) noteRevealFailure(coordinate);
      },
      () => noteRevealFailure(coordinate),
    );
  };

  // Focus that reaches a lantern, by Tab, a click, or the arrow keys, becomes the Tab stop.
  const onFocus = (event: FocusEvent<HTMLDivElement>): void => {
    const index = lanternIndexOf(event.target);
    const lantern = index === null ? undefined : lanterns[index];
    if (lantern) setFocusedId(lantern.id);
  };

  // The arrow keys and Home and End move focus along the ridge. The move takes the focus, which then sets the Tab stop.
  // A dense ridge then scrolls the focused lantern into view itself.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const from = lanternIndexOf(event.target);
    if (from === null) return;
    const to = rovingTarget(event.key, from, lanterns.length);
    if (to === null) return;
    event.preventDefault();
    const scroller = ridgeRef.current;
    const lantern = scroller?.querySelectorAll<HTMLElement>(".lantern").item(to) ?? null;
    lantern?.focus({ preventScroll: true });
    if (dense && scroller && lantern) keepInView(scroller, lantern);
  };

  // The track is the lanterns' containing block. In the dense ridge the count sizes the track, and the lantern box size
  // and its spacing both read --ridge-lantern-px (see .lantern-ridge--dense in index.css).
  const trackStyle = dense
    ? ({ "--ridge-count": String(lanterns.length), "--ridge-lantern-px": `${RIDGE_LANTERN_PX}px` } as CSSProperties)
    : undefined;

  return (
    <div className="lantern-ridge-frame">
      <div
        ref={ridgeRef}
        className={dense ? "lantern-ridge lantern-ridge--dense" : "lantern-ridge"}
        role="group"
        aria-label="Section lanterns"
        onClick={onClick}
        onFocus={onFocus}
        onKeyDown={onKeyDown}
      >
        <div className="lantern-ridge__track" style={trackStyle}>
          <span className="lantern-ridge__line" aria-hidden="true" />
          {lanterns.map((lantern, index) => (
            <LanternDot key={lantern.id} lantern={lantern} index={index} tabStop={lantern.id === stopId} />
          ))}
        </div>
      </div>
      {dense ? (
        <>
          <span className="lantern-ridge__fade lantern-ridge__fade--start" aria-hidden="true" />
          <span className="lantern-ridge__fade lantern-ridge__fade--end" aria-hidden="true" />
        </>
      ) : null}
    </div>
  );
}

/** The gap a focused lantern keeps from a scroll edge, so it is never drawn under an edge fade (--space-5, 24px). */
const RIDGE_EDGE_PX = 24;

/**
 * Scrolls a dense ridge sideways just far enough to show a focused lantern clear of both edge fades. It sets scrollLeft
 * itself. scrollIntoView would also scroll the bench, which is an overflow-hidden box.
 */
function keepInView(scroller: HTMLElement, lantern: HTMLElement): void {
  const frame = scroller.getBoundingClientRect();
  const visibleLeft = frame.left + scroller.clientLeft;
  const visibleRight = visibleLeft + scroller.clientWidth;
  const box = lantern.getBoundingClientRect();
  if (box.left < visibleLeft + RIDGE_EDGE_PX) {
    scroller.scrollLeft -= visibleLeft + RIDGE_EDGE_PX - box.left;
  } else if (box.right > visibleRight - RIDGE_EDGE_PX) {
    scroller.scrollLeft += box.right - (visibleRight - RIDGE_EDGE_PX);
  }
}

/**
 * The one lantern in the Tab order. It is the lantern focus last reached, else the first selected lantern, else the first
 * lantern. Every other lantern is out of the Tab order and reached with the arrow keys.
 */
function tabStopId(
  lanterns: readonly Lantern[],
  focusedId: string | null,
  selectedIds: readonly string[],
): string | null {
  if (focusedId !== null && lanterns.some((lantern) => lantern.id === focusedId)) return focusedId;
  return lanterns.find((lantern) => selectedIds.includes(lantern.id))?.id ?? lanterns[0]?.id ?? null;
}

/** The position of the lantern an event came from, or null when the target is not a lantern. */
function lanternIndexOf(target: EventTarget): number | null {
  const button = target instanceof Element ? target.closest<HTMLElement>(".lantern") : null;
  const index = Number(button?.dataset.index);
  return Number.isInteger(index) ? index : null;
}

/**
 * The lantern a click means. At dense spacing the hit areas of neighbouring lanterns overlap, so a pointer click takes
 * the hit area under the pointer whose centre is nearest, not whichever button is on top. A keyboard click (detail 0)
 * takes the focused lantern. A click outside every lantern picks nothing.
 */
function pickLantern(event: MouseEvent<HTMLDivElement>, lanterns: readonly Lantern[]): Lantern | null {
  const ridge = event.currentTarget;
  if (event.detail === 0) {
    const index = lanternIndexOf(event.target);
    return index === null ? null : (lanterns[index] ?? null);
  }
  let best: HTMLElement | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const button of ridge.querySelectorAll<HTMLElement>(".lantern")) {
    const box = button.getBoundingClientRect();
    if (event.clientX < box.left || event.clientX > box.right) continue;
    const distance = Math.abs((box.left + box.right) / 2 - event.clientX);
    if (distance < bestDistance) {
      best = button;
      bestDistance = distance;
    }
  }
  const index = Number(best?.dataset.index);
  return Number.isInteger(index) ? (lanterns[index] ?? null) : null;
}

function LanternDot({ lantern, index, tabStop }: { lantern: Lantern; index: number; tabStop: boolean }): JSX.Element {
  const classes = ["lantern", `lantern--${lantern.tone}`, lantern.dimmed ? "lantern--dimmed" : ""]
    .filter((part) => part.length > 0)
    .join(" ");
  const style = { left: `${lantern.position}%` } as CSSProperties;
  const onSheet = !lantern.dimmed;
  const tip = onSheet
    ? `${lantern.coordinate} · ${TONE_LABEL[lantern.tone]}`
    : `${lantern.coordinate} is not drawn in this view. Click runs View.Spec(a) and selects it.`;

  // The click is handled by the ridge, which picks the nearest lantern. This button only needs its label and focus.
  return (
    <button
      type="button"
      className={classes}
      style={style}
      data-index={index}
      tabIndex={tabStop ? 0 : -1}
      aria-label={`${lantern.coordinate}, ${TONE_LABEL[lantern.tone]}${onSheet ? "" : ", not drawn in this view"}`}
      data-tip={tip}
    />
  );
}
