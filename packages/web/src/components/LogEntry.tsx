import { useState, type JSX, type MouseEvent } from "react";
import { formatLogBody, summarizeLogEntry, type LogEntry as LogRecord } from "@augeron/core";
import { loggedAt } from "../state/useWorkbenchStore";
import { OberonTextRenderer } from "./OberonTextRenderer";

function clock(at: number | undefined): string {
  if (at === undefined) return "";
  return new Date(at).toLocaleTimeString("en-GB", { hour12: false });
}

/**
 * One run in System.Log: a single line (time, command, summary such as "3 flags on 2 nodes") that expands
 * to the full output on click. States: collapsed, expanded, error (redline title and summary). The summary
 * and output keep § addresses live, so a reader can jump from the log to the paragraph.
 */
export function LogEntry({
  entry,
  index,
  onPlainClick,
}: {
  entry: LogRecord;
  index: number;
  onPlainClick: (command: string) => void;
}): JSX.Element {
  const [open, setOpen] = useState(false);
  const prefix = `log-${index}`;
  const body = formatLogBody(entry);
  const summary = summarizeLogEntry(entry);
  const bodyId = `${prefix}-body`;
  const toggle = (): void => setOpen((value) => !value);
  // The head is a plain container, so the command token in the title is not nested inside another control
  // (WAI-ARIA APG disclosure pattern). The toggle button carries the keyboard path and aria-expanded. A mouse
  // click anywhere else on the line still toggles. The token and § links keep their own clicks.
  const onHeadClick = (event: MouseEvent<HTMLDivElement>): void => {
    if (event.target instanceof Element && event.target.closest("[data-cmd-id], .coord-ref, .log-entry__toggle")) return;
    toggle();
  };
  return (
    <article className={entry.error ? "log-entry log-entry--error" : "log-entry"}>
      <div className="log-entry__head" data-tip={open ? "Collapse this entry" : "Expand this entry"} onClick={onHeadClick}>
        <span className="log-entry__time">{clock(loggedAt.get(entry))}</span>
        <span className="log-entry__title">
          <OberonTextRenderer text={entry.title} idPrefix={`${prefix}-title`} plainClickRuns={false} onPlainClick={onPlainClick} />
        </span>
        <button
          type="button"
          className="log-entry__toggle"
          aria-expanded={open}
          aria-controls={open && body.length > 0 ? bodyId : undefined}
          onClick={toggle}
        >
          <span className="log-entry__summary">{summary}</span>
          <span className="log-entry__caret" aria-hidden="true">
            {open ? "−" : "+"}
          </span>
        </button>
      </div>
      {open && body.length > 0 ? (
        <pre className="log-entry__body" id={bodyId}>
          <OberonTextRenderer text={body} idPrefix={`${prefix}-body`} plainClickRuns={false} onPlainClick={onPlainClick} />
        </pre>
      ) : null}
    </article>
  );
}
