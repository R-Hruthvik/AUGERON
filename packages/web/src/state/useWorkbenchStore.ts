import { useSyncExternalStore } from "react";
import {
  BUILTIN_REGISTRY,
  COMMENT_ID_PATTERN,
  COMMENT_MAX_CHARS,
  COORDINATE_PATTERN,
  applyFlags,
  auditScope,
  commit,
  computeAuditFlags,
  coordinatesMentioned,
  createWorkbenchState,
  flattenNodes,
  nliCandidatePairs,
  parseDocument,
  renderNliReport,
  buildAuditedExport,
  buildReviewExport,
  compareDocuments,
  rebuildDocument,
  renderComparison,
  replacePresent,
  runLine,
  serializeTree,
  splitPipeline,
  type DocumentTree,
  type LogEntry,
  type ReviewComment,
  type ReviewMarks,
  type WorkbenchState,
} from "@augeron/core";
import { FIXTURES, isFixtureName } from "../fixtures";
import {
  isLlmConfigured,
  isNliReady,
  llmEndpoint,
  reviewAudit,
  scoreNliPairs,
  setLlmKey,
} from "../adapters/optionalLlmAdapter";
import { THEMES, applyTheme, isThemeName, savedTheme, type ThemeName } from "../theme";
import { playCue, setAudioEnabled, type Cue } from "../audio/soundscape";
import { idbGet, idbSet } from "./idbStore";

/** The localStorage key of the workbench payload, the fallback copy. */
const STORAGE_KEY = "augeron.workbench.v1";
/** The IndexedDB key of the workbench payload, in the "state" store of the "augeron" database. */
const IDB_KEY = "workbench.v1";
/** localStorage keeps a fallback copy only while the payload is smaller than this many bytes (1 MiB). */
const LOCAL_FALLBACK_LIMIT = 1024 * 1024;
const HIGHLIGHT_MS = 1200;
const UI_ONLY_ACTIONS = new Set(["Edit.Source", "Edit.Done"]);
/** Commands the web layer handles itself, outside the core registry. */
const WEB_ONLY_TOKENS = [
  "Doc.Load",
  "Doc.Open",
  "Doc.Compare",
  "AI.Config",
  "AI.Nli",
  "Edit.Source",
  "Edit.Done",
  "View.Theme",
  "Exhume.Workbench",
  "System.Veil",
  "Audio.On",
  "Audio.Off",
] as const;
const VEIL_KEY = "augeron.veil.seen";
const RUNNABLE_TOKENS: ReadonlySet<string> = new Set([...BUILTIN_REGISTRY.keys(), ...WEB_ONLY_TOKENS]);

/** True when `Module.Action` names a command that can actually run, so other text never renders as a button. */
export function isRunnableToken(moduleAction: string): boolean {
  return RUNNABLE_TOKENS.has(moduleAction);
}
const LOAD_TOKEN = /^Doc\.Load\(([^)]*)\)$/;
const CONFIG_TOKEN = /^AI\.Config\(([^)]*)\)$/;
const CONFIG_ARG = /AI\.Config\([^)]*\)/g;
const THEME_TOKEN = /^View\.Theme\(([^)]*)\)$/;
export const EXPORT_FILENAME = "augeron-audited-spec.md";
export const REVIEW_EXPORT_FILENAME = "augeron-review.md";
/** The largest file Doc.Open or a drop will load. It matches the MCP server's 200 KB input cap. */
export const MAX_OPEN_BYTES = 200 * 1024;
const OPEN_ACCEPT = ".md,.markdown,.mdown,.txt,text/markdown,text/plain";
const OPENABLE_NAME = /\.(md|markdown|mdown|txt)$/i;

/** Pulse color: crimson for injected flaws or contradictions, teal for rewrites, amber otherwise. */
export type PulseTone = "default" | "danger" | "tighten";

export interface Pulse {
  /** Coordinate of the primary target node, or null when nothing is selected. */
  source: string | null;
  /** DOM id of the invoked command token, used for pulse targeting. */
  commandId: string | null;
  /** Coordinates that the command output mentions. */
  affected: string[];
  tone: PulseTone;
  /** Pipeline stages of the command that produced this pulse, e.g. ["Spec.Audit"]. */
  stages: string[];
  nonce: number;
}

export interface UiState {
  wb: WorkbenchState;
  /** Coordinate pinned in the split companion pane, or null when closed. */
  splitCoord: string | null;
  /** True while the Document Track shows raw Markdown. */
  sourceEdit: boolean;
  /** Raw Markdown in the editor while sourceEdit is true. */
  sourceDraft: string;
  /** Text of the System.Tool pad. */
  toolText: string;
  pulse: Pulse | null;
  /**
   * True once Spec.Audit has run on the current document. While true, text-changing commands
   * re-apply the audit so flag strips do not silently disappear. Doc.Load resets it.
   */
  auditActive: boolean;
  /** Coordinates highlighted after a command. Cleared after HIGHLIGHT_MS. */
  highlight: ReadonlySet<string>;
  /** Pulse nonce of the last successful Spec.Audit run. Each run replays the flag drop-in. */
  auditNonce: number;
  /** True while the Threshold Veil entry chamber covers the workbench. */
  veilOpen: boolean;
  /** True when procedural WebAudio cues are on. Off by default and never persisted. */
  audioOn: boolean;
  /** The active theme. Set by View.Theme(name), and by the saved choice on load. */
  theme: ThemeName;
}

const EMPTY_HIGHLIGHT: ReadonlySet<string> = new Set<string>();

/** Time each log entry was added, keyed by the entry object. Not persisted. */
export const loggedAt = new WeakMap<LogEntry, number>();

