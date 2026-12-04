import type { CSSProperties, JSX, MouseEvent, ReactNode } from "react";
import { dispatchLine } from "../state/useWorkbenchStore";
import { MOD_KEY } from "../platform";
import { runsOnModifiedClick } from "./clickGuard";

interface Props {
  /** Text label such as UNVERIFIED or BROKEN REF. Status is never shown by colour alone. */
  label: string;
  /** The reason, as text. Commands and § addresses inside it stay live. */
  children: ReactNode;
  /** Address of the paragraph the flag belongs to. Ctrl/Cmd-click runs Link.Back on it. */
  sourceCoord?: string;
  /** Delay before the callout drops in, from the Spec.Audit stagger. */
  delayMs?: number;
  /** The noun after the label in the accessible name, such as "comment". Defaults to "flag". */
  noun?: string;
}

/**
 * A reviewer's flag in the margin: a label and a reason. It is a note, not an <aside>: a landmark per flag
 * nested inside the document landmark confuses landmark navigation (axe landmark-complementary-is-top-level).
 * The leader line to the paragraph is drawn by
 * FlagLeader in the row, not here. Hovering the callout highlights the paragraph through a :has() rule in
 * index.css. Ctrl/Cmd-click runs Link.Back on the paragraph, because core has no Explain.Flag command yet.
 */
export function RedlineCallout({ label, children, sourceCoord, delayMs = 0, noun = "flag" }: Props): JSX.Element {
  const onClick = (event: MouseEvent<HTMLDivElement>): void => {
    if (!sourceCoord || !(event.ctrlKey || event.metaKey)) return;
    event.stopPropagation();
    // The second click of a double Ctrl-click carries detail 2 and does not run Link.Back again.
    if (runsOnModifiedClick(event)) void dispatchLine(`Link.Back(${sourceCoord})`, { sourceCoord });
  };
  const style = { animationDelay: `${delayMs}ms` } as CSSProperties;
  return (
    <div
      role="note"
      className="redline redline--drop"
      style={style}
      aria-label={`${label} ${noun}`}
      data-tip={sourceCoord ? `${MOD_KEY}-click to run Link.Back(${sourceCoord})` : undefined}
      onClick={onClick}
    >
      <p className="redline__label">{label}</p>
      <p className="redline__reason">{children}</p>
    </div>
  );
}

/**
 * The leader from a paragraph's first line to its flag. It is a hairline in the gap between the text column
 * and the margin, on the first line's baseline. The row positions it absolutely, so it adds no vertical space.
 * The line is drawn left to right after the callout lands. The callout's label sits on the same baseline.
 */
export function FlagLeader({ delayMs }: { delayMs: number }): JSX.Element {
  const style = { "--leader-delay": `${delayMs}ms` } as CSSProperties;
  return (
    <div className="flag-leader" aria-hidden="true">
      <span className="flag-leader__line" style={style} />
      <span className="flag-leader__dot" style={style} />
    </div>
  );
}
