import { useMemo, type CSSProperties, type JSX } from "react";
import { setSelection, useWorkbench } from "../state/useWorkbenchStore";
import { scrollToCoord } from "./scrollToCoord";
import { lanternsFor, visibleNodeIds, type Lantern, type LanternTone } from "./lanternModel";

const TONE_LABEL: Record<LanternTone, string> = {
  normal: "section",
  contradiction: "contradiction",
  broken: "broken reference",
};

/**
 * The § ridge in the crypt header: a slim gothic hairline with one lantern per section, in document order. A plain
 * click on a visible lantern scrolls the manuscript to that section and selects it. A dimmed lantern is hidden by the
 * current View-Spec, so its click does nothing and its tip says how to show it.
 */
export function LanternRidge(): JSX.Element {
  const tree = useWorkbench((s) => s.wb.history.present);
  const view = useWorkbench((s) => s.wb.activeViewSpec);
  const level = useWorkbench((s) => s.wb.activeLevel);
  const lanterns = useMemo(
    () => lanternsFor(tree, visibleNodeIds(tree, view, level)),
    [tree, view, level],
  );

  return (
    <div className="lantern-ridge" role="group" aria-label="Section lanterns">
      <span className="lantern-ridge__line" aria-hidden="true" />
      {lanterns.map((lantern) => (
        <LanternDot key={lantern.id} lantern={lantern} />
      ))}
    </div>
  );
}

function LanternDot({ lantern }: { lantern: Lantern }): JSX.Element {
  const classes = [
    "lantern",
    `lantern--${lantern.tone}`,
    lantern.dimmed ? "lantern--dimmed" : "",
  ]
    .filter((part) => part.length > 0)
    .join(" ");
  const style = { left: `${lantern.position}%` } as CSSProperties;
  const tip = lantern.dimmed
    ? `${lantern.coordinate} is hidden by the current View-Spec. View.Spec(a) shows it.`
    : `${lantern.coordinate} · ${TONE_LABEL[lantern.tone]}`;

  const onClick = (): void => {
    if (lantern.dimmed) return;
    setSelection([lantern.id], "");
    scrollToCoord(lantern.coordinate);
  };

  return (
    <button
      type="button"
      className={classes}
      style={style}
      aria-label={`${lantern.coordinate}, ${TONE_LABEL[lantern.tone]}${lantern.dimmed ? ", hidden by the current view" : ""}`}
      data-tip={tip}
      onClick={onClick}
    />
  );
}
