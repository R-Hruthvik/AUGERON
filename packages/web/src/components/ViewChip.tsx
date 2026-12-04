import type { JSX } from "react";
import { dispatchLine } from "../state/useWorkbenchStore";
import { isRepeatClick } from "./clickGuard";

interface Props {
  /** Plain-words label, such as a theme name. */
  label: string;
  /** The command the chip runs, such as View.Theme(dark). */
  command: string;
  /** Current choice. A current chip is filled ink with paper text. */
  active: boolean;
  tip: string;
}

/**
 * A text chip in the crypt header. Rest, hover, focus-visible and current states. Clicking runs the command, so the
 * chip is a text command with a label, not an icon.
 */
export function ViewChip({ label, command, active, tip }: Props): JSX.Element {
  return (
    <button
      type="button"
      className={active ? "view-chip view-chip--active" : "view-chip"}
      aria-pressed={active}
      data-tip={tip}
      onClick={(event) => {
        if (!isRepeatClick(event.detail)) void dispatchLine(command);
      }}
    >
      <span className="view-chip__label">{label}</span>
    </button>
  );
}
