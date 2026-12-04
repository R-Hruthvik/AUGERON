import type { DocNode, DocumentTree, NodeFlag } from "../types.js";
import { letterSuffix } from "./coordinate.js";
import { linesSpanScanner, type LinesSpanScanner } from "./codeSpans.js";
import {
  brokenRefFlags,
  classifyRole,
  extractCitations,
  isCodeFence,
  splitFirstSentence,
  unverifiedClaimFlags,
} from "./classifier.js";
import { citationKeyFlags, collectReferenceKeys } from "./citations.js";
import { flattenNodeList, serializeTree } from "./flatten.js";
import { suppressFlags } from "../analyzers/suppress.js";

const HEADING_LINE = /^(#{1,6})[ \t]+(\S.*)$/;
const FENCE_OPEN = /^[ \t]{0,3}(`{3,}|~{3,})/;

type SourceSpan = NonNullable<DocNode["source"]>;

/**
 * One physical line of the input. `start` is the offset of its first character. `end` is the offset just past its
 * last character, and it leaves out the "\n" or "\r\n" terminator. The line's source is markdown.slice(start, end).
 */
interface Line {
  text: string;
  number: number;
  start: number;
  end: number;
}

type Block =
  | { kind: "heading"; level: number; text: string; source: SourceSpan }
  | { kind: "body"; text: string; source: SourceSpan };

/** Splits on "\n", and drops one "\r" before each "\n", the same way /\r?\n/ does. */
function splitLines(markdown: string): Line[] {
  const lines: Line[] = [];
  let start = 0;
  for (;;) {
    const newline = markdown.indexOf("\n", start);
    const hasNewline = newline !== -1;
    const stop = hasNewline ? newline : markdown.length;
    const end = hasNewline && stop > start && markdown[stop - 1] === "\r" ? stop - 1 : stop;
    lines.push({ text: markdown.slice(start, end), number: lines.length + 1, start, end });
    if (!hasNewline) return lines;
    start = newline + 1;
  }
}

/** The span from the start of `first` to the end of `last`. Whole lines start at column 1. */
function spanOf(first: Line, last: Line): SourceSpan {
  return {
    startLine: first.number,
    startColumn: 1,
    endLine: last.number,
    endColumn: last.end - last.start + 1,
    startOffset: first.start,
    endOffset: last.end,
  };
}

/** Returns the opening fence marker when `line` closes a fence opened with `marker`. */
function closesFence(line: string, marker: string): boolean {
  const match = FENCE_OPEN.exec(line);
  if (!match || !/^[ \t]{0,3}(`{3,}|~{3,})[ \t]*$/.test(line)) return false;
  const run = match[1] ?? "";
  return run[0] === marker[0] && run.length >= marker.length;
}

/**
 * True when an HTML comment is still open at the end of `line`. `startsInside` says whether the line begins inside a
 * comment. Only "-->" closes a comment.
 *
 * Backtick code spans follow the CommonMark length rule in codeSpans.ts. A "<!--" inside a code span is an example,
 * so it does not open a comment. A span that opens before a "<!--" wins, and the scan resumes after the span.
 *
 * This differs from the regex this replaced, /<!--|(`+)[^\n]*?\1/g, in two ways:
 *  1. A closer may match a prefix of a longer run. In "x `a```<!--`" the regex closed the span at the first of the
 *     three backticks, so the "<!--" opened a comment. The new scan closes the span only at the one-backtick run,
 *     so the "<!--" stays inside it.
 *  2. An opener of three or more backticks may shrink to a shorter opener when no run of the same length follows.
 *     In "x ```x <!-- y `" the regex paired the backticks into spans, and the second span ran to the last backtick
 *     and hid the "<!--". The new scan treats the run of three as literal text, so the "<!--" opens a comment.
 *
 * The scan is linear in the line length. Each run is visited once, the next "<!--" is searched for only after the
 * position passes it, and each "-->" is searched for from the position after the previous one.
 *
 * A code span may cross line ends inside one paragraph, as CommonMark allows. `spans` reads every line of the
 * document, and `lineStart` is this line's absolute offset in it. `codeUntil` is the absolute end of a span that an
 * earlier line opened, or -1. The result gives the comment state and the end of a span that runs past this line.
 */
