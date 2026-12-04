import { commandLineAt } from '@augeron/core';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowRight,
  Command,
  CornerDownLeft,
  Feather,
  Radio,
  RotateCcw,
  Sparkles,
} from 'lucide-react';
import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';
import { suggestCommands } from '../state/commandSuggestions';
import { parseCommandLine } from '../state/slashCommands';
import { rejectLine } from '../state/useWorkbenchStore';
import { isRepeatClick } from './clickGuard';
import type { Echo, EchoStatus } from './passageModel';
import { PaneSplitter } from './PaneSplitter';
import { PINNED, pinnedLine } from '../state/pinnedCommands';

interface CommandDeskProps {
  /** Runs one Oberon line (a command, a slash form already expanded, or a "->" pipeline) and fires the ember beam. */
  onCommand: (line: string, source?: HTMLElement) => void;
  echoes: Echo[];
  onReference: (coord: string) => void;
  onClearEvents: () => void;
  toolText: string;
  onToolText: (text: string) => void;
  soundEnabled: boolean;
  light: boolean;
  scanning: boolean;
  pad: number;
  padRange: { readonly min: number; readonly max: number };
  onPad: (pad: number) => void;
  onPadReset: () => void;
  padFromY: (y: number, top: number, height: number, offset: number) => number;
}

interface PadCommand {
  line: string;
  comment: string;
}

/** Badge text per run status. A note (the welcome entry) has no badge. */
const STATUS_LABELS: Record<Exclude<EchoStatus, 'note'>, string> = {
  ok: 'ok',
  error: 'error',
  rolledBack: 'rolled back',
};

const RITUALS: PadCommand[] = [
  { line: 'Spec.Audit', comment: 'read the signs' },
  { line: 'Spec.Tighten', comment: 'cut the filler' },
  { line: 'Cite.Verify', comment: 'test every thread' },
  { line: 'Outline.ExtractTasks', comment: 'list the obligations' },
  { line: 'Doc.InjectFlaw', comment: 'summon an anomaly' },
  { line: 'System.Undo', comment: 'return one step' },
];

const MANUSCRIPTS: PadCommand[] = [
  { line: 'Doc.Load(rfc)', comment: 'unseal the RFC' },
  { line: 'Doc.Load(brief)', comment: 'unseal the brief' },
  { line: 'Doc.Load(prd)', comment: 'unseal the PRD' },
  { line: 'Doc.Open', comment: 'read a local file' },
  { line: 'Edit.Source', comment: 'write in raw Markdown' },
  { line: 'System.Export', comment: 'carry out the audited copy' },
];

/** Shown when the command input is empty and focused. */
const STARTERS = ['/audit', 'Spec.Audit', '/view u', 'Cite.Verify', '/help'];

function clock(at: number | undefined): string {
  return at === undefined ? '' : new Date(at).toLocaleTimeString('en-GB', { hour12: false });
}

/**
 * One pad command. A plain click, a Ctrl/Cmd-click and a middle-click all run it. The second click of a double-click
 * does not run it again.
 */
function PadButton({
  line,
  label,
  className,
  disabled,
  onRun,
}: {
  line: string;
  label?: string;
  className: string;
  disabled?: boolean;
  onRun: (line: string, source: HTMLElement) => void;
}) {
  return (
    <button
      className={className}
      disabled={disabled}
      onMouseDown={(event: MouseEvent<HTMLButtonElement>) => {
        if (event.button !== 1) return;
        // Stops the browser's middle-click auto-scroll.
        event.preventDefault();
        if (!isRepeatClick(event.detail)) onRun(line, event.currentTarget);
      }}
      onAuxClick={(event) => {
        if (event.button === 1) event.preventDefault();
      }}
      onClick={(event) => {
        if (!isRepeatClick(event.detail)) onRun(line, event.currentTarget);
      }}
    >
      <span>{label ?? line}</span>
      <ArrowRight size={11} />
    </button>
  );
}

