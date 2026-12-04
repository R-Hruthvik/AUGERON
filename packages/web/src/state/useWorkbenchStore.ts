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
  MAX_FILE_BYTES,
  nliCandidatePairs,
  parseCommand,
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
export const STORAGE_KEY = "augeron.workbench.v1";
/** The IndexedDB key of the workbench payload, in the "state" store of the "augeron" database. */
export const IDB_KEY = "workbench.v1";
/** localStorage keeps a fallback copy only while the payload is smaller than this many bytes (1 MiB). */
const LOCAL_FALLBACK_LIMIT = 1024 * 1024;
/** The payload version this build writes. A stored payload with another version is backed up, not overwritten. */
const PAYLOAD_VERSION = 1 as const;
/** Where an unreadable localStorage payload is kept. Later backups use .2, .3 and so on, so none is overwritten. */
export const STORAGE_BACKUP_KEY = "augeron.workbench.v1.backup";
/** Where an unreadable IndexedDB record is kept, under the same numbering as STORAGE_BACKUP_KEY. */
export const IDB_BACKUP_KEY = "workbench.v1.backup";
/** How many backup keys are tried before a backup is given up. */
const MAX_BACKUPS = 50;
/** The sessionStorage key of an unsaved source draft: the raw Markdown the reader typed. It is rewritten on each change. */
export const SOURCE_DRAFT_KEY = "augeron.sourceDraft.v1";
/**
 * The sessionStorage key of the serialized document that the stored draft was started against. It is written once,
 * when the source editor opens, so a keystroke never writes the document again. A draft is restored only when this
 * value equals the document that is open.
 */
export const SOURCE_DRAFT_BASE_KEY = "augeron.sourceDraftBase.v1";
/** A change is written to storage this many milliseconds after the last change, so a burst becomes one write. */
export const PERSIST_DEBOUNCE_MS = 400;
/** The most entries System.Log keeps. The first entry, the welcome block, always stays. */
export const LOG_LIMIT = 200;
/** The text of the refusal when a line would change the document while the source editor is open. */
export const SOURCE_EDIT_REFUSAL = "Finish the source edit first. Edit.Done applies your draft. Escape keeps it for this tab.";
/** The text of the log entry when a command's result is dropped because the document changed while the command ran. */
export const CHANGED_WHILE_RUNNING = "The document or the source editor changed while this command ran. Nothing from it was applied. Run it again.";
const STORAGE_FAILURE_NOTICE =
  "Your work is not saved. IndexedDB and localStorage both refused the write. Copy your text before you close this tab.";
/** Core commands that rebuild the tree through rebuildKeepingAudit. Core re-audits those when the tree carried flags. */
const REBUILD_AUDIT_TOKENS: ReadonlySet<string> = new Set([
  "Spec.Tighten",
  "Outline.Promote",
  "Outline.Demote",
  "Outline.Move",
  "Doc.InjectFlaw",
]);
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
/** AI.Config(key). The key may contain ")", so the argument runs to the last ")" on the line. */
const CONFIG_TOKEN = /^AI\.Config\((.*)\)$/s;
/** A line that starts with AI.Config, in any letter case and spacing. Such a line never reaches the command runner. */
const AI_CONFIG_START = /^\s*AI\.Config\b/i;
/** Any mention of AI.Config, for pipelines and other forms that carry a key. */
const AI_CONFIG_MENTION = /\bAI\.Config\b/i;
/** Whole lines that mention AI.Config. Persisted pad text keeps only the redacted form of these lines. */
const CONFIG_LINE = /^.*AI\.Config.*$/gim;
/** The one refusal text for a malformed AI.Config line. It never repeats the line, so the key stays out of the log and the pad. */
export const AI_CONFIG_REFUSAL = "AI.Config expects one line in the form AI.Config(key). Nothing ran, and the line was not logged.";
const THEME_TOKEN = /^View\.Theme\(([^)]*)\)$/;
export const EXPORT_FILENAME = "augeron-audited-spec.md";
export const REVIEW_EXPORT_FILENAME = "augeron-review.md";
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

const logKeys = new WeakMap<LogEntry, number>();
let logKeySeq = 0;

/**
 * A React key for a log entry. An entry gets the next number from a counter the first time it is seen, and keeps that
 * number. Core's LogEntry has no id field, so the number lives in this WeakMap.
 */
export function logKey(entry: LogEntry): number {
  const known = logKeys.get(entry);
  if (known !== undefined) return known;
  logKeySeq += 1;
  logKeys.set(entry, logKeySeq);
  return logKeySeq;
}

/** Set once the "not saved" notice has been logged, so it appears once per page load. */
let storageFailureNoticed = false;
/**
 * Counts each change to the undo history or the document text. Spec.Audit's review is tagged with the count when
 * it is queued, and it is dropped when the count has moved, so a review never describes a document the reader left.
 */
