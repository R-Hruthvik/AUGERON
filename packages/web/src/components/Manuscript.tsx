import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  BookOpen,
  ChevronDown,
  CircleCheck,
  ScanLine,
  Sparkles,
  TriangleAlert,
  X,
} from 'lucide-react';
import { useLayoutEffect, useRef, useState, type DragEvent, type RefObject } from 'react';
import { loadDroppedFile } from '../state/useWorkbenchStore';
import { FLAG_LABELS, VIEW_FILTERS, type Passage } from './passageModel';
import { CompassRose } from './Engravings';

interface ManuscriptProps {
  title: string;
  nodeCount: number;
  flagCount: number;
  /** The Spec.Audit score, or null until the document has been audited. */
  score: number | null;
  /** The active View-Spec code, or null while Brief mode replaces the view. */
  view: string | null;
  onFilter: (code: string) => void;
  passages: Passage[];
  selectedIds: readonly string[];
  onSelect: (passage: Passage) => void;
  onReference: (coord: string) => void;
  splitPassage: Passage | undefined;
  /** The coordinate pinned in the split reader when it is not in this document. */
  splitMissing: string | null;
  onSplitStep: (delta: number) => void;
  onSplitClose: () => void;
  onReveal: (coord: string) => void;
  onExit: () => void;
  onCommand: (line: string, source?: HTMLElement) => void;
  scanning: boolean;
  readerRef: RefObject<HTMLDivElement>;
  sourceEdit: boolean;
  sourceDraft: string;
  onDraft: (text: string) => void;
  onSourceDone: () => void;
  onSourceCancel: () => void;
}