/**
 * Every pad text shipped before the grouped layout. A saved pad equal to one of them was never
 * edited, so it is upgraded to the new default. An edited pad is kept as is.
 */
const CORE_PAD = [
  "Spec.Audit",
  "Spec.Tighten",
  "Cite.Verify",
  "Outline.ExtractTasks",
  "Spec.Audit -> Outline.ExtractTasks",
  "Cite.Verify -> View.Spec(u)",
  "Doc.InjectFlaw -> Spec.Audit -> Outline.ExtractTasks",
];
const VIEWS = "View.Spec(a)  View.Spec(h)  View.Spec(f)  View.Spec(u)  View.Spec(r)";
const LOADS = "Doc.Load(rfc)  Doc.Load(brief)  Doc.Load(prd)";
const THEMES_LINE = "View.Theme(light)  View.Theme(dark)";
const SYSTEM = "System.Undo  System.Redo  System.Export  System.ClearLog";
/** The default pad before Find.Look, Link.Back, Help.Show, Tool.Check, and System.History were added. */
const PREVIOUS_DEFAULT_TOOL_TEXT = [
  "# X-RAY VIEWS",
  "View.Spec(a)  View.Spec(h)  View.Spec(f)  View.Spec(u)  View.Spec(r)",
  "View.Level(1)  View.Level(2)",
  "View.Brief(2)",
  "Cite.Verify -> View.Spec(u)",
  "",
  "# DISSECT & REFINE",
  "Spec.Audit  Spec.Tighten  Cite.Verify  Outline.ExtractTasks  Spec.Ledger",
  "Spec.Audit -> Outline.ExtractTasks",
  "Doc.InjectFlaw -> Spec.Audit -> Outline.ExtractTasks",
  "",
  "# ARCHIVE & REALM",
  "Doc.Load(rfc)  Doc.Load(brief)  Doc.Load(prd)",
  "System.Undo  System.Redo  System.Export  System.ClearLog",
  "View.Theme(exhumed)  View.Theme(paper)",
  "Audio.On  Audio.Off  System.Veil",
].join("\n");
/** The default pad before the grouped, annotated layout. A saved pad equal to it is upgraded. */
const PRE_REDESIGN_TOOL_TEXT = [
  "# X-RAY VIEWS",
  "View.Spec(a)  View.Spec(h)  View.Spec(f)  View.Spec(u)  View.Spec(r)",
  "View.Level(1)  View.Level(2)",
  "View.Brief(2)",
  "Cite.Verify -> View.Spec(u)",
  "",
  "# DISSECT & REFINE",
  "Spec.Audit  Spec.Tighten  Cite.Verify  Outline.ExtractTasks  Spec.Ledger",
  "Spec.Audit -> Outline.ExtractTasks",
  "Doc.InjectFlaw -> Spec.Audit -> Outline.ExtractTasks",
  "",
  "# FIND & TRACE",
  "Find.Look(retention)  Link.Back(§4.3a)  Help.Show(Find.Look)",
  "",
  "# CHECK & HISTORY",
  "Tool.Check  System.History",
  "",
  "# ARCHIVE & REALM",
  "Doc.Load(rfc)  Doc.Load(brief)  Doc.Load(prd)",
  "System.Undo  System.Redo  System.Export  System.ClearLog",
  "View.Theme(exhumed)  View.Theme(paper)",
  "Audio.On  Audio.Off  System.Veil",
].join("\n");

/** The Doc.Open line of the default pad. It has its own constant so the older defaults can be rebuilt without it. */
const DOC_OPEN_LINE = "Doc.Open  open a Markdown file from your computer, or drop one on the document";
/** The Doc.Compare line of the default pad. It sits after the Doc.Open line. */
const DOC_COMPARE_LINE = "Doc.Compare  compare this document with an earlier version from a file";

/**
 * The review comment lines of the default pad. They sit in the read-only group, because a comment never changes the text.
 */
const REVIEW_COMMENT_LINES = [
  "Review.Comment(needs a source)  comment on the selected paragraph",
  "Review.List  list review comments",
  "Review.Export  download the review summary",
];

/**
 * The default pad. Lines starting with "#" are group headings, named by what the command does. A line of
 * one command followed by two spaces and a note shows the note in lead colour. Neither headings nor notes hold live tokens.
 */
const DEFAULT_TOOL_LINES = [
  "# Start here",
  "Spec.Audit  check this document for contradictions, broken references and vague terms",
  "View.Brief(2)  the two key sentences of each section, with their addresses",
  "Doc.Load(brief)  load a different sample. Your text stays in System.Undo.",
  DOC_OPEN_LINE,
  DOC_COMPARE_LINE,
  "",
  "# Read, changes no text",
  "View.Spec(a)  the full document",
  "View.Spec(h)  headings only",
  "View.Spec(f)  first sentence of each paragraph, plus flagged sentences",
  "View.Spec(u)  claims and assumptions with no citation",
  "View.Spec(r)  requirements and flagged paragraphs",
  "Find.Look(retention)  paragraphs that contain a word, with their addresses",
  "Link.Back(§4.3a)  paragraphs that refer to one address",
  "Spec.Ledger  every sentence with a modal keyword",
  "Help.Show  list every command",
  ...REVIEW_COMMENT_LINES,
  "",
  "# Check",
  "Cite.Verify  check § references and citations",
  "Outline.ExtractTasks  turn SHALL and MUST paragraphs into a task list",
  "Tool.Check  check every line of this pad",
  "",
  "# Change text, undoable",
  "Spec.Tighten  strip filler and rewrite passive phrasing as EARS",
  "Doc.InjectFlaw  demo: add a conflict and a broken reference",
  "System.Undo  restore the previous text",
  "System.Redo  reapply the text you undid",
  "",
  "# History and files",
  "System.History  list the commands run this session",
  "System.Export  download the audited Markdown",
  "System.ClearLog  clear System.Log",
  "View.Theme(light)  light sheet, the default",
  "View.Theme(dark)  night sheet",
  "View.Theme(halloween)  night sheet with moonlit ink and pumpkin redline",
  "Audio.On  soundscape on",
  "Audio.Off  soundscape off",
  "System.Veil  return to the entry page",
];

