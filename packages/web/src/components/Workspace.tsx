import { flattenNodes, projectTree, scoreDocument } from '@augeron/core';
import { motion, useReducedMotion } from 'framer-motion';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { playCue } from '../audio/soundscape';
import {
  cancelSourceEdit,
  clearSelection,
  dispatchLine,
  finishSourceEdit,
  getState,
  logKey,
  loggedAt,
  openSplit,
  closeSplit,
  setSelection,
  setSourceDraft,
  setToolText,
  useWorkbench,
} from '../state/useWorkbenchStore';
import { CommandArcs, type Arc } from './CommandArc';
import { PaneSplitter } from './PaneSplitter';
import {
  DEFAULT_PANES,
  MAIN_RANGE,
  PAD_RANGE,
  loadPanes,
  mainFromPointer,
  padFromPointer,
  savePanes,
  type PaneSizes,
} from '../state/paneSizes';
import { CommandDesk } from './CommandDesk';
import { Manuscript } from './Manuscript';
import { flagsById } from './lanternModel';
import {
  echoOf,
  passagesFromBrief,
  passagesFromProjection,
  totalFlags,
  type Passage,
} from './passageModel';
import { noteRevealFailure, revealNode } from './revealNode';

/** The most echoes the stream draws at once. */
const ECHO_LIMIT = 80;
/** The shortest time the audit lantern stays lit, so a fast audit still shows. */
const MIN_SCAN_MS = 600;

interface WorkspaceProps {
  onExit: () => void;
  light: boolean;
}