function endsInsideComment(
  line: string,
  startsInside: boolean,
  spans: LinesSpanScanner,
  lineStart: number,
  codeUntil: number,
): { comment: boolean; codeUntil: number } {
  const lineEnd = lineStart + line.length;
  // A span from an earlier line covers this whole line, or ends inside it.
  if (codeUntil > lineEnd) return { comment: startsInside, codeUntil };
  let inside = startsInside;
  let pos = codeUntil > lineStart ? codeUntil - lineStart : 0;
  let open = line.indexOf("<!--", pos); // the first "<!--" at or after pos, or -1
  for (;;) {
    if (inside) {
      const close = line.indexOf("-->", pos);
      if (close === -1) return { comment: true, codeUntil: -1 };
      inside = false;
      pos = close + 3;
      continue;
    }
    if (open !== -1 && open < pos) open = line.indexOf("<!--", pos);
    const found = spans.next(lineStart + pos);
    const span = found !== null && found.start < lineEnd ? found : null;
    if (open !== -1 && (span === null || open < span.start - lineStart)) {
      inside = true;
      pos = open + 4;
      continue;
    }
    if (span === null) return { comment: false, codeUntil: -1 };
    if (span.end > lineEnd) return { comment: false, codeUntil: span.end };
    pos = span.end - lineStart;
  }
}

/**
 * Splits markdown into heading lines and blank-line-separated body paragraphs.
 * Fenced code blocks (``` or ~~~) are one body block. Lines inside a fence are never headings.
 * HTML comments are one body block too. Blank lines and heading-like lines inside a comment are text.
 */
function splitBlocks(markdown: string): Block[] {
  const blocks: Block[] = [];
  let pending: Line[] = [];
  let fence: string | null = null;
  let comment = false;
  const flush = (): void => {
    const first = pending[0];
    const last = pending.at(-1);
    if (first !== undefined && last !== undefined) {
      blocks.push({
        kind: "body",
        text: pending.map((line) => line.text).join("\n"),
        source: spanOf(first, last),
      });
    }
    pending = [];
  };
  const lines = splitLines(markdown);
  const spans = linesSpanScanner(lines.map((line) => line.text));
  let codeUntil = -1;
  const scan = (text: string, index: number, startsInside: boolean): boolean => {
    const state = endsInsideComment(text, startsInside, spans, spans.lineStarts[index] ?? 0, codeUntil);
    codeUntil = state.codeUntil;
    return state.comment;
  };
  for (const [index, line] of lines.entries()) {
    const text = line.text;
    if (fence !== null) {
      pending.push(line);
      if (closesFence(text, fence)) {
        fence = null;
        flush();
      }
      continue;
    }
    if (comment) {
      // Fence openers and heading-like lines are text here. The line that closes the comment does not end the block.
      // A blank line that would start the block is skipped, so a comment that opens on a heading line keeps no leading blank.
      if (pending.length === 0 && text.trim() === "") continue;
      pending.push(line);
      comment = scan(text, index, true);
      continue;
    }
    const open = FENCE_OPEN.exec(text);
    if (open) {
      flush();
      fence = open[1] ?? "```";
      pending.push(line);
      continue;
    }
    const heading = HEADING_LINE.exec(text);
    if (heading) {
      flush();
      blocks.push({ kind: "heading", level: (heading[1] ?? "").length, text, source: spanOf(line, line) });
      comment = scan(text, index, false);
    } else if (text.trim() === "") {
      flush();
    } else {
      pending.push(line);
      comment = scan(text, index, false);
    }
  }
  flush();
  return blocks;
}

/** The open state at the end of a document, read with the same rules as splitBlocks. */
function endState(markdown: string): { fence: string | null; comment: boolean } {
  let fence: string | null = null;
  let comment = false;
  const lines = splitLines(markdown).map((line) => line.text);
  const spans = linesSpanScanner(lines);
  let codeUntil = -1;
  for (const [index, line] of lines.entries()) {
    if (fence !== null) {
      if (closesFence(line, fence)) fence = null;
      continue;
    }
    const open = comment ? null : FENCE_OPEN.exec(line);
    if (open) {
      fence = open[1] ?? "```";
      continue;
    }
    const state = endsInsideComment(line, comment, spans, spans.lineStarts[index] ?? 0, codeUntil);
    comment = state.comment;
    codeUntil = state.codeUntil;
  }
  return { fence, comment };
}

/**
 * Returns the marker of a fence that is still open at the end of `markdown`, or null.
 * Text appended after an open fence would become code, so callers close it first.
 */
export function openFenceMarker(markdown: string): string | null {
  return endState(markdown).fence;
}

export interface ParseOptions {
  id?: string;
  version?: number;
}