let documentRevision = 0;
/** A backup notice waiting for the initial log, written while the payload was read. */
let pendingBackupText: string | null = null;
/** False once a backup could not be made. Writes to that store are then skipped, so the unreadable data survives. */
let localWriteAllowed = true;
let idbWriteAllowed = true;
/** True when localStorage held a readable payload at startup. It is written in the same flush as IndexedDB, so it is the newer copy. */
let localCopyAtStart = false;
/** Resolves once the IndexedDB record has been read, and any backup of it is made. Every IndexedDB write waits for it. */
let idbReady: Promise<void> = Promise.resolve();
let persistTimer: ReturnType<typeof setTimeout> | undefined;
/** True while AI.Nli runs. A second AI.Nli is refused until the first one finishes. */
let nliRunning = false;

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

/** The Spec.Tighten line of the default pad. Its note matches the core catalog: filler goes, and "in order to" becomes "to". */
const TIGHTEN_LINE = "Spec.Tighten  strip filler phrases and turn 'in order to' into 'to'";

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
  TIGHTEN_LINE,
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
 * The Spec.Tighten line before it was corrected. Its note claimed a passive-to-EARS rewrite that the command never did.
 * It is kept only to recognise saved pads that still hold it, so they upgrade to the current default.
 */
const RETIRED_TIGHTEN_LINE = "Spec.Tighten  strip filler and rewrite passive phrasing as EARS";
/** The default pad before the Spec.Tighten note was corrected. Every older default below is built from it. */
const PRE_TIGHTEN_TOOL_LINES = DEFAULT_TOOL_LINES.map((line) => (line === TIGHTEN_LINE ? RETIRED_TIGHTEN_LINE : line));
/** The default pad before the Spec.Tighten note was corrected. A saved pad equal to it is upgraded to the new default. */
const PRE_TIGHTEN_TOOL_TEXT = PRE_TIGHTEN_TOOL_LINES.join("\n");
/**
 * The default pad before the review comment lines were listed. The older defaults below are built from it, so none of
 * them ever carries the review comment lines.
 */
const PRE_REVIEW_COMMENT_LINES = PRE_TIGHTEN_TOOL_LINES.filter((line) => !REVIEW_COMMENT_LINES.includes(line));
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
  PRE_TIGHTEN_TOOL_TEXT,
]);


interface Persisted {
  /** The payload version. Only PAYLOAD_VERSION is read, and a payload saved before versioning is read as version 1. */
  v: typeof PAYLOAD_VERSION;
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

/** Checks a stored payload string. Returns null for anything that is not a payload this version can read. */
function parsePersisted(raw: string): Persisted | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
  // A payload saved before versioning has no v field. Its shape is the same as version 1.
  const version: unknown = "v" in parsed ? parsed.v : PAYLOAD_VERSION;
  if (version !== PAYLOAD_VERSION) return null;
  if (!("markdown" in parsed) || !("toolText" in parsed)) return null;
  if (typeof parsed.markdown !== "string" || typeof parsed.toolText !== "string") return null;
  if ("reviews" in parsed && (typeof parsed.reviews !== "object" || parsed.reviews === null || Array.isArray(parsed.reviews))) {
    return null;
  }
  if ("comments" in parsed && !Array.isArray(parsed.comments)) return null;
  const reviews = "reviews" in parsed ? readReviews(parsed.reviews) : {};
  const comments = "comments" in parsed ? readComments(parsed.comments) : [];
  return { v: PAYLOAD_VERSION, markdown: parsed.markdown, toolText: parsed.toolText, reviews, comments };
}

/** Backup key number n: the base key for the first backup, then base.2, base.3, and so on. */
function backupKeyAt(base: string, n: number): string {
  return n === 0 ? base : `${base}.${n + 1}`;
}

/** The notice text for a backup. A null key means the backup could not be written. */
function backupNoticeText(key: string | null): string {
  return key === null
    ? "Saved workbench data could not be read, and it could not be copied to a backup key. This session will not overwrite it."
    : `Saved workbench data could not be read. The original is kept under the key ${key}.`;
}

/** A log entry for a backup notice. */
function backupEntry(text: string): LogEntry {
  return stamp({ title: "Augeron", body: text });
}

/** Keeps an unreadable localStorage payload under the first free backup key, before the first write can replace it. */
function backupLocal(raw: string): void {
  let key: string | null = null;
  try {
    for (let n = 0; n < MAX_BACKUPS && key === null; n += 1) {
      const candidate = backupKeyAt(STORAGE_BACKUP_KEY, n);
      const held = window.localStorage.getItem(candidate);
      if (held === null || held === raw) key = candidate;
    }
    if (key !== null) window.localStorage.setItem(key, raw);
  } catch {
    key = null;
  }
  if (key === null) localWriteAllowed = false;
  pendingBackupText = backupNoticeText(key);
}

/** The synchronous localStorage copy, read on the first render. An unreadable copy is backed up first. */
function readPersisted(): Persisted | null {
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
  if (raw === null || raw === "") return null;
  const saved = parsePersisted(raw);
  if (saved === null) backupLocal(raw);
  return saved;
}

