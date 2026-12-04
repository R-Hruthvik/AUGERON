import { useMemo, useRef, useState, type JSX, type KeyboardEvent } from "react";
import { dispatchLine, rejectLine } from "../state/useWorkbenchStore";
import { parseCommandLine } from "../state/slashCommands";

const HINT_ID = "command-line-hint";

/**
 * The command line over System.Tool. It takes a slash form (/audit, /view u, /find legal hold) or a
 * Module.Action token. The expansion shows inline under the field: "runs Spec.Audit". An unknown slash name
 * lists the three closest names as text the reader can click. No popup, no menu. Enter runs, Escape clears.
 */
export function CommandLine(): JSX.Element {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  // The newest text, read when a command finishes. The closure can hold an older value by then.
  const latest = useRef("");
  const parsed = useMemo(() => parseCommandLine(text), [text]);

  const update = (value: string): void => {
    latest.current = value;
    setText(value);
  };

  const submit = (): void => {
    if (busy || parsed.kind === "empty") return;
    if (parsed.kind === "error") {
      // A refused line still gets one System.Log entry, so the reader sees why nothing ran. The text stays for editing.
      rejectLine(text.trim(), parsed.message, parsed.suggestions);
      return;
    }
    const line = parsed.line;
    const submitted = text;
    setBusy(true);
    dispatchLine(line).then(
      () => {
        setBusy(false);
        // Clear only when the field still holds what was submitted. Text typed while the command ran stays.
        if (latest.current === submitted) update("");
      },
      () => setBusy(false),
    );
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === "Enter") {
      event.preventDefault();
      submit();
    } else if (event.key === "Escape") {
      update("");
    }
  };

  const onChange = (value: string): void => update(value);

  return (
    <section className="command-line" aria-label="Command line">
      <div className="command-line__field">
        <input
          className="command-line__input"
          type="text"
          value={text}
          placeholder="Type / for commands"
          spellCheck={false}
          autoComplete="off"
          aria-label="Command line. Type a slash command or a Module.Action token."
          aria-describedby={HINT_ID}
          aria-invalid={parsed.kind === "error" ? true : undefined}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={onKeyDown}
        />
      </div>
      <div id={HINT_ID} className="command-line__hint" role="status" aria-live="polite">
        {busy ? <span className="command-line__running">Running…</span> : null}
        {/* Keyed on the expansion, so each change fades the new text in. */}
        {!busy && parsed.kind === "run" ? (
          <span key={parsed.expansion} className="command-line__expansion">
            {parsed.expansion}
          </span>
        ) : null}
        {!busy && parsed.kind === "error" ? (
          <span className="command-line__error">
            {parsed.message}
            {parsed.suggestions.length > 0 ? (
              <>
                {" "}
                Closest:{" "}
                {parsed.suggestions.map((suggestion, index) => (
                  <span key={suggestion}>
                    {index > 0 ? ", " : null}
                    <button type="button" className="command-line__suggestion" onClick={() => onChange(suggestion)}>
                      {suggestion}
                    </button>
                  </span>
                ))}
              </>
            ) : null}
          </span>
        ) : null}
        {!busy && parsed.kind === "empty" ? (
          <span className="command-line__idle">Enter runs it. /help lists every command.</span>
        ) : null}
      </div>
    </section>
  );
}