/** FNV-1a hash, used for a deterministic default document id. */
function fnv1a(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/**
 * Parses markdown or plain text into a DocumentTree with § coordinates.
 * Headings nest by level. Each body paragraph is a child of the most recent heading.
 * Body text before any heading belongs to the preamble, which uses §0a, §0b, and so on.
 * Each node records its source span (`source`) in the given markdown, so its offsets index into that string.
 */
export function parseDocument(markdown: string, options: ParseOptions = {}): DocumentTree {
  type Key = DocNode | "root" | "preamble";
  const rootNodes: DocNode[] = [];
  const headingStack: DocNode[] = [];
  const headingIds = new Set<string>();
  const counters = new Map<Key, { headings: number; bodies: number }>();
  const countersFor = (key: Key): { headings: number; bodies: number } => {
    const existing = counters.get(key);
    if (existing) return existing;
    const created = { headings: 0, bodies: 0 };
    counters.set(key, created);
    return created;
  };

  let sequence = 0;
  const createNode = (coordinate: string, depth: number, rawText: string, source: SourceSpan): DocNode => {
    sequence += 1;
    return {
      id: `n${sequence}`,
      coordinate,
      depth,
      role: "Prose",
      rawText,
      firstSentence: rawText,
      hiddenWordCount: 0,
      citations: [],
      flags: [],
      children: [],
      source,
    };
  };

  for (const block of splitBlocks(markdown)) {
    if (block.kind === "heading") {
      while (
        headingStack.length > 0 &&
        (headingStack.at(-1)?.depth ?? 0) >= block.level
      ) {
        headingStack.pop();
      }
      const owner = headingStack.at(-1) ?? null;
      const counter = countersFor(owner ?? "root");
      counter.headings += 1;
      // Parent-relative numbering keeps coordinates valid when a level is skipped.
      const coordinate = owner
        ? `${owner.coordinate}.${counter.headings}`
        : `§${counter.headings}`;
      const node = createNode(coordinate, block.level, block.text, block.source);
      (owner ? owner.children : rootNodes).push(node);
      headingIds.add(node.id);
      headingStack.push(node);
    } else {
      const parent = headingStack.at(-1) ?? null;
      const counter = countersFor(parent ?? "preamble");
      const letter = letterSuffix(counter.bodies);
      counter.bodies += 1;
      const coordinate = parent ? `${parent.coordinate}${letter}` : `§0${letter}`;
      const node = createNode(coordinate, parent ? parent.depth + 1 : 1, block.text, block.source);
      (parent ? parent.children : rootNodes).push(node);
    }
  }

  const flat = flattenNodeList(rootNodes);
  const indexByCoord: Record<string, string> = {};
  for (const node of flat) {
    indexByCoord[node.coordinate] = node.id;
  }

  for (const node of flat) {
    const isHeading = headingIds.has(node.id);
    node.role = classifyRole(node.rawText, isHeading);
    node.citations = extractCitations(node.rawText);
    if (isHeading) {
      node.firstSentence = node.rawText;
      node.hiddenWordCount = 0;
    } else {
      const split = splitFirstSentence(node.rawText);
      node.firstSentence = split.firstSentence;
      node.hiddenWordCount = split.hiddenWordCount;
    }
  }

  const referenceKeys = collectReferenceKeys(flat);
  const rawFlags = new Map<string, NodeFlag[]>();
  for (const node of flat) {
    const fenced = isCodeFence(node.rawText);
    rawFlags.set(node.id, [
      ...(fenced ? [] : brokenRefFlags(node.rawText, indexByCoord)),
      ...(fenced ? [] : citationKeyFlags(node.rawText, referenceKeys)),
      ...unverifiedClaimFlags(node, referenceKeys),
    ]);
  }
  // augeron-disable comments apply here too, so a suppressed node has no flags at parse time either.
  const flagsById = suppressFlags(flat, rawFlags);
  for (const node of flat) {
    node.flags = flagsById.get(node.id) ?? [];
  }

  const firstHeading =
    flat.find((node) => headingIds.has(node.id) && node.depth === 1) ??
    flat.find((node) => headingIds.has(node.id));
  const title = firstHeading ? firstHeading.rawText.replace(/^#+\s+/, "") : "Untitled";

  return {
    id: options.id ?? `doc-${fnv1a(markdown)}`,
    title,
    version: options.version ?? 1,
    rootNodes,
    indexByCoord,
  };
}

/**
 * Rebuilds a tree from edited markdown, keeping the document id and bumping the version.
 * Used by mutating commands.
 */
export function rebuildDocument(tree: DocumentTree, markdown: string): DocumentTree {
  return parseDocument(markdown, { id: tree.id, version: tree.version + 1 });
}

/**
 * Re-serializes a tree and appends extra markdown. Used by Doc.InjectFlaw.
 * An open code fence or HTML comment is closed first, so the appended paragraphs stay outside it.
 */
export function appendMarkdown(tree: DocumentTree, extra: string): string {
  const base = serializeTree(tree);
  if (base.length === 0) return extra;
  const state = endState(base);
  const closer = state.fence ?? (state.comment ? "-->" : null);
  const closed = closer === null ? base : `${base}\n${closer}`;
  return `${closed}\n\n${extra}`;
}
