import { prefersReducedMotion } from "./motion";

/**
 * Finds the position of a § coordinate in a list of addresses. It is the pure part of scrollToCoord, so the lookup
 * can be tested without a DOM. Returns -1 when the address is absent.
 */
export function indexOfCoord(items: readonly { readonly coord: string }[], coord: string): number {
  return items.findIndex((item) => item.coord === coord);
}

/**
 * Scrolls the manuscript so the node with this address sits in the middle of its scroll region, then returns true.
 * Returns false when the address is not on the sheet. Only the nearest [data-doc-scroll] container moves, so an
 * overflow:hidden ancestor never scrolls. The motion is smooth unless the reader asked for reduced motion.
 */
export function scrollToCoord(coord: string): boolean {
  const scroller = document.querySelector<HTMLElement>("[data-doc-scroll]");
  if (!scroller) return false;
  const nodes = Array.from(scroller.querySelectorAll<HTMLElement>("[data-coord]"));
  const index = indexOfCoord(
    nodes.map((el) => ({ coord: el.dataset.coord ?? "" })),
    coord,
  );
  const target = nodes[index];
  if (!target) return false;

  const scrollerBox = scroller.getBoundingClientRect();
  const targetBox = target.getBoundingClientRect();
  const offset = targetBox.top - scrollerBox.top + scroller.scrollTop;
  const top = Math.max(0, offset - (scroller.clientHeight - targetBox.height) / 2);
  scroller.scrollTo({ top, behavior: prefersReducedMotion() ? "auto" : "smooth" });
  return true;
}

/**
 * Moves keyboard focus to the row of a node, without scrolling, because scrollToCoord already placed it. Used after a
 * jump so a keyboard reader lands on the target. Returns false when the address is absent.
 */
export function focusCoordRow(coord: string): boolean {
  const scroller = document.querySelector<HTMLElement>("[data-doc-scroll]");
  const target = Array.from(scroller?.querySelectorAll<HTMLElement>("[data-coord]") ?? []).find(
    (el) => el.dataset.coord === coord,
  );
  const row = target?.querySelector<HTMLElement>(":scope > .node__row");
  if (!row) return false;
  row.focus({ preventScroll: true });
  return true;
}