/** The pad text as the store writes it, and as core reads it. A line that mentions AI.Config is stored and passed in redacted. */
function redactPad(text: string): string {
  return text.replace(CONFIG_LINE, "AI.Config()");
}

/** The workbench payload as the store writes it. */
function payloadOf(state: UiState): Persisted {
  return {
    v: PAYLOAD_VERSION,
    markdown: serializeTree(state.wb.history.present),
    // A key typed into AI.Config must not be written to storage. Any line that mentions AI.Config is stored redacted.
    toolText: redactPad(state.toolText),
    reviews: state.wb.reviews,
    comments: state.wb.comments,
  };
}

/**
 * Keeps the localStorage copy in step with the payload. While IndexedDB works, the copy is written under 1 MiB and
 * removed above it, so a reload never restores an older document than IndexedDB holds. When IndexedDB failed,
 * localStorage is the only store, so the copy is written at any size the browser accepts. Returns false when the
 * copy was not written.
 */
function writeFallback(json: string, idbOk: boolean): boolean {
  if (!localWriteAllowed) return false;
  try {
    if (!idbOk || new TextEncoder().encode(json).length < LOCAL_FALLBACK_LIMIT) {
      window.localStorage.setItem(STORAGE_KEY, json);
    } else {
      window.localStorage.removeItem(STORAGE_KEY);
    }
    return true;
  } catch {
    // Storage can be full or blocked. Remove the older copy, so a reload cannot read a payload behind the newest one.
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Nothing more can be done when storage refuses every call.
    }
    return false;
  }
}

/** The last payload string sent to storage. An unchanged payload is not written again. */
let lastPersisted: string | null = null;

/** Logs the storage failure notice once per page load. Called after both stores refused a write. */
function noteStorageFailure(): void {
  if (storageFailureNoticed) return;
  storageFailureNoticed = true;
  appendLog(stamp({ title: "Storage", body: "", error: STORAGE_FAILURE_NOTICE }));
}

/**
 * Writes the payload now. localStorage is written first, synchronously, so a page that unloads before IndexedDB
 * commits still keeps this payload. IndexedDB follows once the startup read has finished. If IndexedDB then fails,
 * localStorage takes the payload at any size, and when that also fails the user sees a notice.
 */
export function flushPersist(): void {
  if (persistTimer !== undefined) {
    clearTimeout(persistTimer);
    persistTimer = undefined;
  }
  const json = JSON.stringify(payloadOf(state));
  if (json === lastPersisted) return;
  lastPersisted = json;
  if (localWriteAllowed) writeFallback(json, true);
  void idbReady
    .then(() => {
      // When IndexedDB writes are off, this save counts as failed, so the localStorage fallback takes it at any size.
      if (!idbWriteAllowed) throw new Error("IndexedDB writes are off for this page load.");
      return idbSet(IDB_KEY, json);
    })
    .then(
      () => undefined,
      () => {
        // A newer payload was sent meanwhile, and its own write will decide what is stored.
        if (lastPersisted !== json) return;
        if (!writeFallback(json, false)) noteStorageFailure();
      },
    );
}

/** Starts or restarts the debounce timer. The next flush writes the newest state, however many changes came before it. */
function schedulePersist(): void {
  if (persistTimer !== undefined) clearTimeout(persistTimer);
  persistTimer = setTimeout(flushPersist, PERSIST_DEBOUNCE_MS);
}

