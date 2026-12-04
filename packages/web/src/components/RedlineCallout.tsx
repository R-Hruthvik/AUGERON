import type { CSSProperties, JSX, MouseEvent, ReactNode } from "react";
import { dispatchLine, useWorkbench } from "../state/useWorkbenchStore";
import { MOD_KEY } from "../platform";
import { runsOnModifiedClick } from "./clickGuard";
import { scallopPath } from "./sutureModel";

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
  /**
   * Stamps a crimson wax seal and a fractured-glass hairline on the card. Only halloween draws them, so light and dark
   * callouts keep their flat look. The seal is decoration: the label and the reason stay the only text.
   */
  seal?: boolean;
}

/** The seal outline: a 10-lobed scallop, drawn once. Its box is 28 units wide. */
const SEAL_OUTLINE = scallopPath(14, 14, 12.5, 10);

/** A crimson wax seal: the scalloped body, a thin inner ring, and a crack across it. Decorative only. */
function WaxSeal(): JSX.Element {
  return (
    <svg className="redline__seal" viewBox="0 0 28 28" aria-hidden="true" focusable="false">
      <path className="redline__seal-body" d={SEAL_OUTLINE} />
      <circle className="redline__seal-ring" cx="14" cy="14" r="8" />
      <path className="redline__seal-crack" d="M 8.5 17.5 L 13 14 L 12 9.5" />
    </svg>
  );
}

/** A hairline crack starting at the card's top-left corner. Decorative only. */
function FractureHairline(): JSX.Element {
  return (
    <svg className="redline__fracture" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <polyline points="0,9 5,6 7,0" />
      <polyline points="5,6 11,8 16,6" />
    </svg>
  );
}

/**
 * A reviewer's flag in the margin: a label and a reason. It is a note, not an <aside>: a landmark per flag
 * nested inside the document landmark confuses landmark navigation (axe landmark-complementary-is-top-level).
 * The leader line to the paragraph is drawn by
 * FlagLeader in the row, not here. Hovering the callout highlights the paragraph through a :has() rule in
 * index.css. Ctrl/Cmd-click runs Link.Back on the paragraph, because core has no Explain.Flag command yet.
 */
export function RedlineCallout({ label, children, sourceCoord, delayMs = 0, noun = "flag", seal = false }: Props): JSX.Element {
  const theme = useWorkbench((s) => s.theme);
  const sealed = seal && theme === "halloween";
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
      className={sealed ? "redline redline--drop redline--sealed" : "redline redline--drop"}
      style={style}
      aria-label={`${label} ${noun}`}
      data-tip={sourceCoord ? `${MOD_KEY}-click to run Link.Back(${sourceCoord})` : undefined}
      onClick={onClick}
    >
      {sealed ? <FractureHairline /> : null}
      {sealed ? <WaxSeal /> : null}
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