export function Workspace({ onExit, light }: WorkspaceProps) {
  const reducedMotion = useReducedMotion();
  const tree = useWorkbench((s) => s.wb.history.present);
  const view = useWorkbench((s) => s.wb.activeViewSpec);
  const level = useWorkbench((s) => s.wb.activeLevel);
  const brief = useWorkbench((s) => s.wb.activeBrief);
  const selectedIds = useWorkbench((s) => s.wb.selectedNodeIds);
  const log = useWorkbench((s) => s.wb.log);
  const welcome = useWorkbench((s) => s.wb.welcome);
  const splitCoord = useWorkbench((s) => s.splitCoord);
  const sourceEdit = useWorkbench((s) => s.sourceEdit);
  const sourceDraft = useWorkbench((s) => s.sourceDraft);
  const toolText = useWorkbench((s) => s.toolText);
  const auditActive = useWorkbench((s) => s.auditActive);
  const audioOn = useWorkbench((s) => s.audioOn);
  const pulse = useWorkbench((s) => s.pulse);

  const [scanning, setScanning] = useState(false);
  const [dread, setDread] = useState(false);
  const [arcs, setArcs] = useState<Arc[]>([]);
  const [mobileDesk, setMobileDesk] = useState(false);
  const workspaceRef = useRef<HTMLElement>(null);
  const [panes, setPanes] = useState<PaneSizes>(() =>
    loadPanes(typeof localStorage === 'undefined' ? undefined : localStorage),
  );
  useEffect(() => {
    const timer = setTimeout(
      () => savePanes(typeof localStorage === 'undefined' ? undefined : localStorage, panes),
      250,
    );
    return () => clearTimeout(timer);
  }, [panes]);
  const readerRef = useRef<HTMLDivElement>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  function later(action: () => void, delay: number) {
    const timer = setTimeout(() => {
      action();
      timers.current = timers.current.filter((current) => current !== timer);
    }, delay);
    timers.current.push(timer);
  }

  const passages = useMemo(
    () =>
      brief !== undefined
        ? passagesFromBrief(tree, brief)
        : passagesFromProjection(projectTree(tree, view, level), tree),
    [tree, view, level, brief],
  );
  const allNodes = useMemo(() => flattenNodes(tree), [tree]);
  const flagCount = useMemo(() => totalFlags(tree), [tree]);
  const score = useMemo(
    () => (auditActive ? scoreDocument(tree, flagsById(tree)).score : null),
    [auditActive, tree],
  );
  const echoes = useMemo(() => {
    const entries = log.length > 0 ? log : [welcome];
    return entries.slice(-ECHO_LIMIT).map((entry) => echoOf(entry, logKey(entry), loggedAt.get(entry), tree));
  }, [log, welcome, tree]);

  const splitNode = splitCoord === null ? undefined : allNodes.find((node) => node.coordinate === splitCoord);
  const splitPassage = useMemo<Passage | undefined>(() => {
    if (!splitNode) return undefined;
    return passagesFromProjection([{ node: splitNode, displayText: splitNode.rawText, collapsed: false, truncated: false, children: [] }], tree)[0];
  }, [splitNode, tree]);

  // Doc.InjectFlaw draws a short crimson edge pulse.
  const flawNonce = pulse !== null && pulse.stages.includes('Doc.InjectFlaw') ? pulse.nonce : 0;
  useEffect(() => {
    if (flawNonce === 0) return;
    setDread(true);
    const timer = setTimeout(() => setDread(false), 200);
    return () => clearTimeout(timer);
  }, [flawNonce]);

  function openReference(coord: string) {
    openSplit(coord);
    if (window.innerWidth <= 700)
      workspaceRef.current?.scrollTo({ left: 0, behavior: reducedMotion ? 'instant' : 'smooth' });
  }

  function stepSplit(delta: number) {
    if (allNodes.length === 0) return;
    const at = allNodes.findIndex((node) => node.coordinate === splitCoord);
    const next = allNodes[(at + delta + allNodes.length) % allNodes.length];
    if (next) openSplit(next.coordinate);
  }

  function reveal(coord: string) {
    const node = allNodes.find((candidate) => candidate.coordinate === coord);
    if (!node) return;
    const onSheet = brief === undefined && passages.some((passage) => passage.nodeId === node.id);
    void revealNode({ id: node.id, coordinate: coord, onSheet }).then(
      (found) => {
        if (!found) noteRevealFailure(coord);
      },
      () => noteRevealFailure(coord),
    );
  }

  function selectPassage(passage: Passage) {
    if (passage.nodeId === null) return;
    const current = getState().wb.selectedNodeIds;
    if (current.length === 1 && current[0] === passage.nodeId) clearSelection();
    else setSelection([passage.nodeId], '');
  }

  /** Fires the ember beam from the source toward the selected paragraph, or the first one in view. */
  function launchArc(source?: HTMLElement) {
    const bounds = readerRef.current?.getBoundingClientRect();
    if (!bounds) return;
    const selectedId = getState().wb.selectedNodeIds[0];
    const all = [...(readerRef.current?.querySelectorAll<HTMLElement>('[data-passage-id]') ?? [])];
    let target = selectedId ? all.find((element) => element.dataset.passageId === selectedId) : undefined;
    const targetBounds = target?.getBoundingClientRect();
    if (
      !targetBounds ||
      targetBounds.top >= bounds.bottom - 45 ||
      targetBounds.bottom < bounds.top + 35
    ) {
      target = all.find((element) => {
        const rect = element.getBoundingClientRect();
        return rect.top < bounds.bottom - 45 && rect.bottom > bounds.top + 50;
      });
    }
    const rect = target?.getBoundingClientRect();
    const from = source?.getBoundingClientRect();
    const arc: Arc = {
      id: Date.now() + Math.random(),
      x1: from ? from.left + from.width / 2 : window.innerWidth * 0.8,
      y1: from ? from.top + from.height / 2 : window.innerHeight * 0.35,
      x2: rect ? rect.left + rect.width * 0.45 : bounds.left + bounds.width * 0.5,
      y2: rect
        ? Math.min(bounds.bottom - 30, Math.max(bounds.top + 30, rect.top + 65))
        : bounds.top + 80,
    };
    setArcs((current) => [...current.slice(-3), arc]);
    later(() => setArcs((current) => current.filter((item) => item.id !== arc.id)), 1200);
  }

  /** Runs one Oberon line through the store, with the beam and the audit lantern. */
  function runCommand(line: string, source?: HTMLElement) {
    launchArc(source);
    playCue('chime');
    const audit = /\bSpec\.Audit\b/.test(line);
    const started = Date.now();
    if (audit) setScanning(true);
    const settle = () => {
      if (!audit) return;
      later(() => setScanning(false), Math.max(0, MIN_SCAN_MS - (Date.now() - started)));
    };
    dispatchLine(line).then(settle, settle);
  }

  return (
    <>
      <motion.main
        ref={workspaceRef}
        onScroll={() =>
          setMobileDesk((workspaceRef.current?.scrollLeft || 0) > window.innerWidth * 0.3)
        }
        className="workspace"
        style={
          {
            '--col-main': `${panes.main}fr`,
            '--col-side': `${100 - panes.main}fr`,
            '--main-pct': `${panes.main}%`,
            '--pad-basis': `${panes.pad}%`,
          } as CSSProperties
        }
        initial={reducedMotion ? false : { opacity: 0, filter: 'blur(9px)', scale: 0.99 }}
        animate={{ opacity: 1, filter: 'blur(0px)', scale: 1 }}
        exit={{ opacity: 0, filter: 'blur(8px)' }}
        transition={{ duration: reducedMotion ? 0.01 : 0.7 }}
      >
        <Manuscript
          title={tree.title}
          nodeCount={allNodes.length}
          flagCount={flagCount}
          score={score}
          view={brief !== undefined ? null : level !== undefined ? null : view}
          onFilter={(code) => void dispatchLine(`View.Spec(${code})`)}
          passages={passages}
          selectedIds={selectedIds}
          onSelect={selectPassage}
          onReference={openReference}
          splitPassage={splitPassage}
          splitMissing={splitCoord !== null && !splitNode ? splitCoord : null}
          onSplitStep={stepSplit}
          onSplitClose={closeSplit}
          onReveal={reveal}
          onExit={onExit}
          onCommand={runCommand}
          scanning={scanning}
          readerRef={readerRef}
          sourceEdit={sourceEdit}
          sourceDraft={sourceDraft}
          onDraft={setSourceDraft}
          onSourceDone={finishSourceEdit}
          onSourceCancel={cancelSourceEdit}
        />
        <PaneSplitter
          orientation="vertical"
          label="Resize the manuscript and the command desk"
          value={panes.main}
          min={MAIN_RANGE.min}
          max={MAIN_RANGE.max}
          fromPointer={(e) => {
            const box = workspaceRef.current?.getBoundingClientRect();
            return box ? mainFromPointer(e.clientX, box.left, box.width) : panes.main;
          }}
          onChange={(main) => setPanes((p) => ({ ...p, main }))}
          onReset={() => setPanes((p) => ({ ...p, main: DEFAULT_PANES.main }))}
          className="pane-splitter--main"
        />
        <CommandDesk
          pad={panes.pad}
          padRange={PAD_RANGE}
          onPad={(pad) => setPanes((p) => ({ ...p, pad }))}
          onPadReset={() => setPanes((p) => ({ ...p, pad: DEFAULT_PANES.pad }))}
          padFromY={padFromPointer}
          onCommand={runCommand}
          echoes={echoes}
          onReference={openReference}
          onClearEvents={() => void dispatchLine('System.ClearLog')}
          toolText={toolText}
          onToolText={setToolText}
          soundEnabled={audioOn}
          light={light}
          scanning={scanning}
        />
      </motion.main>
      <CommandArcs arcs={arcs} />
      <div className={`blood-vignette ${dread ? 'is-visible' : ''}`} aria-hidden="true" />
      <button
        className="mobile-pane-switch"
        onClick={() =>
          workspaceRef.current?.scrollTo({
            left: mobileDesk ? 0 : workspaceRef.current.scrollWidth,
            behavior: reducedMotion ? 'instant' : 'smooth',
          })
        }
      >
        {mobileDesk ? <ArrowLeft size={12} /> : null}
        {mobileDesk ? 'Manuscript' : 'Rituals'}
        {!mobileDesk ? <ArrowRight size={12} /> : null}
      </button>
    </>
  );
}
