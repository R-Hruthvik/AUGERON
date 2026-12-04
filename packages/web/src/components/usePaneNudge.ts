import { useEffect, useRef, useState } from "react";
import { MOD_KEY, isCoarsePointer } from "../platform";

const NUDGE_MS = 2600;

/**
 * Short-lived, non-modal hint text for a pane header. Shows after a plain click on a command
 * token, which does not run it, so the click never looks like it silently did nothing.
 */
export function usePaneNudge(): {
  nudge: string | null;
  showNudge: (command: string) => void;
  flash: (message: string) => void;
} {
  const [nudge, setNudge] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);

  const flash = (message: string): void => {
    clearTimeout(timer.current);
    setNudge(message);
    timer.current = setTimeout(() => setNudge(null), NUDGE_MS);
  };

  // A coarse pointer taps to run, so its hint says so. A fine pointer keeps the middle-click or Ctrl-click wording.
  const showNudge = (command: string): void => {
    flash(isCoarsePointer() ? `Tap to run ${command}` : `To run ${command}, middle-click it or ${MOD_KEY}-click it`);
  };

  return { nudge, showNudge, flash };
}
