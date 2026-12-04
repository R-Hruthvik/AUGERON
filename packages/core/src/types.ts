export type SemanticRole =
  | 'Heading'
  | 'Requirement'
  | 'Claim'
  | 'Evidence'
  | 'Assumption'
  | 'Prose';

export type ViewSpecCode = 'a' | 'h' | 'f' | 'u' | 'r';

export type FlagType =
  | 'UNVERIFIED_CLAIM'
  | 'CONTRADICTION'
  | 'AMBIGUOUS_TERM'
  | 'REQUIREMENT_SMELL'
  | 'BROKEN_REF';

export interface NodeFlag {
  type: FlagType;
  message: string;
  relatedCoordinate?: string;
}

export interface DocNode {
  id: string;
  coordinate: string;          // e.g., "§2.1b"
  depth: number;               // 1..6 for Headings; parent.depth + 1 for body nodes
  role: SemanticRole;
  rawText: string;             // Canonical source text (never altered by ViewSpecs)
  firstSentence: string;       // Precomputed opening sentence for 'f' ViewSpec
  hiddenWordCount: number;     // Word count omitted in 'f' ViewSpec
  citations: string[];         // Extracted [1], URLs, or §coords
  flags: NodeFlag[];
  children: DocNode[];
  /**
   * Where the node sits in the markdown given to parseDocument. Optional, so trees built elsewhere stay valid.
   * Lines and columns are 1-based (SARIF style). Columns count UTF-16 code units. Offsets are 0-based UTF-16
   * indexes into that markdown. The end is exclusive, so markdown.slice(startOffset, endOffset) is the node's
   * source text, with its original line endings (CRLF stays CRLF in the slice, while rawText uses LF).
   */
  source?: {
    startLine: number;
    startColumn: number;
    endLine: number;
    endColumn: number;
    startOffset: number;
    endOffset: number;
  };
}

export interface DocumentTree {
  id: string;
  title: string;
  version: number;
  rootNodes: DocNode[];
  indexByCoord: Record<string, string>; // "§2.1b" -> DocNode.id
}

export interface ProjectedNode {
  node: DocNode;
  displayText: string;
  collapsed: boolean;
  truncated: boolean;
  children: ProjectedNode[];
}

export interface ParsedCommand {
  raw: string;                 // e.g., "View.Spec(u)"
  module: string;              // "View"
  action: string;              // "Spec"
  arg?: string;                // "u"
}

/**
 * Heading depth limit set by View.Level(n). A positive integer. Undefined means no level clip.
 * It is a separate projection dimension from ViewSpecCode, and it layers on top of the active view.
 */
export type LevelClip = number;

/**
 * Sentence count per section set by View.Brief(n). A positive integer. Undefined means the brief is off.
 * Like LevelClip, it is a projection setting, so it never changes the tree.
 */
export type BriefCount = number;

export interface CommandContext {
  tree: DocumentTree;
  selectedNodeIds: string[];
  selectedText: string;
  activeViewSpec: ViewSpecCode;
  activeLevel?: LevelClip;
  activeBrief?: BriefCount;
  /** Review marks. Undefined means none, as for a stateless caller such as the MCP server. */
  reviews?: ReviewMarks;
  /** Review comments. Undefined means none, as for reviews. */
  comments?: readonly ReviewComment[];
  /** System.Tool text. Undefined outside the browser, so Tool.Check refuses to run there. */
  padText?: string;
  /** Rule config from .augeron.json. Undefined applies none, as in the browser. */
  config?: AuditConfig;
}

/** Options for runLine. padText is the System.Tool text, which only Tool.Check reads. */
export interface RunOptions {
  padText?: string;
  /** Rule config applied by every command that sets audit flags. Undefined applies none. */
  config?: AuditConfig;
}

/** A paragraph or heading address with a short excerpt of its text. Used by Find.Look and Link.Back. */
export interface AddressExcerpt {
  coordinate: string;
  excerpt: string;
}

/** One command stage of a System.Tool line, as Tool.Check reads it. */
export interface ToolCheckStage {
  /** The stage as written, for example "View.Spec(u)". */
  token: string;
  /** Catalog scope of the command, for example "Full Doc". Null when the stage names no known command. */
  reads: string | null;
  /** True when the command changes the document tree. */
  mutates: boolean;
  /** What is wrong with this stage, or null when it parses and names a known command. */
  error: string | null;
}

