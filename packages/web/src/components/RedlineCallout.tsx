import type { CSSProperties, JSX, MouseEvent, ReactNode } from "react";
import { dispatchLine, openSplit, useWorkbench } from "../state/useWorkbenchStore";
import { MOD_KEY } from "../platform";
import { runsOnModifiedClick } from "./clickGuard";
import { scallopPath } from "./sealModel";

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
  /** critical: crimson bar (CONTRADICTION, BROKEN_REF). amber: brass bar (everything else). */
  severity?: "critical" | "amber";
  /** Address of the paragraph this flag conflicts with. Shows a compare trigger that opens it in the split pane. */
  compareCoord?: string;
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
export function RedlineCallout({
  label,
  children,
  sourceCoord,
  delayMs = 0,
  noun = "flag",
  seal = false,
  severity = "amber",
  compareCoord,
}: Props): JSX.Element {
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
      className={[
        "redline redline--drop",
        `redline--${severity}`,
        sealed ? "redline--sealed" : "",
      ]
        .filter((part) => part.length > 0)
        .join(" ")}
      style={style}
      aria-label={`${label} ${noun}`}
      data-tip={sourceCoord ? `${MOD_KEY}-click to run Link.Back(${sourceCoord})` : undefined}
      onClick={onClick}
    >
      {sealed ? <FractureHairline /> : null}
      {sealed ? <WaxSeal /> : null}
      <div className="redline__main">
        <p className="redline__label">{label}</p>
        <div className="redline__reason">{children}</div>
        {compareCoord ? (
          <button
            type="button"
            className="redline__compare"
            data-tip={`Open ${compareCoord} beside this paragraph`}
            onClick={(event) => {
              event.stopPropagation();
              openSplit(compareCoord);
            }}
          >
            Compare {compareCoord}
          </button>
        ) : null}
      </div>
    </div>
  );
}