function wordCount(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

export function Manuscript({
  title,
  nodeCount,
  flagCount,
  score,
  view,
  onFilter,
  passages,
  selectedIds,
  onSelect,
  onReference,
  splitPassage,
  splitMissing,
  onSplitStep,
  onSplitClose,
  onReveal,
  onExit,
  onCommand,
  scanning,
  readerRef,
  sourceEdit,
  sourceDraft,
  onDraft,
  onSourceDone,
  onSourceCancel,
}: ManuscriptProps) {
  const [expanded, setExpanded] = useState<string[]>([]);
  const headingRef = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
  }, []);
  const warnings = flagCount;
  const visiblePassages = passages;
  const structure = view === 'h';
  const firstLineView = view === 'f';
  const activeLabel = VIEW_FILTERS.find((item) => item.code === view)?.label ?? null;
  const headingNumbers = new Map<string, number>();
  passages.forEach((passage, index) => headingNumbers.set(passage.key, index + 1));

  // A Markdown file dropped on the document opens through Doc.Open, the same path as the file picker.
  const onDragOver = (event: DragEvent<HTMLElement>) => {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  };
  const onDrop = (event: DragEvent<HTMLElement>) => {
    const file = event.dataTransfer.files[0];
    if (!file) return;
    event.preventDefault();
    void loadDroppedFile(file);
  };

  return (
    <section className="manuscript-column" aria-label="Manuscript reader" onDragOver={onDragOver} onDrop={onDrop}>
      <div className="manuscript-ribbon">
        <div className="manuscript-ribbon-top">
          <button
            className="workspace-wordmark"
            onClick={onExit}
            title="Return to the threshold"
            aria-label="AUGERON, return to workbench entrance"
          >
            <img className="workspace-seal" src="/brand/augeron-seal-256.webp" width={38} height={38} alt="" />
            AUGERON
            <span>
              <ArrowLeft size={12} />
            </span>
          </button>
          <span className="ribbon-separator" />
          <span className="ribbon-document-name" title={title}>
            {title}
          </span>
          <div
            className={`health-indicator ${scanning ? 'is-scanning' : ''}`}
            title={
              score === null
                ? `Run Spec.Audit to score this document. ${warnings} flags so far.`
                : `${score}% integrity, ${warnings} unresolved flags`
            }
          >
            {scanning ? <ScanLine size={14} /> : <span className="health-dot" />}
            <span>{scanning ? 'Reading the signs' : 'Integrity'}</span>
            <strong>
              {scanning ? '...' : score === null ? '\u2014' : score}
              <small>{scanning || score === null ? '' : '%'}</small>
            </strong>
          </div>
        </div>
        <div className="filter-ribbon" role="tablist" aria-label="Manuscript view">
          {VIEW_FILTERS.map((item) => (
            <button
              key={item.label}
              id={`view-${item.label.toLowerCase().replace(/\s/g, '-')}`}
              role="tab"
              aria-selected={view === item.code}
              aria-controls="manuscript-passages"
              tabIndex={view === item.code || (view === null && item.code === 'a') ? 0 : -1}
              onClick={() => onFilter(item.code)}
              onKeyDown={(event) => {
                if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
                event.preventDefault();
                const current = VIEW_FILTERS.findIndex((candidate) => candidate.code === item.code);
                const next =
                  event.key === 'Home'
                    ? 0
                    : event.key === 'End'
                      ? VIEW_FILTERS.length - 1
                      : (current + (event.key === 'ArrowRight' ? 1 : -1) + VIEW_FILTERS.length) %
                        VIEW_FILTERS.length;
                onFilter(VIEW_FILTERS[next]!.code);
                (
                  event.currentTarget.parentElement?.querySelectorAll('button')[next] as
                    HTMLButtonElement | undefined
                )?.focus();
              }}
              className={`filter-button ${view === item.code ? 'is-active' : ''}`}
            >
              {item.label}
              {item.label === 'Warnings' && warnings > 0 && (
                <span className="filter-count">{warnings}</span>
              )}
              {view === item.code && (
                <motion.span
                  className="filter-underline"
                  layoutId="active-filter"
                  transition={{ type: 'spring', bounce: 0.15, duration: 0.45 }}
                />
              )}
            </button>
          ))}
          <BookOpen size={14} className="filter-book" aria-hidden="true" />
        </div>
      </div>

      <div className="manuscript-scroll" ref={readerRef} data-doc-scroll>
        <article className={`document-paper ${structure ? 'structure-view' : ''}`}>
          <header className="document-heading">
            <div className="document-eyebrow">
              <span>
                NLS SPECIFICATION / {nodeCount} {nodeCount === 1 ? 'NODE' : 'NODES'}
              </span>
              <CompassRose />
            </div>
            <h1 ref={headingRef} tabIndex={-1}>
              {title}
            </h1>
            <p className="document-subtitle">Addressed by § coordinate.</p>
            <div className="document-byline">
              <span>{activeLabel ?? 'Brief'}</span>
              <span>
                {warnings} {warnings === 1 ? 'flag' : 'flags'}
              </span>
            </div>
            <div className="document-rule">
              <span />
            </div>
          </header>

          {sourceEdit ? (
            <div className="source-editor">
              <textarea
                className="field-notes source-editor-area"
                value={sourceDraft}
                spellCheck={false}
                aria-label="Document source (Markdown)"
                onChange={(event) => onDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') onSourceCancel();
                }}
              />
              <div className="source-editor-actions">
                <button className="ember-command" onClick={onSourceDone}>
                  <span>Edit.Done</span>
                  <ArrowRight size={11} />
                </button>
                <button className="ember-command" onClick={onSourceCancel}>
                  <span>Cancel</span>
                  <ArrowRight size={11} />
                </button>
              </div>
            </div>
          ) : (
            <div
              className="passage-list"
              id="manuscript-passages"
              role="tabpanel"
              aria-labelledby={`view-${(activeLabel ?? 'All').toLowerCase().replace(/\s/g, '-')}`}
            >
              <AnimatePresence initial={false} mode="popLayout">
                {visiblePassages.map((passage, index) => {
                  const firstLine =
                    firstLineView && !passage.heading && !expanded.includes(passage.key);
                  const selected = passage.nodeId !== null && selectedIds.includes(passage.nodeId);
                  const hidden = passage.hiddenWords || wordCount(passage.body);
                  return (
                    <motion.section
                      key={passage.key}
                      layout="position"
                      id={`passage-${passage.key.replace(/[^\w-]/g, '-')}`}
                      data-passage-id={passage.key}
                      data-coord={passage.coord}
                      className={`passage ${selected ? 'passage--active' : ''} ${index === 0 ? 'passage--first' : ''}`}
                      initial={{ opacity: 0, height: 0, filter: 'blur(6px)' }}
                      animate={{ opacity: 1, height: 'auto', filter: 'blur(0px)' }}
                      exit={{ opacity: 0, height: 0, filter: 'blur(7px)', marginBottom: 0 }}
                      transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
                      onClick={() => onSelect(passage)}
                    >
                      <button
                        className="section-gutter"
                        onClick={(event) => {
                          event.stopPropagation();
                          onReference(passage.coord);
                        }}
                        aria-label={`Open section ${passage.coord} in split reader`}
                      >
                        <span>&sect;</span>
                        {passage.coord.replace(/^\u00a7/, '')}
                      </button>
                      <div className="passage-content">
                        {passage.heading && (
                          <h2>
                            <span className="section-heading-number">
                              {String(headingNumbers.get(passage.key) ?? index + 1).padStart(2, '0')}
                            </span>
                            {passage.title}
                            {passage.keyLine && (
                              <span className="key-mark" title="Key line">
                                <Sparkles size={10} />
                              </span>
                            )}
                          </h2>
                        )}
                        {!passage.heading && (
                          <motion.div className="passage-prose" layout>
                            <p className="first-line">
                              {passage.firstLine}
                              {passage.keyLine && (
                                <span className="key-mark" title="Key line">
                                  <Sparkles size={10} />
                                </span>
                              )}
                            </p>
                            <AnimatePresence initial={false}>
                              {!firstLine && !structure && (passage.body || passage.refs.length > 0) && (
                                <motion.div
                                  className="passage-body-wrap"
                                  initial={{ height: 0, opacity: 0 }}
                                  animate={{ height: 'auto', opacity: 1 }}
                                  exit={{ height: 0, opacity: 0, filter: 'blur(4px)' }}
                                  transition={{ duration: 0.4 }}
                                >
                                  {passage.body && <p className="passage-body">{passage.body}</p>}
                                  {passage.refs.map((ref) => (
                                    <button
                                      key={ref}
                                      className="inline-reference"
                                      onClick={(event) => {
                                        event.stopPropagation();
                                        onReference(ref);
                                      }}
                                    >
                                      See {ref}
                                      <ArrowUp size={10} />
                                    </button>
                                  ))}
                                </motion.div>
                              )}
                            </AnimatePresence>
                            {firstLine && hidden > 0 && (
                              <button
                                className="ghost-word-badge"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  setExpanded((current) => [...current, passage.key]);
                                }}
                                aria-label={`Expand ${hidden} hidden words in section ${passage.coord}`}
                              >
                                [+{hidden}w]
                                <ChevronDown size={11} />
                              </button>
                            )}
                          </motion.div>
                        )}
                        {!structure && (
                          <AnimatePresence initial={false}>
                            {passage.flags.map((flag, flagIndex) => {
                              const critical =
                                flag.type === 'CONTRADICTION' || flag.type === 'BROKEN_REF';
                              const target = flag.relatedCoordinate ?? passage.coord;
                              return (
                                <motion.button
                                  key={`${flag.type}-${flagIndex}`}
                                  className={`inline-alert ${critical ? 'inline-alert--injected' : ''}`}
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    onReference(target);
                                  }}
                                  initial={{ opacity: 0, height: 0, x: -4 }}
                                  animate={{ opacity: 1, height: 'auto', x: 0 }}
                                  exit={{ opacity: 0, height: 0 }}
                                  transition={{ duration: 0.3 }}
                                >
                                  <TriangleAlert size={14} strokeWidth={1.4} />
                                  <span>
                                    <strong>{FLAG_LABELS[flag.type]}</strong>
                                    {flag.message}
                                  </span>
                                  <span className="alert-section">{target}</span>
                                </motion.button>
                              );
                            })}
                          </AnimatePresence>
                        )}
                      </div>
                    </motion.section>
                  );
                })}
              </AnimatePresence>
              {visiblePassages.length === 0 && (
                <motion.div
                  className="quiet-manuscript"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                >
                  <CircleCheck size={23} strokeWidth={1} />
                  {nodeCount === 0 ? (
                    <>
                      <h2>The page is blank.</h2>
                      <p>Open a Markdown file, write with Edit.Source, or load a specimen.</p>
                      <button onClick={(event) => onCommand('Doc.Open', event.currentTarget)}>
                        Doc.Open
                        <ArrowRight size={13} />
                      </button>
                    </>
                  ) : (
                    <>
                      <h2>The pages are quiet.</h2>
                      <p>Nothing in this view.</p>
                      <button onClick={() => onFilter('a')}>
                        Return to all passages
                        <ArrowRight size={13} />
                      </button>
                    </>
                  )}
                </motion.div>
              )}
            </div>
          )}
          <div className="manuscript-colophon" aria-hidden="true">
            <span />
            <CompassRose />
            <span />
          </div>
        </article>
      </div>

      <AnimatePresence>
        {(splitPassage || splitMissing) && (
          <motion.aside
            className="split-reader"
            aria-label="Split reader"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 258, opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
          >
            <div className="split-reader-header">
              <div>
                <BookOpen size={13} />
                <span>SPLIT READER</span>
                <span className="split-subtitle">A thread, followed.</span>
              </div>
              <button
                className="icon-button"
                onClick={onSplitClose}
                aria-label="Close split reader"
              >
                <X size={15} />
              </button>
            </div>
            <div className="split-reader-body" key={splitPassage?.key ?? splitMissing}>
              <div className="split-title-row">
                <span className="split-section-code">{splitPassage?.coord ?? splitMissing}</span>
                <h2>
                  {splitPassage
                    ? splitPassage.heading
                      ? splitPassage.title
                      : 'Passage'
                    : 'Not in this document'}
                </h2>
                <div className="split-directions">
                  <button
                    className="icon-button"
                    onClick={() => onSplitStep(-1)}
                    aria-label="Previous passage"
                  >
                    <ArrowUp size={13} />
                  </button>
                  <button
                    className="icon-button"
                    onClick={() => onSplitStep(1)}
                    aria-label="Next passage"
                  >
                    <ArrowDown size={13} />
                  </button>
                </div>
              </div>
              {splitPassage ? (
                <p>
                  <strong>{splitPassage.heading ? splitPassage.title : splitPassage.firstLine}</strong>{' '}
                  {splitPassage.body}
                </p>
              ) : (
                <p>{splitMissing} is not in this document.</p>
              )}
              {splitPassage && (
                <button className="reveal-passage" onClick={() => onReveal(splitPassage.coord)}>
                  Jump to {splitPassage.coord}
                  <ArrowRight size={12} />
                </button>
              )}
            </div>
          </motion.aside>
        )}
      </AnimatePresence>
    </section>
  );
}