/** One checked System.Tool line. Blank lines and "#" group headings are not checked. */
export interface ToolCheckLine {
  /** 1-based line number in the pad, so it matches the editor. */
  lineNumber: number;
  text: string;
  stages: ToolCheckStage[];
  /** What is wrong with the whole line, such as a line with no command. Null when the line is valid. */
  error: string | null;
  /** True when a valid stage of this line changes the document tree. */
  mutates: boolean;
}

export interface ToolCheckReport {
  lines: ToolCheckLine[];
  /** Number of lines with a line error or a stage error. */
  errorLines: number;
}

export interface CommandOutcome {
  updatedTree: DocumentTree;
  nextViewSpec?: ViewSpecCode;
  /** undefined keeps the current level clip, null clears it, a number sets it. */
  nextLevel?: LevelClip | null;
  /** undefined keeps the current brief, null turns it off, a number turns it on with that sentence count. */
  nextBrief?: BriefCount | null;
  /** Replaces the review marks when the command sets or clears one. Never changes the text. */
  nextReviews?: ReviewMarks;
  /** Replaces the review comments when the command adds or changes one. Never changes the text. */
  nextComments?: readonly ReviewComment[];
  logTitle: string;
  logBody: string;
  affectedCoordinates: string[];
  mutated: boolean;
  error?: string;
}

export type CommandHandler = (
  ctx: CommandContext,
  arg?: string,
) => Promise<CommandOutcome> | CommandOutcome;

/** One sentence of a body paragraph. Headings and code fences have no sentences. */
export interface SourceSentence {
  /** Unique within a tree: the owning node id and the sentence index inside that node. */
  sentenceId: string;
  /** Address of the paragraph that holds the sentence. */
  coordinate: string;
  /** The sentence as written, with whitespace runs collapsed to one space. */
  text: string;
  /** The whole paragraph, with whitespace collapsed. A sentence must be verbatim inside it. */
  paragraph: string;
  /** RFC 2119 keywords in the sentence, in order. Empty when the sentence has none. */
  modals: string[];
  /** The if, when, unless, and except clauses, joined by "; ". Null when there are none. */
  condition: string | null;
}

export interface BriefSentence {
  sentenceId: string;
  coordinate: string;
  text: string;
  /** True when the sentence is kept only because a kept sentence starts with "this", "it", or "such". */
  context: boolean;
}

export interface BriefSection {
  /** The heading's address and text. Null for text before the first heading. */
  heading: { coordinate: string; text: string } | null;
  /** Kept sentences, in source order. */
  sentences: BriefSentence[];
  /** Sentences in the section before the brief. */
  sentenceCount: number;
}

export interface BriefResult {
  perSection: number;
  sections: BriefSection[];
  wordsBefore: number;
  wordsAfter: number;
  /** The footer line, with the word counts. */
  footer: string;
  /** One message per kept sentence that is not verbatim or that changed a protected word. Empty when all pass. */
  guardFailures: string[];
}

export interface LedgerRow {
  sentenceId: string;
  coordinate: string;
  /** RFC 2119 keywords in the sentence, joined by ", ". */
  modal: string;
  condition: string | null;
  text: string;
  /** True when the sentence is kept in the View.Brief output with the same sentence count. */
  inBrief: boolean;
}

export interface LedgerReport {
  perSection: number;
  rows: LedgerRow[];
  inBrief: number;
  omitted: number;
  /** Kept brief sentences that have a modal keyword but no ledger row. Must be 0. */
  unaccounted: number;
  /** Same format as BriefResult.guardFailures, for the ledger rows. */
  guardFailures: string[];
}

/**
 * Review marks, keyed by § address. Each value is the fingerprint of that paragraph's text when it was
 * marked, so a mark stops counting once the paragraph text changes. Marks live outside rawText.
 */
export type ReviewMarks = Readonly<Record<string, string>>;

/**
 * A reviewer's comment on one § node. Like review marks, comments live outside rawText and outside undo history.
 * `coordinate` and `fingerprint` are the node's address and text fingerprint when the comment was added. A comment is
 * stale when the node at `coordinate` no longer has that fingerprint, and orphaned when `coordinate` no longer exists.
 */
export interface ReviewComment {
  /** "c" followed by seq, for example "c3". Never reused. */
  id: string;
  coordinate: string;
  fingerprint: string;
  text: string;
  status: 'open' | 'resolved';
  seq: number;
}

/** The view state that decides what a view hides. An active brief takes precedence over the view code. */
export interface HiddenViewState {
  view: ViewSpecCode;
  level?: LevelClip;
  brief?: BriefCount;
}

