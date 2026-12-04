import { useEffect, useRef, useState, type JSX, type MouseEvent } from "react";
import { BUILTIN_REGISTRY, commandLineAt, pipelineError } from "@augeron/core";
import { dispatchLine, mentionsAiConfig, setToolText, useWorkbench } from "../state/useWorkbenchStore";
import { OberonTextRenderer } from "./OberonTextRenderer";
import { usePaneNudge } from "./usePaneNudge";
import { MOD_KEY, isCoarsePointer } from "../platform";
import { isRepeatActivation, nextToggle } from "./clickGuard";

/** A pad line that is one command followed by a description: "Spec.Audit  flags contradictions". */
const COMMAND_WITH_NOTE = /^(\S+)\s{2,}(\S.*)$/;
const TOKEN_LIKE = /^[A-Z][a-zA-Z0-9]*\.[A-Z][a-zA-Z0-9]*(\([^)]*\))?$/;

/**
 * The inline error for a "->" line with a stage that is not a registered command. Such a line runs nothing:
 * clicking its tokens logs the same message in System.Log.
 */
function chainProblem(line: string): JSX.Element | null {
  if (!line.includes("->")) return null;
  const message = pipelineError(line, BUILTIN_REGISTRY);
  if (message === null) return null;
  return (
    <div className="tool-pane__error" role="alert">
      Not run: {message}
    </div>
  );
}

/** One pad line. A command followed by a note renders with the note in lead colour, on the same line. */
function PadLine({ line, index }: { line: string; index: number }): JSX.Element {
  const note = COMMAND_WITH_NOTE.exec(line);
  const blank = line.trim().length === 0;
  if (note && TOKEN_LIKE.test(note[1] ?? "") && !line.includes("->")) {
    return (
      <div className="tool-pane__line tool-pane__line--note">
        <OberonTextRenderer
          text={note[1] ?? ""}
          idPrefix={`tool-${index}`}
          plainClickRuns={true}
          tapRuns={true}
          pipelines={true}
        />
        <span className="tool-pane__note">{note[2]}</span>
      </div>
    );
  }
  return (
    <div>
      <OberonTextRenderer
        text={line}
        idPrefix={`tool-${index}`}
        plainClickRuns={true}
        tapRuns={true}
        pipelines={true}
        className={blank ? "tool-pane__line tool-pane__line--blank" : "tool-pane__line"}
      />
      {chainProblem(line)}
    </div>
  );
}

/** The default hint in the pad header. A coarse pointer is told to tap, since a tap runs a pad command there. */
function paneHint(): string {
  if (isCoarsePointer()) return "Tap a command to run it. Tap blank space to edit the pad.";
  return `Click a command to run it. Middle-click or ${MOD_KEY}-click also run it. ${MOD_KEY}+Enter runs the line at the cursor.`;
}

/** The pad line at the caret, when it holds AI.Config. Such a line runs whole, so a key that contains ")" is never cut short. */
function aiConfigLineAt(text: string, caret: number): string | null {
  const start = caret === 0 ? 0 : text.lastIndexOf("\n", caret - 1) + 1;
  const end = text.indexOf("\n", caret);
  const line = text.slice(start, end === -1 ? text.length : end).trim();
  return mentionsAiConfig(line) ? line : null;
}

/**
 * System.Tool is the command pad in the drawer. Two modes. The rendered mode keeps every command a live token, grouped
 * by what it does, with a one-line note after each command. A plain click on a command runs it. A click on blank
 * space, or the Edit pad toggle, opens the raw editor, and Escape or blur returns to the rendered pad. Lines
 * starting with "#" are group headings.
 */
export function SystemToolPane(): JSX.Element {
  const text = useWorkbench((s) => s.toolText);
  const [editing, setEditing] = useState(false);
  const areaRef = useRef<HTMLTextAreaElement | null>(null);
  const { nudge, flash } = usePaneNudge();

  useEffect(() => {
    if (editing) areaRef.current?.focus();
  }, [editing]);

  const onRenderedClick = (event: MouseEvent<HTMLDivElement>): void => {
    const target = event.target as HTMLElement;
    if (target.closest("[data-cmd-id], button")) return;
    setEditing(true);
  };

  return (
    <div className="tool-pane">
      <header className="pane-header">
        <span className="pane-title">System.Tool</span>
        <span className="pane-header__actions">
          <span className={nudge ? "pane-hint pane-hint--nudge" : "pane-hint"} role="status" aria-live="polite">
            {nudge ?? paneHint()}
          </span>
          <button
            type="button"
            className="plain-button"
            aria-pressed={editing}
            data-tip="Edit the raw command text. Click again to return to the rendered pad."
            // While editing, keep focus in the editor on mousedown, so the click toggles the pad back instead of
            // the blur returning it first and the click reopening it.
            onMouseDown={(event) => {
              if (editing) event.preventDefault();
            }}
            onClick={(event) => setEditing(nextToggle(editing, event.detail))}
          >
            Edit pad
          </button>
        </span>
      </header>
      {editing ? (
        <textarea
          ref={areaRef}
          className="tool-pane__editor"
          value={text}
          spellCheck={false}
          aria-label="System.Tool command pad"
          onChange={(event) => setToolText(event.target.value)}
          onBlur={() => setEditing(false)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.currentTarget.blur();
              return;
            }
            // Ctrl/Cmd+Enter runs the line at the cursor, as a click on its token would. It never inserts a newline.
            if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
              event.preventDefault();
              // A held Enter repeats keydown. Only the first press runs the line.
              if (isRepeatActivation(event.key, event.repeat)) return;
              const caret = event.currentTarget.selectionStart;
              const line = aiConfigLineAt(text, caret) ?? commandLineAt(text, caret);
              if (line === null) flash(`${MOD_KEY}+Enter: no command on this line.`);
              else void dispatchLine(line);
            }
          }}
        />
      ) : (
        <div className="tool-pane__rendered" onClick={onRenderedClick} role="presentation">
          <div className="tool-pane__text">
            {text.split("\n").map((line, index) =>
              line.trimStart().startsWith("#") ? (
                <h3 key={index} className="tool-pane__group">
                  {line.replace(/^\s*#+\s*/, "")}
                </h3>
              ) : (
                <PadLine key={index} line={line} index={index} />
              ),
            )}
          </div>
        </div>
      )}
    </div>
  );
}
