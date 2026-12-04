import { useMemo, type CSSProperties, type JSX, type MouseEvent } from "react";
import { useWorkbench } from "../state/useWorkbenchStore";
import { isRepeatClick } from "./clickGuard";
import { lanternsFor, sheetVisibleIds, type Lantern, type LanternTone } from "./lanternModel";
import { noteRevealFailure, revealNode } from "./revealNode";

const TONE_LABEL: Record<LanternTone, string> = {
  normal: "section",
  contradiction: "contradiction",
  broken: "broken reference",
};

/**
 * The § ridge in the crypt header: a slim gothic hairline with one lantern per section, in document order. A plain
 * click on a lantern selects its section and scrolls the sheet to it. When the current view or Brief mode does not
 * draw the section, the click runs View.Spec(a) first. That is a documented plain-click exception to product.md 1a.
 */
export function LanternRidge(): JSX.Element {
  const tree = useWorkbench((s) => s.wb.history.present);
  const view = useWorkbench((s) => s.wb.activeViewSpec);
  const level = useWorkbench((s) => s.wb.activeLevel);
  const brief = useWorkbench((s) => s.wb.activeBrief);
  const lanterns = useMemo(
    () => lanternsFor(tree, sheetVisibleIds(tree, view, level, brief)),
    [tree, view, level, brief],
  );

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

  return (
    <div className="lantern-ridge" role="group" aria-label="Section lanterns" onClick={onClick}>
      <span className="lantern-ridge__line" aria-hidden="true" />
      {lanterns.map((lantern, index) => (
        <LanternDot key={lantern.id} lantern={lantern} index={index} />
      ))}
    </div>
  );
}

/**
 * The lantern a click means. At dense spacing the hit areas of neighbouring lanterns overlap, so a pointer click takes
 * the hit area under the pointer whose centre is nearest, not whichever button is on top. A keyboard click (detail 0)
 * takes the focused lantern. A click outside every lantern picks nothing.
 */
function pickLantern(event: MouseEvent<HTMLDivElement>, lanterns: readonly Lantern[]): Lantern | null {
  const ridge = event.currentTarget;
  if (event.detail === 0) {
    const focused = event.target instanceof Element ? event.target.closest<HTMLElement>(".lantern") : null;
    const index = Number(focused?.dataset.index);
    return Number.isInteger(index) ? (lanterns[index] ?? null) : null;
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

function LanternDot({ lantern, index }: { lantern: Lantern; index: number }): JSX.Element {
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
      aria-label={`${lantern.coordinate}, ${TONE_LABEL[lantern.tone]}${onSheet ? "" : ", not drawn in this view"}`}
      data-tip={tip}
    />
  );
}
