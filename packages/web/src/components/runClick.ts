import type { MouseEvent } from "react";
import { dispatchLine } from "../state/useWorkbenchStore";
import { isRepeatClick } from "./clickGuard";

/**
 * The click handler for a header or dock button that runs one command. A repeated click of a double-click does nothing,
 * so Undo, Spec.Audit, and the other buttons run once per double-click.
 */
export function runOnClick(command: string): (event: MouseEvent<HTMLButtonElement>) => void {
  return (event) => {
    if (!isRepeatClick(event.detail)) void dispatchLine(command);
  };
}
