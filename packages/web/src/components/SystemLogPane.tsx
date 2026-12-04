import { useEffect, useRef, type JSX } from "react";
import { logKey, useWorkbench } from "../state/useWorkbenchStore";
import { LogEntry } from "./LogEntry";
import { OberonTextRenderer } from "./OberonTextRenderer";
import { usePaneNudge } from "./usePaneNudge";

/**
 * System.Log: append-only, one line per run. Each line shows the command, its summary, and any § addresses
 * as live links. An empty log says what to do instead of showing a blank pane.
 */
export function SystemLogPane(): JSX.Element {
  const log = useWorkbench((s) => s.wb.log);
  // The scrollable stream. Scrolling it directly keeps the change inside the stream. scrollIntoView would also scroll
  // the clipped .stage while the drawer is off-canvas, which shifts the manuscript and the dock sideways.
  const streamRef = useRef<HTMLDivElement | null>(null);
  const { nudge, showNudge } = usePaneNudge();
  const newest = log[log.length - 1];
  const tail = newest ? logKey(newest) : 0;

  useEffect(() => {
    const stream = streamRef.current;
    if (stream) stream.scrollTop = stream.scrollHeight;
    // Keyed on the newest entry, not the length. The log holds at LOG_LIMIT entries, so its length stops growing.
  }, [tail]);

  return (
    <div className="log-pane">
      <header className="pane-header">
        <span className="pane-title">System.Log</span>
        <span className={nudge ? "pane-hint pane-hint--nudge" : "pane-hint"} role="status" aria-live="polite">
          {nudge ?? "Append-only. Click a line to expand it."}
        </span>
      </header>
      <div ref={streamRef} className="log-pane__stream" role="log" aria-label="System.Log">
        {log.length === 0 ? (
          <p className="log-pane__empty">
            Commands you run appear here. Try <OberonTextRenderer text="Spec.Audit" idPrefix="log-empty" plainClickRuns={true} />.
          </p>
        ) : (
          log.map((entry, index) => (
            <LogEntry key={logKey(entry)} entry={entry} index={index} onPlainClick={showNudge} />
          ))
        )}
      </div>
    </div>
  );
}