export const DEFAULT_TOOL_TEXT = DEFAULT_TOOL_LINES.join("\n");
/**
 * The default pad before the review comment lines were listed. The older defaults below are built from it, so none of
 * them ever carries the review comment lines.
 */
const PRE_REVIEW_COMMENT_LINES = DEFAULT_TOOL_LINES.filter((line) => !REVIEW_COMMENT_LINES.includes(line));
/** The default pad before the review comment lines. A saved pad equal to it is upgraded to the new default. */
const BEFORE_REVIEW_COMMENT_TOOL_TEXT = PRE_REVIEW_COMMENT_LINES.join("\n");
/**
 * The default pad before Doc.Compare was listed. A saved pad equal to it is upgraded to the new default.
 * The older defaults below are built without Doc.Compare, so they keep the text they had.
 */
const BEFORE_DOC_COMPARE_TOOL_TEXT = PRE_REVIEW_COMMENT_LINES.filter((line) => line !== DOC_COMPARE_LINE).join("\n");
/** The default pad before Doc.Open was listed. A saved pad equal to it is upgraded to the new default. */
const BEFORE_DOC_OPEN_TOOL_TEXT = PRE_REVIEW_COMMENT_LINES.filter(
  (line) => line !== DOC_OPEN_LINE && line !== DOC_COMPARE_LINE,
).join("\n");
/** The default pad before the halloween theme. A saved pad equal to it is upgraded to the new default. */
const BEFORE_HALLOWEEN_TOOL_TEXT = PRE_REVIEW_COMMENT_LINES.filter(
  (line) => line !== DOC_OPEN_LINE && line !== DOC_COMPARE_LINE && !line.startsWith("View.Theme(halloween)"),
).join("\n");

const LEGACY_TOOL_TEXTS: ReadonlySet<string> = new Set([
  ...[
    [VIEWS, ...CORE_PAD, SYSTEM],
    [VIEWS, ...CORE_PAD, LOADS, SYSTEM],
    [VIEWS, ...CORE_PAD, LOADS, THEMES_LINE, SYSTEM],
    [VIEWS, "View.Level(1)  View.Level(2)", ...CORE_PAD, LOADS, THEMES_LINE, SYSTEM],
  ].map((lines) => lines.join("\n")),
  PREVIOUS_DEFAULT_TOOL_TEXT,
  PRE_REDESIGN_TOOL_TEXT,
  BEFORE_DOC_OPEN_TOOL_TEXT,
  BEFORE_HALLOWEEN_TOOL_TEXT,
  BEFORE_DOC_COMPARE_TOOL_TEXT,
  BEFORE_REVIEW_COMMENT_TOOL_TEXT,
]);


interface Persisted {
  markdown: string;
  toolText: string;
  /** Review marks by § address. Missing in state saved before Review.Mark existed. */
  reviews: ReviewMarks;
  /** Review comments. Missing in state saved before Review.Comment existed. */
  comments: readonly ReviewComment[];
}

/** Keeps only well-formed entries: a § address mapped to a fingerprint string. Anything else is dropped. */
function readReviews(value: unknown): ReviewMarks {
  if (typeof value !== "object" || value === null) return {};
  const marks: Record<string, string> = {};
  for (const [coord, print] of Object.entries(value)) {
    if (coord.startsWith("§") && typeof print === "string") marks[coord] = print;
  }
  return marks;
}

/**
 * Keeps only well-formed comments: an id that matches its seq, a § address, a fingerprint, a status, and text within the
 * limit. An id seen before is dropped too, so no two kept comments share an id.
 */
function readComments(value: unknown): ReviewComment[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const comments: ReviewComment[] = [];
  for (const entry of value) {
    if (typeof entry !== "object" || entry === null) continue;
    if (!("id" in entry && "coordinate" in entry && "fingerprint" in entry && "text" in entry && "status" in entry && "seq" in entry)) {
      continue;
    }
    const { id, coordinate, fingerprint, text, status, seq } = entry;
    const valid =
      typeof id === "string" &&
      COMMENT_ID_PATTERN.test(id) &&
      typeof seq === "number" &&
      Number.isSafeInteger(seq) &&
      id === `c${seq}` &&
      typeof coordinate === "string" &&
      COORDINATE_PATTERN.test(coordinate) &&
      typeof fingerprint === "string" &&
      /^[0-9a-f]{8}$/.test(fingerprint) &&
      typeof text === "string" &&
      text.trim().length > 0 &&
      text.length <= COMMENT_MAX_CHARS &&
      (status === "open" || status === "resolved");
    if (!valid || seen.has(id)) continue;
    seen.add(id);
    comments.push({ id, coordinate, fingerprint, text, status, seq });
  }
  return comments;
}

/** Checks a stored payload string. Returns null for anything that is not a well-formed payload. */
function parsePersisted(raw: string): Persisted | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (
    typeof parsed === "object" &&
    parsed !== null &&
    "markdown" in parsed &&
    "toolText" in parsed &&
    typeof parsed.markdown === "string" &&
    typeof parsed.toolText === "string"
  ) {
    const reviews = "reviews" in parsed ? readReviews(parsed.reviews) : {};
    const comments = "comments" in parsed ? readComments(parsed.comments) : [];
    return { markdown: parsed.markdown, toolText: parsed.toolText, reviews, comments };
  }
  return null;
}