export function CommandDesk({
  onCommand,
  echoes,
  onReference,
  onClearEvents,
  toolText,
  onToolText,
  soundEnabled,
  light,
  scanning,
  pad,
  padRange,
  onPad,
  onPadReset,
  padFromY,
}: CommandDeskProps) {
  const columnRef = useRef<HTMLElement>(null);
  const padRef = useRef<HTMLElement>(null);
  const [query, setQuery] = useState('');
  const [focused, setFocused] = useState(false);
  const [selected, setSelected] = useState(0);
  const [saved, setSaved] = useState(true);
  const inputRef = useRef<HTMLInputElement>(null);
  const eventsRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLDivElement>(null);
  const [commandError, setCommandError] = useState('');
  const [errorNames, setErrorNames] = useState<readonly string[]>([]);
  const noteLines = toolText.split('\n');
  const noteLineCount = Math.max(5, noteLines.length);
  // The pad never wraps (the gutter needs one row per line), so it is as wide as its
  // longest line and the outer .pad-scroll scrolls sideways instead of clipping it.
  const noteCols = Math.max(20, ...noteLines.map((line) => line.length));
  const lineLabel = (offset: number) => String(noteLineCount + offset).padStart(2, '0');
  const typed = query.trim();
  const suggestions = typed ? suggestCommands(typed) : STARTERS;
  const listed = errorNames.length > 0 ? errorNames : suggestions;
  const hintFor = (name: string): string => {
    const parsed = parseCommandLine(name);
    return parsed.kind === 'run' && parsed.line !== name ? parsed.expansion : '';
  };

  useLayoutEffect(() => {
    const handleKey = (event: globalThis.KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (
        event.key === '/' &&
        !['INPUT', 'TEXTAREA'].includes(target.tagName) &&
        !target.isContentEditable
      ) {
        event.preventDefault();
        inputRef.current?.focus();
      }
      if (event.key === 'Escape') {
        setFocused(false);
        inputRef.current?.blur();
      }
    };
    const handleOutside = (event: PointerEvent) => {
      if (!searchRef.current?.contains(event.target as Node)) setFocused(false);
    };
    window.addEventListener('keydown', handleKey);
    window.addEventListener('pointerdown', handleOutside);
    return () => {
      window.removeEventListener('keydown', handleKey);
      window.removeEventListener('pointerdown', handleOutside);
    };
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => setSaved(true), 600);
    return () => clearTimeout(timer);
  }, [toolText]);

  useEffect(() => {
    eventsRef.current?.scrollTo({
      top: eventsRef.current.scrollHeight,
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches
        ? 'instant'
        : 'smooth',
    });
  }, [echoes]);

  function fill(name: string) {
    setQuery(name);
    setSelected(0);
    setCommandError('');
    setErrorNames([]);
    inputRef.current?.focus();
  }

  /** Enter runs the typed text, never the highlighted name. */
  function enterCommand() {
    const parsed = parseCommandLine(query);
    if (parsed.kind === 'empty') return;
    if (parsed.kind === 'error') {
      // A refused line still gets one System.Log entry, so the reader sees why nothing ran.
      rejectLine(query.trim(), parsed.message, parsed.suggestions);
      setCommandError(parsed.message);
      setErrorNames(parsed.suggestions);
      setFocused(true);
      return;
    }
    onCommand(parsed.line, inputRef.current ?? undefined);
    setQuery('');
    setSelected(0);
    setFocused(false);
    setCommandError('');
    setErrorNames([]);
    inputRef.current?.blur();
  }

  function onInputKey(event: KeyboardEvent<HTMLInputElement>) {
    const count = Math.max(1, listed.length);
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setSelected((value) => (value + 1) % count);
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      setSelected((value) => (value - 1 + count) % count);
    }
    if (event.key === 'Tab' && !event.shiftKey && focused && listed.length > 0) {
      event.preventDefault();
      const pick = listed[Math.min(selected, listed.length - 1)];
      if (pick !== undefined) fill(pick);
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      setQuery('');
      setCommandError('');
      setErrorNames([]);
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      // A held Enter repeats keydown. Only the first press runs.
      if (!event.repeat) enterCommand();
    }
  }

  function runRow(line: string, source: HTMLElement) {
    onCommand(line, source);
  }

  let row = 0;
  const nextLine = () => {
    row += 1;
    return lineLabel(row);
  };

  return (
    <section className="command-column" ref={columnRef} aria-label="Command desk and event stream">
      <div className="quick-command" ref={searchRef}>
        <span className="command-slash">/</span>
        <input
          ref={inputRef}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setSelected(0);
            setCommandError('');
            setErrorNames([]);
            setFocused(true);
          }}
          onFocus={() => setFocused(true)}
          placeholder="Whisper a command..."
          aria-label="Quick command"
          role="combobox"
          aria-expanded={focused}
          aria-controls="command-suggestions"
          aria-autocomplete="list"
          aria-activedescendant={focused && listed.length ? `suggestion-${selected}` : undefined}
          onKeyDown={onInputKey}
        />
        <button
          className="command-enter"
          onClick={() => (query ? enterCommand() : inputRef.current?.focus())}
          aria-label={query ? 'Run command' : 'Focus command input'}
        >
          {query ? <CornerDownLeft size={13} /> : <kbd>/</kbd>}
        </button>
        <AnimatePresence>
          {focused && (
            <motion.div
              className="command-suggestions"
              initial={{ opacity: 0, y: -5 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -5 }}
              transition={{ duration: 0.15 }}
            >
              <div className="suggestions-label">
                {typed ? 'MATCHING RITUALS' : 'A FEW WORDS HAVE POWER'}
                <span>ESC TO CLEAR</span>
              </div>
              <div role="listbox" id="command-suggestions" aria-label="Available commands">
                {listed.map((name, index) => (
                  <button
                    key={name}
                    id={`suggestion-${index}`}
                    role="option"
                    aria-selected={selected === index}
                    className={selected === index ? 'is-selected' : ''}
                    onPointerMove={() => setSelected(index)}
                    onClick={() => fill(name)}
                  >
                    <span>
                      <Sparkles size={12} />
                      {name}
                    </span>
                    <small>{hintFor(name)}</small>
                    <CornerDownLeft size={12} />
                  </button>
                ))}
                {!listed.length && (
                  <p className="no-suggestions">
                    {commandError || 'No ritual by that name. Try "/audit" or "/view u".'}
                  </p>
                )}
                {listed.length > 0 && commandError && (
                  <p className="no-suggestions">{commandError}</p>
                )}
              </div>
              <div className="suggestions-help">
                Chain rituals: <code>Spec.Audit -&gt; Cite.Verify</code>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <nav className="pin-rail" aria-label="Pinned commands">
        <span className="pin-rail-label" aria-hidden="true">
          PINNED
        </span>
        {PINNED.map((pin) => {
          const line = pinnedLine(pin, { soundEnabled, light });
          return (
            <button
              key={pin.id}
              className={`pin-token ${pin.tier === 'primary' ? 'is-primary' : ''} ${pin.id === 'Spec.Audit' && scanning ? 'is-scanning' : ''}`}
              title={`${line}: ${pin.hint}`}
              disabled={pin.id === 'Spec.Audit' && scanning}
              onMouseDown={(event: MouseEvent<HTMLButtonElement>) => {
                if (event.button !== 1) return;
                event.preventDefault();
                if (!isRepeatClick(event.detail)) onCommand(line, event.currentTarget);
              }}
              onAuxClick={(event) => {
                if (event.button === 1) event.preventDefault();
              }}
              onClick={(event) => {
                if (!isRepeatClick(event.detail)) onCommand(line, event.currentTarget);
              }}
            >
              {line}
            </button>
          );
        })}
      </nav>

      <section className="scriptorium" ref={padRef} aria-label="Editable command pad">
        <div className="desk-pane-heading">
          <div>
            <Feather size={13} strokeWidth={1.4} />
            <h2>THE SCRIPTORIUM</h2>
          </div>
          <span className="save-state" aria-live="polite">
            <i className={saved ? '' : 'is-saving'} />
            {saved ? 'Saved locally' : 'Saving...'}
          </span>
        </div>
        <div className="pad-scroll">
          <div className="editable-note-wrap">
            <div className="note-line-numbers" aria-hidden="true">
              {Array.from({ length: noteLineCount }, (_, index) => (
                <span key={index}>{String(index + 1).padStart(2, '0')}</span>
              ))}
            </div>
            <textarea
              spellCheck={false}
              aria-label="Editable command pad (System.Tool)"
              className="field-notes"
              value={toolText}
              rows={noteLineCount}
              cols={noteCols}
              onChange={(event) => {
                onToolText(event.target.value);
                setSaved(false);
              }}
              onKeyDown={(event) => {
                // Ctrl/Cmd+Enter runs the command on the line at the cursor.
                if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey) || event.repeat) return;
                event.preventDefault();
                const line = commandLineAt(event.currentTarget.value, event.currentTarget.selectionStart);
                if (line !== null) onCommand(line, event.currentTarget);
              }}
            />
          </div>
          <div className="pad-spacer" aria-hidden="true">
            <span>{nextLine()}</span>
          </div>
          <div className="pad-section-label">
            <span className="line-number" aria-hidden="true">
              {nextLine()}
            </span>
            <span># rituals</span>
            <span className="pad-section-hint">click to invoke</span>
          </div>
          {RITUALS.map((command) => (
            <div className="pad-command-row" key={command.line}>
              <span className="line-number" aria-hidden="true">
                {nextLine()}
              </span>
              <PadButton
                className={`ember-command ${command.line === 'Spec.Audit' && scanning ? 'is-scanning' : ''}`}
                line={command.line}
                disabled={command.line === 'Spec.Audit' && scanning}
                onRun={runRow}
              />
              <span className="command-comment">{command.comment}</span>
            </div>
          ))}
          <div className="pad-spacer" aria-hidden="true">
            <span>{nextLine()}</span>
          </div>
          <div className="pad-section-label">
            <span className="line-number" aria-hidden="true">
              {nextLine()}
            </span>
            <span># manuscripts</span>
          </div>
          {MANUSCRIPTS.map((command) => (
            <div className="pad-command-row" key={command.line}>
              <span className="line-number" aria-hidden="true">
                {nextLine()}
              </span>
              <PadButton className="ember-command" line={command.line} onRun={runRow} />
              <span className="command-comment">{command.comment}</span>
            </div>
          ))}
          <div className="pad-spacer" aria-hidden="true">
            <span>{nextLine()}</span>
          </div>
          <div className="pad-section-label">
            <span className="line-number" aria-hidden="true">
              {nextLine()}
            </span>
            <span># atmosphere</span>
          </div>
          <div className="pad-command-row">
            <span className="line-number" aria-hidden="true">
              {nextLine()}
            </span>
            <PadButton
              className={`ember-command ${soundEnabled ? 'sound-active' : ''}`}
              line={soundEnabled ? 'Audio.Off' : 'Audio.On'}
              onRun={runRow}
            />
            <span className="command-comment">
              {soundEnabled ? 'the room is breathing' : 'sound is sleeping'}
            </span>
          </div>
          <div className="pad-command-row">
            <span className="line-number" aria-hidden="true">
              {nextLine()}
            </span>
            <PadButton
              className="ember-command"
              line={light ? 'View.Theme(halloween)' : 'View.Theme(light)'}
              onRun={runRow}
            />
            <span className="command-comment">{light ? 'return to moonlight' : 'lift the veil'}</span>
          </div>
          <div className="pad-end-mark" aria-hidden="true">
            <span className="line-number">{nextLine()}</span>
            <span className="writing-caret" />
          </div>
        </div>
        <div className="pad-caption">
          <Command size={11} />
          <span>A word can change the room.</span>
          <span className="pad-filetype">augeron / system.tool</span>
        </div>
      </section>

      <PaneSplitter
        orientation="horizontal"
        label="Resize the pad and the echoes"
        value={pad}
        min={padRange.min}
        max={padRange.max}
        fromPointer={(e) => {
          const column = columnRef.current?.getBoundingClientRect();
          const top = padRef.current?.getBoundingClientRect().top ?? 0;
          return column ? padFromY(e.clientY, top, column.height, 0) : pad;
        }}
        onChange={onPad}
        onReset={onPadReset}
      />

      <section className="event-pane" aria-label="Chronological event stream">
        <div className="desk-pane-heading">
          <div>
            <Radio size={13} strokeWidth={1.4} />
            <h2>THE ECHOES</h2>
            <span className="event-count">{String(echoes.length).padStart(2, '0')}</span>
          </div>
          <button
            className="clear-events-button"
            onClick={onClearEvents}
            aria-label="Clear event stream"
            title="System.ClearLog · let the echoes fade"
          >
            <RotateCcw size={12} />
          </button>
        </div>
        <div
          className="event-stream"
          ref={eventsRef}
          role="log"
          aria-live="polite"
          aria-relevant="additions"
        >
          {echoes.map((echo, index) => (
            <motion.div
              key={echo.key}
              className={`event-entry event-entry--${echo.kind} event-entry--status-${echo.status}${
                index === echoes.length - 1 ? ' event-entry--latest' : ''
              }`}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: Math.max(0.48, 1 - (echoes.length - index - 1) * 0.12), y: 0 }}
              transition={{ duration: 0.4 }}
            >
              <time>{clock(echo.at)}</time>
              <div className="event-message">
                <span className="event-dot" />
                {echo.stages.length > 0 ? (
                  <>
                    <div className="echo-head">
                      {echo.stages.map((stage, stageIndex) => (
                        <Fragment key={stageIndex}>
                          {stageIndex > 0 && (
                            <span className="echo-arrow" aria-hidden="true">
                              →
                            </span>
                          )}
                          <span className="echo-rune">{stage}</span>
                        </Fragment>
                      ))}
                      {echo.status !== 'note' && (
                        <span className={`echo-status echo-status--${echo.status}`}>
                          {STATUS_LABELS[echo.status]}
                        </span>
                      )}
                    </div>
                    <p className="echo-summary">{echo.summary}</p>
                  </>
                ) : (
                  <p>
                    {echo.title}
                    {echo.status !== 'note' && (
                      <span className={`echo-status echo-status--${echo.status}`}>
                        {STATUS_LABELS[echo.status]}
                      </span>
                    )}{' '}
                    · {echo.summary}
                  </p>
                )}
                {echo.tally.length > 0 && (
                  <div className="echo-tally">
                    {echo.tally.map(({ type, count }) => (
                      <span key={type} className={`echo-flag echo-flag--${type.toLowerCase()}`}>
                        {type} ×{count}
                      </span>
                    ))}
                  </div>
                )}
                {echo.lines.map((line, lineIndex) =>
                  line.coord === undefined ? (
                    <p key={lineIndex}>{line.text}</p>
                  ) : (
                    <p key={lineIndex} className="echo-finding">
                      <span className="echo-coord">{line.coord}</span>{' '}
                      {line.tags.map((tag) => (
                        <Fragment key={tag}>
                          <span className={`echo-tag echo-tag--${tag.toLowerCase()}`}>{tag}</span>{' '}
                        </Fragment>
                      ))}
                      {line.text}
                    </p>
                  ),
                )}
                {echo.refs.length > 0 && (
                  <div className="event-references">
                    {echo.refs.map((coord) => (
                      <button
                        key={coord}
                        onClick={() => onReference(coord)}
                        aria-label={`Read section ${coord}`}
                      >
                        {coord}
                        <ArrowRight size={9} />
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </motion.div>
          ))}
          <div className="listening-indicator">
            <i />
            <span>
              {scanning ? 'Something is moving between the lines...' : 'The workbench is listening.'}
            </span>
          </div>
        </div>
      </section>
    </section>
  );
}