/** What the current view hides, for the footer under the Document Track. */
export interface HiddenSummary {
  /** Body paragraphs that are not shown at all (no sentence of them is shown, in View.Brief). */
  paragraphs: number;
  /** Headings that are not shown. View.Brief does not count headings, because it shows only sentences. */
  headings: number;
  /** Sentences hidden inside paragraphs that are still shown (View-Spec f, and View.Brief). */
  sentences: number;
  /** Words in those hidden sentences. */
  words: number;
  /** § addresses of every hidden paragraph or heading, and every paragraph with hidden sentences, in document order. */
  addresses: string[];
  /** The filters that hide text, for example "View.Spec(f)" or "View.Brief(2), View.Level(2)". */
  filters: string;
  /** One footer line, for example "12 sentences (340 words) hidden by View.Spec(f)." */
  text: string;
}

/**
 * The result of patchNode. On success, the new tree is fully re-audited, and affectedCoordinates lists the
 * patched node's new address and every node whose flags changed, in document order.
 */
export type PatchResult =
  | { ok: true; tree: DocumentTree; affectedCoordinates: string[] }
  | { ok: false; error: string };

/** The quality score of one scored node. Scores are integers from 0 to 100. */
export interface NodeScore {
  coordinate: string;
  score: number;
}

/**
 * The quality score of a document. `score` is the rounded mean of the scored nodes, or 100 when none are scored.
 * `nodes` lists every scored node, sorted by score ascending and then by coordinate.
 */
export interface DocumentScore {
  score: number;
  scoredNodes: number;
  nodes: NodeScore[];
}

/** A paragraph or heading that exists in one version of a document only. `text` is its rawText. */
export interface ComparedNode {
  coordinate: string;
  role: SemanticRole;
  text: string;
}

/**
 * A node matched across two versions by its coordinate and role, whose text differs. Both addresses are kept,
 * so a reader can see where the paragraph sat in each version.
 */
export interface ChangedNode {
  beforeCoordinate: string;
  afterCoordinate: string;
  role: SemanticRole;
  beforeText: string;
  afterText: string;
}

/** A flag that one version has and the other does not. `coordinate` is the node's address in the version the flag sits in. */
export interface ComparedFlag {
  coordinate: string;
  type: FlagType;
  message: string;
}

/**
 * The difference between two versions of a document. Every list is in after-document order, then by type and message.
 * Removed nodes and resolved flags on removed nodes have no after address, so they sit where their predecessor sits in the after version.
 */
export interface DocumentComparison {
  /** Nodes that exist only in the after version. */
  added: ComparedNode[];
  /** Nodes that exist only in the before version. */
  removed: ComparedNode[];
  /** Nodes matched across the versions whose text differs. */
  changed: ChangedNode[];
  /** Flags in the after version that the before version does not have. A flag's identity is its type and message. */
  newFlags: ComparedFlag[];
  /** Flags in the before version that the after version does not have. */
  resolvedFlags: ComparedFlag[];
  /** scoreDocument of the before version. */
  beforeScore: number;
  /** scoreDocument of the after version. */
  afterScore: number;
}

/** Severity names for a flag. Front ends map them to their own levels. Core carries them and does not read them. */
export type AuditSeverity = "error" | "warning" | "info";

/**
 * Rule settings from an .augeron.json file. parseAuditConfig in analyzers/auditConfig.ts validates an untrusted object
 * into this shape. computeAuditFlags applies disable, disableRules, and glossary. severity is for front ends.
 */
export type AuditConfig = {
  /** Flag types to drop from every node. */
  disable?: FlagType[];
  /** Prefixes of REQUIREMENT_SMELL messages to drop, such as "INCOSE R24" or "RFC 8174". */
  disableRules?: string[];
  /** Terms treated as defined: no INCOSE R37 flag for the acronym, and no AMBIGUOUS_TERM flag for the term. Case-insensitive. */
  glossary?: string[];
  /** Severity per flag type, for the CLI and VS Code. */
  severity?: Partial<Record<FlagType, AuditSeverity>>;
};

/** One sentence in an NLI candidate pair: its § address and its text, with whitespace collapsed. */
export interface NliSentence {
  coordinate: string;
  text: string;
}

/**
 * Two requirement sentences from different nodes that share a subject or key noun. The optional NLI pass reads
 * `premise` first, then scores whether it contradicts `hypothesis`. The premise is the earlier sentence in document order.
 */
export interface NliCandidatePair {
  premise: NliSentence;
  hypothesis: NliSentence;
}
