import { useState, type JSX, type MouseEvent } from "react";
import { findingLines, formatLogBody, summarizeLogEntry, type LogEntry as LogRecord } from "@augeron/core";
import { loggedAt } from "../state/useWorkbenchStore";
import { OberonTextRenderer } from "./OberonTextRenderer";

/** How many finding lines show under the summary before the rest wait behind the expand. */
const PREVIEW_FINDINGS = 5;
/** A preview line is cut at this many characters. The full line is one click away. */
const PREVIEW_CHARS = 120;

function clip(line: string): string {
  return line.length > PREVIEW_CHARS ? `${line.slice(0, PREVIEW_CHARS - 1)}…` : line;
}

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
  const findings = findingLines(entry);
  const bodyId = `${prefix}-body`;
  // Model output (AI.Review) is shown as plain text, so it cannot create a runnable command token.
  const commands = entry.title !== "AI.Review";
  const toggle = (): void => setOpen((value) => !value);
  // The head is a plain container, so the command token in the title is not nested inside another control
  // (WAI-ARIA APG disclosure pattern). The toggle button carries the keyboard path and aria-expanded. A mouse
  // click anywhere else on the line still toggles. The token and § links keep their own clicks.
  const onHeadClick = (event: MouseEvent<HTMLElement>): void => {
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
      {!open && findings.length > 0 ? (
        <div className="log-entry__preview" data-tip="Expand this entry" onClick={onHeadClick}>
          {findings.slice(0, PREVIEW_FINDINGS).map((line, lineIndex) => (
            <p key={lineIndex} className="log-entry__finding">
              <OberonTextRenderer
                text={clip(line)}
                idPrefix={`${prefix}-preview-${lineIndex}`}
                plainClickRuns={false}
                onPlainClick={onPlainClick}
                commands={commands}
              />
            </p>
          ))}
          {findings.length > PREVIEW_FINDINGS ? (
            <p className="log-entry__more">+{findings.length - PREVIEW_FINDINGS} more. Expand to see them.</p>
          ) : null}
        </div>
      ) : null}
      {open && body.length > 0 ? (
        <pre className="log-entry__body" id={bodyId}>
          <OberonTextRenderer
            text={body}
            idPrefix={`${prefix}-body`}
            plainClickRuns={false}
            onPlainClick={onPlainClick}
            commands={commands}
          />
        </pre>
      ) : null}
    </article>
  );
}
