import { useMemo, useRef, useState, type JSX, type KeyboardEvent, type MouseEvent } from "react";
import { dispatchLine, rejectLine } from "../state/useWorkbenchStore";
import { parseCommandLine } from "../state/slashCommands";
import { suggestCommands } from "../state/commandSuggestions";
import { isRepeatActivation } from "./clickGuard";

const HINT_ID = "command-line-hint";
const LIST_ID = "command-line-suggestions";
const optionId = (index: number): string => `command-line-option-${index}`;

/**
 * The command line over System.Tool. It takes a slash form (/audit, /view u, /find legal hold) or a
 * Module.Action token. While the reader types a command name, a list of up to five completions opens above the field.
 * ArrowUp and ArrowDown move the highlight. Tab fills the field with the highlighted name without running it, and a
 * click on a name does the same. Enter runs the typed text, never the highlighted name. The expansion shows inline
 * under the field: "runs Spec.Audit". An unknown slash name lists the three closest names as text the reader can click.
 * Escape clears the field.
 */
export function CommandLine(): JSX.Element {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [focused, setFocused] = useState(false);
  const [highlight, setHighlight] = useState(0);
  // The newest text, read when a command finishes. The closure can hold an older value by then.
  const latest = useRef("");
  const parsed = useMemo(() => parseCommandLine(text), [text]);
  const suggestions = useMemo(() => suggestCommands(text), [text]);
  const open = focused && suggestions.length > 0;
  const active = Math.min(highlight, Math.max(suggestions.length - 1, 0));

  const update = (value: string): void => {
    latest.current = value;
    setText(value);
    setHighlight(0);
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
      // A held Enter repeats keydown. Only the first press submits.
      if (!isRepeatActivation(event.key, event.repeat)) submit();
    } else if (event.key === "Escape") {
      update("");
    } else if (open && event.key === "ArrowDown") {
      event.preventDefault();
      setHighlight((active + 1) % suggestions.length);
    } else if (open && event.key === "ArrowUp") {
      event.preventDefault();
      setHighlight((active - 1 + suggestions.length) % suggestions.length);
    } else if (open && event.key === "Tab" && !event.shiftKey) {
      const pick = suggestions[active];
      if (pick !== undefined) {
        event.preventDefault();
        update(pick);
      }
    }
  };

  // A pointer press on a name keeps focus in the field, so the list stays open until the reader has picked a name.
  const onOptionMouseDown = (event: MouseEvent<HTMLLIElement>): void => {
    event.preventDefault();
  };

  return (
    <section className="command-line" aria-label="Command line">
      <div className="command-line__field">
        <input
          className="command-line__input"
          type="text"
          role="combobox"
          value={text}
          placeholder="Type / for commands"
          spellCheck={false}
          autoComplete="off"
          aria-label="Command line. Type a slash command or a Module.Action token."
          aria-describedby={HINT_ID}
          aria-invalid={parsed.kind === "error" ? true : undefined}
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={open ? LIST_ID : undefined}
          aria-activedescendant={open ? optionId(active) : undefined}
          onChange={(event) => update(event.target.value)}
          onKeyDown={onKeyDown}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
        />
        {open ? (
          <ul id={LIST_ID} role="listbox" aria-label="Command suggestions" className="command-line__suggestions">
            {suggestions.map((suggestion, index) => (
              <li
                key={suggestion}
                id={optionId(index)}
                role="option"
                aria-selected={index === active}
                className={index === active ? "command-line__option command-line__option--active" : "command-line__option"}
                onMouseDown={onOptionMouseDown}
                onClick={() => update(suggestion)}
              >
                {suggestion}
              </li>
            ))}
          </ul>
        ) : null}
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
                    <button type="button" className="command-line__suggestion" onClick={() => update(suggestion)}>
                      {suggestion}
                    </button>
                  </span>
                ))}
              </>
            ) : null}
          </span>
        ) : null}
        {!busy && parsed.kind === "empty" ? (
          <span className="command-line__idle">Enter runs it. Tab completes. /help lists every command.</span>
        ) : null}
      </div>
    </section>
  );
}