/** Flushes at once when the page is hidden or unloads, so the last edits are not left in the debounce timer. */
if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flushPersist();
  });
}
if (typeof window !== "undefined") {
  window.addEventListener("pagehide", () => flushPersist());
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
  // Redacted on load too, so a key tail saved by an earlier build never shows in the pad.
  return redactPad(saved.toolText)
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
  localCopyAtStart = saved !== null;
  const tree: DocumentTree = parseDocument(saved?.markdown ?? FIXTURES.rfc.markdown);
  const base = createWorkbenchState(tree);
  // A backup of an unreadable localStorage payload is announced here, once, with the other startup entries.
  const notices: LogEntry[] = pendingBackupText === null ? [] : [backupEntry(pendingBackupText)];
  // Review marks and comments come from localStorage, not from the document, so they survive a reload and never touch rawText.
  const wb: WorkbenchState = {
    ...base,
    reviews: saved?.reviews ?? {},
    comments: saved?.comments ?? [],
    log: [...base.log, ...(saved === null ? [] : [restoreEntry()]), ...notices],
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
  let next: UiState = { ...state, ...patch };
  if (next.wb.log.length > LOG_LIMIT) next = { ...next, wb: capLog(next.wb) };
  if (historyChanged(state.wb.history, next.wb.history)) documentRevision += 1;
  state = next;
  schedulePersist();
  for (const listener of listeners) listener();
}

/**
 * True when the document changed: a snapshot was added or removed (commit, undo, redo), or the present text differs.
 * A flag-only or view-only update keeps the same past, future and text, so it does not count.
 */
function historyChanged(before: WorkbenchState["history"], after: WorkbenchState["history"]): boolean {
  if (before === after) return false;
  if (before.past !== after.past || before.future !== after.future) return true;
  return before.present !== after.present && serializeTree(before.present) !== serializeTree(after.present);
}

/** Keeps the newest LOG_LIMIT - 1 entries after the first one. The first entry is the welcome block, so it stays. */
function capLog(wb: WorkbenchState): WorkbenchState {
  const first = wb.log[0];
  if (first === undefined) return wb;
  return { ...wb, log: [first, ...wb.log.slice(-(LOG_LIMIT - 1))] };
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Copies an IndexedDB record under the first free backup key, before any write can replace it. Resolves to the key, or
 * null when the copy failed. A failed copy turns IndexedDB writes off for this page load, so the record is not lost.
 */
async function copyIdbRecordAside(raw: string): Promise<string | null> {
  let key: string | null = null;
  try {
    for (let n = 0; n < MAX_BACKUPS && key === null; n += 1) {
      const candidate = backupKeyAt(IDB_BACKUP_KEY, n);
      const held = await idbGet(candidate);
      if (held === null || held === raw) key = candidate;
    }
    if (key !== null) await idbSet(key, raw);
  } catch {
    key = null;
  }
  if (key === null) idbWriteAllowed = false;
  return key;
}

/** Copies an unreadable IndexedDB record aside and logs the notice. Every backup is announced, whichever store it came from. */
async function backupIdbRecord(raw: string): Promise<void> {
  const key = await copyIdbRecordAside(raw);
  appendLog(backupEntry(backupNoticeText(key)));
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
    // The stored record could not be read, so a write now would replace data this page has not seen. IndexedDB writes
    // stay off for this page load, and every save goes to localStorage at any size until the next load.
    idbWriteAllowed = false;
    if (typeof indexedDB !== "undefined") {
      appendLog(
        backupEntry(
          "Saved workbench data in IndexedDB could not be read, so IndexedDB is not written this session. Your changes are kept in localStorage.",
        ),
      );
    }
    return;
  }
  if (raw === null) return;
  const saved = parsePersisted(raw);
  if (saved === null) {
    await backupIdbRecord(raw);
    return;
  }
  // A readable localStorage copy was written in the same flush as IndexedDB, so it is at least as new. It is not replaced.
  if (localCopyAtStart || raw === JSON.stringify(payloadOf(state))) return;
  const untouched =
    state.wb.history.present === start.wb.history.present &&
    state.wb.reviews === start.wb.reviews &&
    state.wb.comments === start.wb.comments &&
    state.toolText === start.toolText &&
    !state.sourceEdit;
  if (!untouched) {
    // The user edited before the stored copy loaded, so the copy is not applied. The next write would replace it,
    // so it is kept under a backup key first, and the log says where.
    const key = await copyIdbRecordAside(raw);
    appendLog(
      backupEntry(
        key === null
          ? "Saved workbench data was not loaded, because you edited first, and it could not be copied to a backup key. This session will not overwrite it."
          : `Saved workbench data was not loaded, because you edited first. A copy is kept under the key ${key}.`,
      ),
    );
    return;
  }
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

// Every IndexedDB write waits for this read, so an early write cannot replace an unreadable record before it is backed up.
idbReady = restoreFromIndexedDb().catch(() => undefined);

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

/** True when the line is a well-formed AI.Config(key) line. The argument may hold ")", and a "->" makes it a pipeline, so it is refused. */
export function isAiConfigForm(line: string): boolean {
  const match = CONFIG_TOKEN.exec(line.trim());
  return match !== null && !(match[1] ?? "").includes("->");
}

/** True when the text mentions AI.Config anywhere, so it can carry a key and must take the fixed refusal path. */
export function mentionsAiConfig(text: string): boolean {
  return AI_CONFIG_MENTION.test(text);
}

/**
 * Logs one command-line line that cannot run: the input as the title, and an error that points to /help.
 * A line that mentions AI.Config is never echoed, because it may carry a key. It gets the fixed refusal instead.
 */
export function rejectLine(line: string, message: string, suggestions: readonly string[]): void {
  if (mentionsAiConfig(line)) {
    appendLog({ title: "AI.Config", body: "", error: AI_CONFIG_REFUSAL });
    return;
  }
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

/**
 * True when core already re-audited the tree that this line produced. That is a single command that rebuilds the tree
 * through rebuildKeepingAudit, run on a tree that carried audit flags. Core applies the same computeAuditFlags that
 * reaudit applies, and computeAuditFlags reads only the text, so the second audit would give the same flags.
 * Pipelines are not covered, because a later stage can change which flags the tree carries.
 */
function coreReaudits(line: string, tree: DocumentTree): boolean {
  const stages = splitPipeline(line);
  const only = stages[0];
  if (stages.length !== 1 || only === undefined) return false;
  const command = parseCommand(only);
  return command !== null && REBUILD_AUDIT_TOKENS.has(`${command.module}.${command.action}`) && hasAuditFlags(tree);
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

/** An unsaved source draft and the serialized document it was written against. */
export interface StoredSourceDraft {
  readonly base: string;
  readonly draft: string;
}

/**
 * The draft kept for this tab, or null when either key is missing. The draft and the base it was written against are in
 * sessionStorage, never in the payload. A value left by an older build (raw draft text with no base) has no base, so it
 * is not returned.
 */
export function readStoredSourceDraft(): StoredSourceDraft | null {
  try {
    const base = window.sessionStorage.getItem(SOURCE_DRAFT_BASE_KEY);
    const draft = window.sessionStorage.getItem(SOURCE_DRAFT_KEY);
    return base === null || draft === null ? null : { base, draft };
  } catch {
    // Blocked storage means there is no stored draft to restore.
    return null;
  }
}

/** Writes the base once, when the editor opens. Blocked storage only means no draft can be restored after a reload. */
function writeStoredSourceBase(base: string): void {
  try {
    window.sessionStorage.setItem(SOURCE_DRAFT_BASE_KEY, base);
  } catch {
    // The draft still lives in memory for this editing session.
  }
}

/** Writes the draft text. This runs on each change, so it writes the draft only, never the base. */
function writeStoredDraftText(draft: string): void {
  try {
    window.sessionStorage.setItem(SOURCE_DRAFT_KEY, draft);
  } catch {
    // Blocked storage only means the draft is lost on reload. The draft still lives in memory.
  }
}

/** Removes the stored draft and its base. Used after Edit.Done, when Escape closes an editor with no changes, and when a new document loads. */
export function clearStoredSourceDraft(): void {
  for (const key of [SOURCE_DRAFT_KEY, SOURCE_DRAFT_BASE_KEY]) {
    try {
      window.sessionStorage.removeItem(key);
    } catch {
      // Nothing is stored when storage is blocked, so there is nothing to remove.
    }
  }
}

/**
 * Opens the source editor. A draft kept in sessionStorage is restored only when its base equals the document that is open
 * now, with one log note. A draft written against another document (for example before System.Undo moved to this one) is
 * discarded, and its base with it. Otherwise the base is stored once for this editing session and the editor starts from
 * the document text. A call while the editor is open does nothing, so it never replaces the draft in progress.
 */
export function startSourceEdit(): void {
  if (state.sourceEdit) {
    appendLog(stamp({ title: "Edit.Source", body: "Already in the source editor. Edit.Done applies your draft." }));
    return;
  }
  const current = serializeTree(state.wb.history.present);
  const stored = readStoredSourceDraft();
  const restorable = stored !== null && stored.base === current ? stored.draft : null;
  let draft = current;
  if (restorable === null) {
    // A draft for another document, or one in an older form, is discarded so it cannot come back later.
    clearStoredSourceDraft();
    writeStoredSourceBase(current);
  } else if (restorable !== current) {
    draft = restorable;
  }
  setState({ sourceEdit: true, sourceDraft: draft });
  if (draft !== current) appendLog(stamp({ title: "Edit.Source", body: "Restored your unsaved source draft." }));
}

/** Records the draft as the reader types. While the editor is open, the draft text is also kept in sessionStorage. */
export function setSourceDraft(text: string): void {
  if (!state.sourceEdit) return;
  setState({ sourceDraft: text });
  writeStoredDraftText(text);
}

/**
 * Re-parses the edited Markdown through core and records one history snapshot.
 * The selection is cleared because re-parsing reassigns positional node ids. When the text is unchanged, no snapshot is added.
 */
export function finishSourceEdit(): void {
  if (!state.sourceEdit) return;
  const tree = state.wb.history.present;
  const next = rebuildDocument(tree, state.sourceDraft);
  clearStoredSourceDraft();
  if (serializeTree(next) === serializeTree(tree)) {
    setState({
      wb: { ...state.wb, log: [...state.wb.log, stamp({ title: "Edit.Done", body: "Edit.Done: no changes." })] },
      sourceEdit: false,
      sourceDraft: "",
    });
    return;
  }
  const committed = commit(state.wb.history, next);
  const wb: WorkbenchState = {
    ...state.wb,
    history: state.auditActive || hasAuditFlags(tree) ? reaudit(committed) : committed,
    selectedNodeIds: [],
    selectedText: "",
  };
  const entry = stamp({
    title: "Edit.Done",
    body: `Re-parsed ${flattenNodes(next).length} node(s).`,
  });
  setState({
    wb: { ...wb, log: [...wb.log, entry] },
    sourceEdit: false,
    sourceDraft: "",
    splitCoord: null,
  });
}

/**
 * Closes the source editor without applying the draft. A draft that differs from the document is kept in sessionStorage,
 * so Edit.Source restores it, and one note says so. An unchanged draft is simply dropped.
 */
export function cancelSourceEdit(): void {
  if (!state.sourceEdit) return;
  const dirty = state.sourceDraft !== serializeTree(state.wb.history.present);
  if (dirty) writeStoredDraftText(state.sourceDraft);
  else clearStoredSourceDraft();
  setState({ sourceEdit: false, sourceDraft: "" });
  if (dirty) {
    appendLog(stamp({ title: "Edit.Source", body: "Source edit closed. Your draft is kept for this tab. Edit.Source restores it." }));
  }
}

/** True when a line would change the document or replace the draft. Doc.Load and Doc.Open count too. Edit.Done does not. */
function sourceEditBlocks(line: string): boolean {
  return splitPipeline(line).some((stage) => {
    const command = parseCommand(stage);
    if (!command) return false;
    const token = `${command.module}.${command.action}`;
    return token === "Doc.Load" || token === "Doc.Open" || BUILTIN_REGISTRY.get(token)?.mutatesTree === true;
  });
}

/** Logs the refusal for a line the source editor blocks. The line runs nothing, and the draft and document stay as they are. */
function refuseDuringSourceEdit(title: string): void {
  appendLog(stamp({ title, body: "", error: SOURCE_EDIT_REFUSAL }));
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
  const available = setAudioEnabled(on);
  if (on && !available) {
    // No AudioContext could be created here. Sound is not on, so the store does not say it is.
    setState({ audioOn: false });
    appendLog(stamp({ title: "Audio.On", body: "", error: "Audio is not available in this browser." }));
    return;
  }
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
  if (state.sourceEdit) {
    refuseDuringSourceEdit(title);
    return;
  }
  const fixture = FIXTURES[arg];
  const tree = parseDocument(fixture.markdown);
  const wb = state.wb;
  if (serializeTree(tree) === serializeTree(wb.history.present)) {
    appendLog(stamp({ title, body: `${fixture.title} is already loaded. Nothing changed.` }));
    return;
  }
  const entry = stamp({
    title,
    body: `${fixture.title}. ${flattenNodes(tree).length} node(s) loaded. System.Undo restores the previous document.`,
  });
  // The document is about to change, so a draft stored for the old text must not come back through Edit.Source.
  clearStoredSourceDraft();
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
 * are not Markdown or plain text, empty files, and files over MAX_FILE_BYTES.
 */
async function readOpenableFile(file: File): Promise<{ ok: true; markdown: string } | { ok: false; error: string }> {
  const typeOk = OPENABLE_NAME.test(file.name) || file.type === "text/markdown" || file.type === "text/plain";
  if (!typeOk) {
    return { ok: false, error: `${file.name} is not a Markdown or text file. Open a .md, .markdown or .txt file.` };
  }
  if (file.size > MAX_FILE_BYTES) {
    return { ok: false, error: `${file.name} is ${formatBytes(file.size)}. The limit is ${formatBytes(MAX_FILE_BYTES)}.` };
  }
  const markdown = await file.text();
  if (markdown.trim().length === 0) return { ok: false, error: `${file.name} is empty.` };
  return { ok: true, markdown };
}

/**
 * Replaces the document with a file's text, as one history snapshot, so System.Undo restores the previous text.
 * Refuses files that are not Markdown or plain text, empty files, and files over MAX_FILE_BYTES.
 */
export async function openMarkdownFile(file: File): Promise<void> {
  const title = "Doc.Open";
  if (state.sourceEdit) {
    refuseDuringSourceEdit(title);
    return;
  }
  const read = await readOpenableFile(file);
  if (!read.ok) {
    appendLog(stamp({ title, body: "", error: read.error }));
    return;
  }
  // The editor may have opened while the file was read, so the check runs again before anything changes.
  if (state.sourceEdit) {
    refuseDuringSourceEdit(title);
    return;
  }
  const { markdown } = read;
  const tree = parseDocument(markdown);
  const wb = state.wb;
  if (serializeTree(tree) === serializeTree(wb.history.present)) {
    appendLog(stamp({ title, body: `${file.name} is already the loaded document. Nothing changed.` }));
    return;
  }
  const entry = stamp({
    title,
    body: `${file.name}. ${flattenNodes(tree).length} node(s) loaded. System.Undo restores the previous document.`,
  });
  // The document is about to change, so a draft stored for the old text must not come back through Edit.Source.
  clearStoredSourceDraft();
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

/**
 * Replaces each pad line that equals `submitted` (both trimmed) with AI.Config(), so a typed key no longer sits in the textarea.
 * A pad that holds no such line is left alone.
 */
function scrubPadLine(submitted: string): void {
  const target = submitted.trim();
  const lines = state.toolText.split("\n");
  if (!lines.some((line) => line.trim() === target)) return;
  setState({ toolText: lines.map((line) => (line.trim() === target ? "AI.Config()" : line)).join("\n") });
}

/**
 * Runs a line that starts with AI.Config. Nothing from the line reaches runLine, the log title, or the error text.
 * A well-formed line sets or clears the key. Any other line gets AI_CONFIG_REFUSAL. Either way the pad line is scrubbed.
 */
function handleAiConfigLine(line: string): void {
  const trimmed = line.trim();
  if (isAiConfigForm(trimmed)) {
    const arg = (CONFIG_TOKEN.exec(trimmed)?.[1] ?? "").trim();
    try {
      configureAi(arg);
    } catch {
      appendLog({ title: "AI.Config", body: "", error: "AI.Config could not save the key for this session." });
    }
  } else {
    appendLog({ title: "AI.Config", body: "", error: AI_CONFIG_REFUSAL });
  }
  scrubPadLine(trimmed);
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

/** Counts the flag rows under the Audit Summary heading of an audited export. Each row starts with a § address. */
function auditFlagRows(markdown: string): number {
  const at = markdown.lastIndexOf("## Audit Summary");
  if (at < 0) return 0;
  return markdown
    .slice(at)
    .split("\n")
    .filter((line) => line.startsWith("| §")).length;
}

/**
 * The audited Markdown that core's System.Export wrote into the log body, or null when that section is not there.
 * The section starts the body, or follows a blank line when earlier stages of the pipeline came before it.
 */
function exportSectionMarkdown(body: string, token: string): string | null {
  const marker = `### ${token}\n`;
  const at = body.indexOf(marker);
  if (at < 0) return null;
  if (at > 0 && !body.slice(0, at).endsWith("\n\n")) return null;
  return body.slice(at + marker.length);
}

/**
 * Downloads the audited Markdown and returns it with a short receipt for System.Log. The text core already wrote into
 * the log body is reused when given. Otherwise the export is built here, once.
 */
function downloadAuditedSpec(tree: DocumentTree, reused: string | null): { markdown: string; receipt: string } {
  const markdown = reused ?? buildAuditedExport(tree).markdown;
  const bytes = saveMarkdown(markdown, EXPORT_FILENAME);
  return {
    markdown,
    receipt: [
      `Downloaded ${EXPORT_FILENAME}`,
      `${flattenNodes(tree).length} nodes · ${auditFlagRows(markdown)} flag rows · ${formatBytes(bytes)}`,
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
 * Runs a task and rejects with timeoutMessage if it has not settled within timeoutMs. The timer is cleared when the
 * task settles, whether it resolves or rejects, so a finished task leaves no timer behind. A late result is ignored.
 */
export async function runWithTimeout<T>(
  task: () => Promise<T>,
  timeoutMs: number,
  timeoutMessage = `Timed out after ${timeoutMs} ms.`,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(timeoutMessage)), timeoutMs);
  });
  try {
    return await Promise.race([task(), expired]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The longest AI.Nli may wait for the model. scoreNliPairs has its own 180 s bound, so this is a backstop that is set
 * above it. It fires only when scoreNliPairs itself never settles, and then the AI.Nli guard is released.
 */
export const NLI_TIMEOUT_MS = 190_000;
const NLI_TIMEOUT_MESSAGE = "AI.Nli timed out. The model did not answer in time, so the run was stopped. AI.Nli can run again.";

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
  const result = await runWithTimeout(
    () => scoreNliPairs(pairs.map((pair) => ({ premise: pair.premise.text, hypothesis: pair.hypothesis.text }))),
    NLI_TIMEOUT_MS,
    NLI_TIMEOUT_MESSAGE,
  );
  if (!result.ok) {
    appendLog(stamp({ title: "AI.Nli", body: `Advisory note. ${result.reason}` }));
    return;
  }
  appendLog(stamp({ title: "AI.Nli", body: renderNliReport(pairs, result.scores) }));
}

/**
 * Starts AI.Nli outside the command queue, so a slow model run does not hold back System.Undo or other commands.
 * A second request while one run is in flight gets a log note and does not start another run. The guard is released in
 * finally, on every path, so a run that fails or times out does not block the next AI.Nli.
 */
async function runNliInBackground(): Promise<void> {
  if (nliRunning) {
    appendLog(stamp({ title: "AI.Nli", body: "", error: "AI.Nli is already running. Wait for the current run." }));
    return;
  }
  nliRunning = true;
  try {
    await runNliCommand();
  } catch (error: unknown) {
    appendLog(stamp({ title: "AI.Nli", body: "", error: error instanceof Error ? error.message : "AI.Nli failed." }));
  } finally {
    nliRunning = false;
  }
}

/**
 * Adds the advisory review after a Spec.Audit run. The deterministic flags are already in the log. The review is
 * dropped when the document changed (an edit, an undo, or a redo) while the model was answering. The revision is the
 * count taken right after the audit was committed, so a view switch or a flag-only update does not drop it.
 */
async function appendAiReview(markdown: string, report: string, revision: number): Promise<void> {
  const result = await reviewAudit(markdown, report);
  if (documentRevision !== revision) return;
  const note = result.sent === null ? "" : `${result.sent}\n`;
  const body = result.ok
    ? `${note}Advisory only. The flags above are unchanged.\n\n${result.text}`
    : `${note}${result.reason}`;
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
  // AI.Config lines are intercepted first. They never reach the registry, the reject path, or the log title.
  if (AI_CONFIG_START.test(line)) return enqueue("AI.Config", () => handleAiConfigLine(line));
  const trimmed = line.trim();
  if (mentionsAiConfig(trimmed)) {
    // A pipeline that mentions AI.Config may carry a key, so it gets the fixed refusal and the pad line is scrubbed.
    return enqueue("AI.Config", () => {
      appendLog({ title: "AI.Config", body: "", error: AI_CONFIG_REFUSAL });
      scrubPadLine(trimmed);
    });
  }
  // While the source editor is open, a line that changes the document is refused here and again when it runs.
  if (state.sourceEdit && sourceEditBlocks(trimmed)) {
    refuseDuringSourceEdit(trimmed);
    return Promise.resolve();
  }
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
  if (trimmed === "AI.Nli") {
    // Not queued, so a slow model run does not hold back other commands. Returns at once; the run logs its own result.
    void runNliInBackground();
    return Promise.resolve();
  }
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
  return enqueue(trimmed, async () => {
    // A command can be queued before the editor opens, so the draft check runs again here, when the command runs.
    if (state.sourceEdit && sourceEditBlocks(trimmed)) {
      refuseDuringSourceEdit(trimmed);
      return;
    }
    const before = state.wb;
    const stages = splitPipeline(trimmed);
    let next = await runLine(before, trimmed, BUILTIN_REGISTRY, { padText: redactPad(state.toolText) });
    // Edit.Done and the file loads run outside this queue, so the document or the editor can change while runLine is
    // awaited. Writing this result then would overwrite that change, so the result is dropped and logged instead.
    if (state.wb.history !== before.history || (state.sourceEdit && sourceEditBlocks(trimmed))) {
      appendLog(stamp({ title: trimmed, body: "", error: CHANGED_WHILE_RUNNING }));
      return;
    }
    // Entries logged while the command ran are kept, ahead of the command's own entry. Core appends one entry to the log
    // it was given. System.ClearLog replaces the log instead, so its log is used as core returned it.
    const own = next.log.at(-1);
    const coreAppended =
      own !== undefined &&
      next.log.length === before.log.length + 1 &&
      next.log.slice(0, -1).every((logged, index) => logged === before.log[index]);
    next = {
      ...next,
      log: coreAppended ? [...state.wb.log, own] : next.log,
      selectedNodeIds: state.wb.selectedNodeIds,
      selectedText: state.wb.selectedText,
    };
    const entry = next.log.at(-1);
    if (entry) loggedAt.set(entry, Date.now());
    const auditRan = stages.includes("Spec.Audit");
    // Core rolls a failed pipeline back, so Spec.Audit's flags are only kept when the whole line succeeded.
    const auditApplied = entry !== undefined && !entry.error && entry.body.includes("### Spec.Audit\n");
    const auditActive = state.auditActive || auditApplied || hasAuditFlags(before.history.present);
    const textChanged =
      next.history.present !== before.history.present &&
      serializeTree(next.history.present) !== serializeTree(before.history.present);
    // Core already re-audits a single rebuilt command when the tree carried flags, so the web pass is skipped for it.
    const webReaudited = auditActive && textChanged && !coreReaudits(trimmed, before.history.present);
    if (webReaudited) {
      next = { ...next, history: reaudit(next.history) };
    }
    next = revalidateSelection(before.history.present, next);
    // The review is started after the commit below. It carries the document text it was built from.
    const review =
      auditRan && entry && !entry.error && isLlmConfigured()
        ? { markdown: serializeTree(next.history.present), report: entry.body }
        : null;
    const exportAt = stages.findIndex((stage) => stage === "System.Export" || stage === "Review.Export");
    const exportToken = stages[exportAt];
    if (exportAt >= 0 && exportToken !== undefined && entry) {
      // Export the state as it was at the export stage, not after later stages. Core is pure
      // and deterministic, so re-running the stages up to the export reproduces that state exactly.
      const last = exportAt === stages.length - 1;
      const upTo = last
        ? next
        : await runLine(before, stages.slice(0, exportAt + 1).join(" -> "), BUILTIN_REGISTRY, { padText: redactPad(state.toolText) });
      const exportEntry = upTo.log.at(-1);
      if (exportEntry && !exportEntry.error) {
        // When System.Export is the last stage, core has already written the audited Markdown into the log body. That text
        // is reused, so it is built once. A web reaudit after the export changes the tree, so the body is not reused then.
        const reused =
          last && exportToken === "System.Export" && !webReaudited ? exportSectionMarkdown(entry.body, exportToken) : null;
        const { markdown, receipt } =
          exportToken === "Review.Export"
            ? downloadReviewSummary(upTo)
            : downloadAuditedSpec(upTo.history.present, reused);
        const full = `### ${exportToken}\n${markdown}`;
        if (entry.body.includes(full)) {
          const compact = stamp({
            ...entry,
            body: entry.body.replace(full, () => `### ${exportToken}\n${receipt}`),
          });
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
    // The review is tagged with the revision after this commit. Any later undo, redo, or text change drops it.
    if (review) void appendAiReview(review.markdown, review.report, documentRevision);
    if (affected.length > 0) {
      clearTimeout(highlightTimer);
      highlightTimer = setTimeout(() => setState({ highlight: EMPTY_HIGHLIGHT }), HIGHLIGHT_MS);
    }
  });
}