/** The synchronous localStorage copy, read on the first render. */
function readPersisted(): Persisted | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw ? parsePersisted(raw) : null;
  } catch {
    return null;
  }
}

/** The workbench payload as the store writes it. */
function payloadOf(state: UiState): Persisted {
  return {
    markdown: serializeTree(state.wb.history.present),
    // A key typed into AI.Config must not be written to storage.
    toolText: state.toolText.replace(CONFIG_ARG, "AI.Config()"),
    reviews: state.wb.reviews,
    comments: state.wb.comments,
  };
}

/**
 * Keeps the localStorage copy in step with the payload. While IndexedDB works, the copy is written under 1 MiB and
 * removed above it, so a reload never restores an older document than IndexedDB holds. When IndexedDB failed,
 * localStorage is the only store, so the copy is written at any size the browser accepts.
 */
function writeFallback(json: string, idbOk: boolean): void {
  try {
    if (!idbOk || new TextEncoder().encode(json).length < LOCAL_FALLBACK_LIMIT) {
      window.localStorage.setItem(STORAGE_KEY, json);
    } else {
      window.localStorage.removeItem(STORAGE_KEY);
    }
  } catch {
    // Storage can be full or blocked. The session keeps working without this copy.
  }
}

/** The last payload string sent to storage. An unchanged payload is not written again. */
let lastPersisted: string | null = null;

/** Writes the payload to IndexedDB, and to localStorage as a fallback. A failed IndexedDB write is silent. */
function persist(state: UiState): void {
  const json = JSON.stringify(payloadOf(state));
  if (json === lastPersisted) return;
  lastPersisted = json;
  // Write localStorage after IndexedDB settles, and only if no newer payload was sent meanwhile.
  idbSet(IDB_KEY, json).then(
    () => {
      if (lastPersisted === json) writeFallback(json, true);
    },
    () => {
      if (lastPersisted === json) writeFallback(json, false);
    },
  );
}

function veilSeen(): boolean {
  try {
    return window.sessionStorage.getItem(VEIL_KEY) === "1";
  } catch {
    return false;
  }
}

/** The pad to show for a saved payload. Retired default pads become the current default, and retired theme names are renamed. */
function toolTextFrom(saved: Persisted | null): string {
  if (saved === null || LEGACY_TOOL_TEXTS.has(saved.toolText)) return DEFAULT_TOOL_TEXT;
  return saved.toolText
    .replaceAll("View.Theme(exhumed)", "View.Theme(dark)")
    .replaceAll("View.Theme(paper)", "View.Theme(light)");
}

/** Undo history is kept in memory only, so a reload starts it empty. This line says so once per page load. */
const RESTORE_BODY = "Restored your document. Undo history starts fresh after a reload.";

/** True once the restore line is in the log for this page load. */
let restoreLogged = false;

function restoreEntry(): LogEntry {
  restoreLogged = true;
  return stamp({ title: "Augeron", body: RESTORE_BODY });
}

function initialState(): UiState {
  const saved = readPersisted();
  const tree: DocumentTree = parseDocument(saved?.markdown ?? FIXTURES.rfc.markdown);
  const base = createWorkbenchState(tree);
  // Review marks and comments come from localStorage, not from the document, so they survive a reload and never touch rawText.
  const wb: WorkbenchState = {
    ...base,
    reviews: saved?.reviews ?? {},
    comments: saved?.comments ?? [],
    log: saved === null ? base.log : [...base.log, restoreEntry()],
  };
  return {
    wb,
    splitCoord: null,
    sourceEdit: false,
    sourceDraft: "",
    toolText: toolTextFrom(saved),
    pulse: null,
    auditActive: false,
    highlight: EMPTY_HIGHLIGHT,
    auditNonce: 0,
    veilOpen: !veilSeen(),
    audioOn: false,
    theme: savedTheme(),
  };
}

let state: UiState = initialState();
const listeners = new Set<() => void>();

export function getState(): UiState {
  return state;
}

function setState(patch: Partial<UiState>): void {
  state = { ...state, ...patch };
  persist(state);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Loads the IndexedDB copy after the first frame. It is applied only when it differs from the current
 * payload, and only when the document, pad, review marks, and source editor still match what startup read,
 * so a slow load never overwrites edits made in the meantime. Applying it adds no history snapshot.
 */
async function restoreFromIndexedDb(): Promise<void> {
  const start = state;
  let raw: string | null;
  try {
    raw = await idbGet(IDB_KEY);
  } catch {
    return;
  }
  if (raw === null) return;
  const saved = parsePersisted(raw);
  if (saved === null || raw === JSON.stringify(payloadOf(state))) return;
  const untouched =
    state.wb.history.present === start.wb.history.present &&
    state.wb.reviews === start.wb.reviews &&
    state.wb.comments === start.wb.comments &&
    state.toolText === start.toolText &&
    !state.sourceEdit;
  if (!untouched) return;
  const wb = state.wb;
  const restored: WorkbenchState = {
    ...wb,
    history: replacePresent(wb.history, parseDocument(saved.markdown)),
    reviews: saved.reviews,
    comments: saved.comments,
    log: restoreLogged ? wb.log : [...wb.log, restoreEntry()],
  };
  setState({
    wb: revalidateSelection(wb.history.present, restored),
    toolText: toolTextFrom(saved),
    auditActive: false,
    splitCoord: null,
  });
}

/** Subscribes a component to a slice of the store. The selector must return stable values. */
export function useWorkbench<T>(selector: (s: UiState) => T): T {
  return useSyncExternalStore(subscribe, () => selector(state));
}

void restoreFromIndexedDb();

export function coordOfNodeId(tree: DocumentTree, nodeId: string): string | null {
  return flattenNodes(tree).find((node) => node.id === nodeId)?.coordinate ?? null;
}

/** Coordinates in text that exist in the document. The scan lives in core. */
export function coordsIn(text: string, tree: DocumentTree): string[] {
  return coordinatesMentioned(text, tree.indexByCoord);
}

export function appendLog(entry: LogEntry): void {
  loggedAt.set(entry, Date.now());
  setState({ wb: { ...state.wb, log: [...state.wb.log, entry] } });
}

/** Logs one command-line line that cannot run: the input as the title, and an error that points to /help. */
export function rejectLine(line: string, message: string, suggestions: readonly string[]): void {
  const closest = suggestions.length > 0 ? ` Closest: ${suggestions.join(", ")}.` : "";
  appendLog({ title: line, body: "", error: `${message}${closest} Type /help for the full list.` });
}

/** Sets the active selection. Called from the Document Track on mouseup and keyup, never from System.Tool. */
export function setSelection(nodeIds: string[], selectedText: string): void {
  const wb = state.wb;
  const same =
    wb.selectedText === selectedText &&
    wb.selectedNodeIds.length === nodeIds.length &&
    wb.selectedNodeIds.every((id, i) => id === nodeIds[i]);
  if (same) return;
  setState({ wb: { ...wb, selectedNodeIds: nodeIds, selectedText } });
}

/** Clears the node selection and any browser text selection, so commands act on the full document. */
export function clearSelection(): void {
  window.getSelection()?.removeAllRanges();
  setSelection([], "");
}

/**
 * Node ids are positional, so after a structural change an old id can name a different paragraph.
 * Keeps the selection only when every selected id still sits at the same coordinate.
 */
function revalidateSelection(before: DocumentTree, after: WorkbenchState): WorkbenchState {
  if (after.selectedNodeIds.length === 0) return after;
  const stable = after.selectedNodeIds.every((id) => {
    const was = coordOfNodeId(before, id);
    return was !== null && was === coordOfNodeId(after.history.present, id);
  });
  return stable ? after : { ...after, selectedNodeIds: [], selectedText: "" };
}

/**
 * True when the tree carries flags that only Spec.Audit sets. Parsing sets BROKEN_REF and
 * UNVERIFIED_CLAIM itself, so those don't count. This catches a flagged snapshot that System.Undo
 * restored after Doc.Load reset auditActive.
 */
function hasAuditFlags(tree: DocumentTree): boolean {
  return flattenNodes(tree).some((node) =>
    node.flags.some(
      (flag) =>
        flag.type === "CONTRADICTION" || flag.type === "AMBIGUOUS_TERM" || flag.type === "REQUIREMENT_SMELL",
    ),
  );
}

/** Re-applies the full audit to the present tree without adding a history snapshot. */
function reaudit(history: WorkbenchState["history"]): WorkbenchState["history"] {
  const tree = history.present;
  return replacePresent(history, applyFlags(tree, computeAuditFlags(tree)));
}

export function setToolText(text: string): void {
  setState({ toolText: text });
}

export function openSplit(coord: string): void {
  if (!Object.hasOwn(state.wb.history.present.indexByCoord, coord)) {
    appendLog({
      title: "BROKEN_REF",
      body: `${coord} is not in this document's coordinate index.`,
      error: `${coord} does not resolve.`,
    });
    return;
  }
  setState({ splitCoord: coord });
}

export function closeSplit(): void {
  setState({ splitCoord: null });
}

export function startSourceEdit(): void {
  setState({
    sourceEdit: true,
    sourceDraft: serializeTree(state.wb.history.present),
  });
}

export function setSourceDraft(text: string): void {
  setState({ sourceDraft: text });
}

/**
 * Re-parses the edited Markdown through core and records one history snapshot.
 * The selection is cleared because re-parsing reassigns positional node ids.
 */
export function finishSourceEdit(): void {
  if (!state.sourceEdit) return;
  const next = rebuildDocument(state.wb.history.present, state.sourceDraft);
  const committed = commit(state.wb.history, next);
  const wb: WorkbenchState = {
    ...state.wb,
    history: state.auditActive || hasAuditFlags(state.wb.history.present) ? reaudit(committed) : committed,
    selectedNodeIds: [],
    selectedText: "",
  };
  const entry: LogEntry = {
    title: "Edit.Done",
    body: `Re-parsed ${flattenNodes(next).length} node(s).`,
  };
  loggedAt.set(entry, Date.now());
  setState({
    wb: { ...wb, log: [...wb.log, entry] },
    sourceEdit: false,
    sourceDraft: "",
    splitCoord: null,
  });
}

export function cancelSourceEdit(): void {
  setState({ sourceEdit: false, sourceDraft: "" });
}

/** Lowers the Threshold Veil over the workbench. */
export function openVeil(): void {
  setState({ veilOpen: true });
}

/** Lifts the veil and remembers it for this browser session. */
export function closeVeil(): void {
  try {
    window.sessionStorage.setItem(VEIL_KEY, "1");
  } catch {
    // Blocked storage only means the veil shows again on the next load.
  }
  if (state.veilOpen) setState({ veilOpen: false });
}

function setAudioCommand(on: boolean): void {
  setAudioEnabled(on);
  setState({ audioOn: on });
  appendLog(
    stamp({
      title: on ? "Audio.On" : "Audio.Off",
      body: on
        ? "Soundscape on. Procedural WebAudio cues for View-Spec switches, contradictions, and Spec.Tighten."
        : "Soundscape off.",
    }),
  );
}

/** One sound per run, strongest first: a contradiction bell, a tighten chime, then a View-Spec whoosh. */
function cueFor(stages: readonly string[], body: string): Cue | null {
  if (body.includes("[CONTRADICTION]") && (stages.includes("Spec.Audit") || stages.includes("Doc.InjectFlaw"))) return "bell";
  if (stages.includes("Spec.Tighten")) return "chime";
  if (stages.some((stage) => stage.startsWith("View.Spec") || stage.startsWith("View.Level"))) return "whoosh";
  return null;
}

function pulseTone(line: string, body: string): PulseTone {
  const stages = splitPipeline(line);
  if (stages.includes("Doc.InjectFlaw") || body.includes("[CONTRADICTION]")) return "danger";
  if (stages.includes("Spec.Tighten")) return "tighten";
  return "default";
}

function primaryTargetCoord(wb: WorkbenchState): string | null {
  const first = wb.selectedNodeIds[0];
  return first ? coordOfNodeId(wb.history.present, first) : null;
}

let queue: Promise<void> = Promise.resolve();
let highlightTimer: ReturnType<typeof setTimeout> | undefined;
let nonce = 0;

/**
 * Runs one queued step. A throw is logged to System.Log as an error entry, and the queue keeps going.
 * The title is supplied by the caller and must never contain a key.
 */
function enqueue(title: string, task: () => void | Promise<void>): Promise<void> {
  queue = queue.catch(() => undefined).then(async () => {
    try {
      await task();
    } catch (error: unknown) {
      appendLog({ title, body: "", error: error instanceof Error ? error.message : "Command failed." });
    }
  });
  return queue;
}

function stamp(entry: LogEntry): LogEntry {
  loggedAt.set(entry, Date.now());
  return entry;
}

/** Replaces the document with a showcase fixture. This is one history snapshot, so System.Undo restores the previous text. */
function loadFixture(arg: string): void {
  const title = `Doc.Load(${arg})`;
  if (!isFixtureName(arg)) {
    appendLog({ title, body: "", error: `Doc.Load expects rfc, brief, or prd. Got "${arg}".` });
    return;
  }
  const fixture = FIXTURES[arg];
  const tree = parseDocument(fixture.markdown);
  const wb = state.wb;
  const entry = stamp({
    title,
    body: `${fixture.title}. ${flattenNodes(tree).length} node(s) loaded. System.Undo restores the previous document.`,
  });
  setState({
    wb: {
      ...wb,
      history: commit(wb.history, tree),
      selectedNodeIds: [],
      selectedText: "",
      log: [...wb.log, entry],
    },
    splitCoord: null,
    sourceEdit: false,
    sourceDraft: "",
    auditActive: false,
    highlight: EMPTY_HIGHLIGHT,
  });
}

/**
 * Reads a file that Doc.Open and Doc.Compare accept. It returns the text, or the error to log. Refuses files that
 * are not Markdown or plain text, empty files, and files over MAX_OPEN_BYTES.
 */
async function readOpenableFile(file: File): Promise<{ ok: true; markdown: string } | { ok: false; error: string }> {
  const typeOk = OPENABLE_NAME.test(file.name) || file.type === "text/markdown" || file.type === "text/plain";
  if (!typeOk) {
    return { ok: false, error: `${file.name} is not a Markdown or text file. Open a .md, .markdown or .txt file.` };
  }
  if (file.size > MAX_OPEN_BYTES) {
    return { ok: false, error: `${file.name} is ${formatBytes(file.size)}. The limit is ${formatBytes(MAX_OPEN_BYTES)}.` };
  }
  const markdown = await file.text();
  if (markdown.trim().length === 0) return { ok: false, error: `${file.name} is empty.` };
  return { ok: true, markdown };
}

/**
 * Replaces the document with a file's text, as one history snapshot, so System.Undo restores the previous text.
 * Refuses files that are not Markdown or plain text, empty files, and files over MAX_OPEN_BYTES.
 */
export async function openMarkdownFile(file: File): Promise<void> {
  const title = "Doc.Open";
  const read = await readOpenableFile(file);
  if (!read.ok) {
    appendLog(stamp({ title, body: "", error: read.error }));
    return;
  }
  const { markdown } = read;
  const tree = parseDocument(markdown);
  const wb = state.wb;
  const entry = stamp({
    title,
    body: `${file.name}. ${flattenNodes(tree).length} node(s) loaded. System.Undo restores the previous document.`,
  });
  setState({
    wb: {
      ...wb,
      history: commit(wb.history, tree),
      selectedNodeIds: [],
      selectedText: "",
      log: [...wb.log, entry],
    },
    splitCoord: null,
    sourceEdit: false,
    sourceDraft: "",
    auditActive: false,
    highlight: EMPTY_HIGHLIGHT,
  });
}

/** Loads a file through the command queue, so it lands in order with any command still running. */
export function loadDroppedFile(file: File): Promise<void> {
  return enqueue("Doc.Open", () => openMarkdownFile(file));
}

/**
 * Compares a file, taken as the earlier version, with the current document. The comparison is one System.Log
 * entry. The file is read, but the document and the history do not change.
 */
async function compareMarkdownFile(file: File): Promise<void> {
  const title = "Doc.Compare";
  const read = await readOpenableFile(file);
  if (!read.ok) {
    appendLog(stamp({ title, body: "", error: read.error }));
    return;
  }
  const current = serializeTree(state.wb.history.present);
  // The summary line stays first, because the collapsed log line shows it.
  appendLog(stamp({ title, body: `${renderComparison(compareDocuments(read.markdown, current))}\n\nBefore: ${file.name}. After: the current document.` }));
}

/**
 * Opens the browser's file picker. It must run inside the click that ran Doc.Open or Doc.Compare, because browsers
 * only open a picker during a user gesture. Cancelling the picker logs nothing. The chosen file goes to onFile.
 */
function openFilePicker(onFile: (file: File) => void): void {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = OPEN_ACCEPT;
  input.addEventListener("change", () => {
    const file = input.files?.[0];
    if (file) onFile(file);
  });
  input.click();
}

/** Sets or clears the BYOK key. The key is never placed in the log, and the log title omits it. */
function configureAi(arg: string): void {
  setLlmKey(arg);
  const body = isLlmConfigured()
    ? `AI review is on for this session. Spec.Audit will send the document to ${llmEndpoint() ?? "the configured endpoint"}. The key is kept in memory only, so a reload clears it.`
    : "AI review is off. Deterministic analyzers only.";
  appendLog(stamp({ title: "AI.Config", body }));
}

function formatBytes(bytes: number): string {
  return bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`;
}

/**
 * Saves Markdown as a browser download named `filename`, and returns its size in bytes. The Blob is revoked after a
 * short delay so the download can start.
 */
function saveMarkdown(markdown: string, filename: string): number {
  const url = URL.createObjectURL(new Blob([markdown], { type: "text/markdown;charset=utf-8" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return new TextEncoder().encode(markdown).length;
}

/**
 * Downloads the audited Markdown and returns a short receipt for System.Log. Core's System.Export
 * puts the whole document into the log body; the web log shows this receipt in its place.
 */
function downloadAuditedSpec(tree: DocumentTree): { markdown: string; receipt: string } {
  const exported = buildAuditedExport(tree);
  const bytes = saveMarkdown(exported.markdown, EXPORT_FILENAME);
  return {
    markdown: exported.markdown,
    receipt: [
      `Downloaded ${EXPORT_FILENAME}`,
      `${exported.nodeCount} nodes · ${exported.flagCount} flag rows · ${formatBytes(bytes)}`,
    ].join("\n"),
  };
}

/**
 * Downloads the review summary as augeron-review.md and returns a short receipt for System.Log. As with System.Export,
 * the log shows the receipt in place of the whole Markdown.
 */
function downloadReviewSummary(state: WorkbenchState): { markdown: string; receipt: string } {
  const summary = buildReviewExport(state.history.present, state.comments);
  const bytes = saveMarkdown(summary.markdown, REVIEW_EXPORT_FILENAME);
  return {
    markdown: summary.markdown,
    receipt: [
      `Downloaded ${REVIEW_EXPORT_FILENAME}`,
      `${summary.open} open, ${summary.resolved} resolved · ${formatBytes(bytes)}`,
    ].join("\n"),
  };
}

/** Sets the theme by text command. Logs a short confirmation, or an error for an unknown name. */
function setThemeCommand(arg: string): void {
  const title = `View.Theme(${arg})`;
  if (!isThemeName(arg)) {
    appendLog(stamp({ title, body: "", error: `View.Theme expects ${THEMES.join(" or ")}. Got "${arg}".` }));
    return;
  }
  applyTheme(arg);
  setState({ theme: arg });
  appendLog(stamp({ title, body: `Theme: ${arg}. Saved for your next visit.` }));
}

/**
 * AI.Nli: scores the candidate pairs that core picks with the in-browser NLI model, then logs the advisory list. The
 * first run downloads the model, and the log says so. The document and its flags do not change.
 */
async function runNliCommand(): Promise<void> {
  const tree = state.wb.history.present;
  const pairs = nliCandidatePairs(tree, auditScope(tree, state.wb.selectedNodeIds));
  if (pairs.length > 0 && !isNliReady()) {
    appendLog(
      stamp({
        title: "AI.Nli",
        body: `Downloading the NLI model from Hugging Face to score ${pairs.length} candidate pairs. The browser caches it for the next run.`,
      }),
    );
  }
  const result = await scoreNliPairs(
    pairs.map((pair) => ({ premise: pair.premise.text, hypothesis: pair.hypothesis.text })),
  );
  if (!result.ok) {
    appendLog(stamp({ title: "AI.Nli", body: `Advisory note. ${result.reason}` }));
    return;
  }
  appendLog(stamp({ title: "AI.Nli", body: renderNliReport(pairs, result.scores) }));
}

/** Adds the advisory review after a Spec.Audit run. The deterministic flags are already in the log. */
async function appendAiReview(markdown: string, report: string): Promise<void> {
  const result = await reviewAudit(markdown, report);
  const body = result.ok
    ? `Advisory only. The flags above are unchanged.\n\n${result.text}`
    : result.reason;
  appendLog(stamp({ title: "AI.Review", body }));
}

/**
 * The pad after System.History: the current pad, then a "# HISTORY" heading and one command per line.
 * Each line is a token, so it runs again on a click. The document is not touched.
 */
function appendHistoryBlock(pad: string, commands: readonly string[]): string {
  return [pad.replace(/\s+$/, ""), "", "# HISTORY", ...commands].join("\n");
}

/**
 * Runs one Oberon line through core. Runs are queued, so overlapping clicks execute in order.
 * sourceCoord is the coordinate that was clicked, and commandId is the DOM id of the token.
 */
export function dispatchLine(line: string, options: { commandId?: string; sourceCoord?: string } = {}): Promise<void> {
  const trimmed = line.trim();
  if (UI_ONLY_ACTIONS.has(trimmed)) {
    if (trimmed === "Edit.Source") startSourceEdit();
    if (trimmed === "Edit.Done") finishSourceEdit();
    return Promise.resolve();
  }
  if (trimmed === "Exhume.Workbench") {
    closeVeil();
    return Promise.resolve();
  }
  if (trimmed === "System.Veil") {
    openVeil();
    return Promise.resolve();
  }
  if (trimmed === "Doc.Open") {
    openFilePicker((file) => void loadDroppedFile(file));
    return Promise.resolve();
  }
  if (trimmed === "Doc.Compare") {
    openFilePicker((file) => void enqueue("Doc.Compare", () => compareMarkdownFile(file)));
    return Promise.resolve();
  }
  if (trimmed.includes("AI.Config") && trimmed.includes("->")) {
    // The key sits in the argument, so the line is refused without echoing it. The regex redaction only matches the
    // parenthesised form, so it cannot be the guard here.
    appendLog({ title: "AI.Config", body: "", error: "AI.Config cannot run in a pipeline. Put it on its own line." });
    return Promise.resolve();
  }
  if (trimmed === "AI.Nli") return enqueue("AI.Nli", () => runNliCommand());
  if (trimmed === "Audio.On" || trimmed === "Audio.Off") {
    const on = trimmed === "Audio.On";
    return enqueue(trimmed, () => setAudioCommand(on));
  }
  const load = LOAD_TOKEN.exec(trimmed);
  if (load) {
    const arg = (load[1] ?? "").trim();
    return enqueue(trimmed, () => loadFixture(arg));
  }
  const theme = THEME_TOKEN.exec(trimmed);
  if (theme) {
    const arg = (theme[1] ?? "").trim();
    return enqueue(trimmed, () => setThemeCommand(arg));
  }
  const config = CONFIG_TOKEN.exec(trimmed);
  if (config) {
    const arg = (config[1] ?? "").trim();
    // The title is fixed and the error is fixed, so neither can carry the key.
    return enqueue("AI.Config", () => {
      try {
        configureAi(arg);
      } catch {
        appendLog({ title: "AI.Config", body: "", error: "AI.Config could not save the key for this session." });
      }
    });
  }
  return enqueue(trimmed, async () => {
    const before = state.wb;
    let next = await runLine(before, trimmed, BUILTIN_REGISTRY, { padText: state.toolText });
    const entry = next.log.at(-1);
    if (entry) loggedAt.set(entry, Date.now());
    const auditRan = splitPipeline(trimmed).includes("Spec.Audit");
    // A later stage can fail after Spec.Audit already applied its flags, so look for its section.
    const auditApplied = entry !== undefined && entry.body.includes("### Spec.Audit\n");
    const auditActive = state.auditActive || auditApplied || hasAuditFlags(before.history.present);
    const textChanged =
      next.history.present !== before.history.present &&
      serializeTree(next.history.present) !== serializeTree(before.history.present);
    if (auditActive && textChanged) {
      next = { ...next, history: reaudit(next.history) };
    }
    next = revalidateSelection(before.history.present, next);
    if (auditRan && entry && !entry.error && isLlmConfigured()) {
      void appendAiReview(serializeTree(next.history.present), entry.body);
    }
    const stages = splitPipeline(trimmed);
    const exportAt = stages.findIndex((stage) => stage === "System.Export" || stage === "Review.Export");
    const exportToken = stages[exportAt];
    if (exportAt >= 0 && exportToken !== undefined && entry) {
      // Export the state as it was at the export stage, not after later stages. Core is pure
      // and deterministic, so re-running the stages up to the export reproduces that state exactly.
      const upTo =
        exportAt === stages.length - 1
          ? next
          : await runLine(before, stages.slice(0, exportAt + 1).join(" -> "), BUILTIN_REGISTRY, { padText: state.toolText });
      const exportEntry = upTo.log.at(-1);
      if (exportEntry && !exportEntry.error) {
        const { markdown, receipt } =
          exportToken === "Review.Export" ? downloadReviewSummary(upTo) : downloadAuditedSpec(upTo.history.present);
        const full = `### ${exportToken}\n${markdown}`;
        if (entry.body.includes(full)) {
          const compact = stamp({ ...entry, body: entry.body.replace(full, `### ${exportToken}\n${receipt}`) });
          next = { ...next, log: [...next.log.slice(0, -1), compact] };
        }
      }
    }
    const affected = entry ? coordsIn(entry.body, next.history.present) : [];
    nonce += 1;
    const source = options.sourceCoord ?? primaryTargetCoord(next);
    const finalBody = next.log.at(-1)?.body ?? "";
    const cue = entry && !entry.error ? cueFor(stages, finalBody) : null;
    if (cue) playCue(cue);
    // System.History lists the commands in the log, and this copies them into the pad as clickable lines.
    const appendHistory = stages.includes("System.History") && !entry?.error && before.commandHistory.length > 0;
    setState({
      wb: next,
      auditActive,
      ...(appendHistory ? { toolText: appendHistoryBlock(state.toolText, before.commandHistory) } : {}),
      pulse: {
        source,
        commandId: options.commandId ?? null,
        affected,
        tone: pulseTone(trimmed, finalBody),
        stages,
        nonce,
      },
      highlight: affected.length > 0 ? new Set(affected) : state.highlight,
      auditNonce: auditRan && entry && !entry.error ? nonce : state.auditNonce,
    });
    if (affected.length > 0) {
      clearTimeout(highlightTimer);
      highlightTimer = setTimeout(() => setState({ highlight: EMPTY_HIGHLIGHT }), HIGHLIGHT_MS);
    }
  });
}

