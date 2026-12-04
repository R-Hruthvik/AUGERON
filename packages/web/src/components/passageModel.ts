import {
  buildBrief,
  coordinatesMentioned,
  findingLines,
  flattenNodes,
  flattenProjected,
  formatLogBody,
  summarizeLogEntry,
  type DocNode,
  type DocumentTree,
  type FlagType,
  type LogEntry,
  type NodeFlag,
  type ProjectedNode,
  type ViewSpecCode,
} from "@augeron/core";

/** The five UMBRA filters in ribbon order, each bound to one View-Spec code. */
export const VIEW_FILTERS = [
  { label: "All", code: "a" },
  { label: "Structure", code: "h" },
  { label: "First-Line", code: "f" },
  { label: "Warnings", code: "u" },
  { label: "Key Lines", code: "r" },
] as const satisfies readonly { label: string; code: ViewSpecCode }[];

export type FilterLabel = (typeof VIEW_FILTERS)[number]["label"];

/** Flag labels as text, so a flag type never depends on colour alone. */
export const FLAG_LABELS: Record<FlagType, string> = {
  UNVERIFIED_CLAIM: "UNVERIFIED",
  CONTRADICTION: "CONTRADICTION",
  AMBIGUOUS_TERM: "AMBIGUOUS",
  REQUIREMENT_SMELL: "SMELL",
  BROKEN_REF: "BROKEN REF",
};

/** One row of the reader: a heading, a body paragraph, or a Brief sentence. */
export interface Passage {
  /** Stable React key and scroll target. */
  key: string;
  /** Node id for selection, or null for a Brief sentence. */
  nodeId: string | null;
  /** The § coordinate, as the document spells it (it already includes the § mark). */
  coord: string;
  heading: boolean;
  /** Heading text without # marks. Empty for body paragraphs. */
  title: string;
  firstLine: string;
  body: string;
  hiddenWords: number;
  keyLine: boolean;
  flags: readonly NodeFlag[];
  /** Other § addresses this passage names, in order of first appearance. */
  refs: readonly string[];
}

const HTML_COMMENT = /<!--[\s\S]*?-->/g;

function clean(text: string): string {
  return text.replace(HTML_COMMENT, "").trim();
}

function ownCoordFirst(refs: readonly string[], coord: string): string[] {
  return refs.filter((ref) => ref !== coord);
}

function fromNode(node: DocNode, tree: DocumentTree): Passage {
  const heading = node.role === "Heading";
  const text = clean(heading ? node.rawText.replace(/^#+\s*/, "") : node.rawText);
  const first = clean(node.firstSentence);
  const hasFirst = !heading && first.length > 0 && text.startsWith(first);
  return {
    key: node.id,
    nodeId: node.id,
    coord: node.coordinate,
    heading,
    title: heading ? text : "",
    firstLine: heading ? "" : hasFirst ? first : text,
    body: hasFirst ? text.slice(first.length).trim() : "",
    hiddenWords: node.hiddenWordCount,
    keyLine: node.role === "Requirement",
    flags: node.flags,
    refs: ownCoordFirst(coordinatesMentioned(text, tree.indexByCoord), node.coordinate),
  };
}

/** The passages the reader draws, in document order, from the projected tree. */
export function passagesFromProjection(projected: readonly ProjectedNode[], tree: DocumentTree): Passage[] {
  return flattenProjected(projected).map((item) => fromNode(item.node, tree));
}

/** The passages of Brief mode. Core picks the sentences. Each carries its paragraph's coordinate. */
export function passagesFromBrief(tree: DocumentTree, perSection: number): Passage[] {
  const byCoord = new Map(flattenNodes(tree).map((node) => [node.coordinate, node]));
  const out: Passage[] = [];
  for (const section of buildBrief(tree, perSection).sections) {
    if (section.heading) {
      const node = byCoord.get(section.heading.coordinate);
      if (node) out.push(fromNode(node, tree));
    }
    for (const sentence of section.sentences) {
      const node = byCoord.get(sentence.coordinate);
      out.push({
        key: `brief-${sentence.sentenceId}`,
        nodeId: node?.id ?? null,
        coord: sentence.coordinate,
        heading: false,
        title: "",
        firstLine: sentence.text,
        body: "",
        hiddenWords: 0,
        keyLine: false,
        flags: [],
        refs: ownCoordFirst(coordinatesMentioned(sentence.text, tree.indexByCoord), sentence.coordinate),
      });
    }
  }
  return out;
}

/** Total flags on the tree, the number the Warnings tab shows. */
export function totalFlags(tree: DocumentTree): number {
  return flattenNodes(tree).reduce((sum, node) => sum + node.flags.length, 0);
}

export type EchoKind = "system" | "warning" | "success" | "ritual";

export interface Echo {
  key: string;
  at: number | undefined;
  kind: EchoKind;
  title: string;
  summary: string;
  /** Up to PREVIEW_LINES finding or output lines. */
  lines: readonly string[];
  refs: readonly string[];
}

const PREVIEW_LINES = 4;
const LINE_CLIP = 140;

function clip(line: string): string {
  return line.length > LINE_CLIP ? `${line.slice(0, LINE_CLIP - 1)}…` : line;
}

function kindOf(entry: LogEntry): EchoKind {
  if (entry.error !== undefined) return "warning";
  if (/^(Spec|Cite|Outline)\./.test(entry.title)) return "ritual";
  if (/^(Doc|Edit|System\.Undo|System\.Redo)/.test(entry.title)) return "success";
  return "system";
}

/** A System.Log entry as one line of the Echo Stream. */
export function echoOf(entry: LogEntry, key: number, at: number | undefined, tree: DocumentTree): Echo {
  const body = formatLogBody(entry);
  const findings = findingLines(entry);
  const lines = (findings.length > 0 ? findings : body.split("\n").slice(1).filter((line) => line.trim().length > 0))
    .slice(0, PREVIEW_LINES)
    .map(clip);
  return {
    key: String(key),
    at,
    kind: kindOf(entry),
    title: entry.title,
    summary: summarizeLogEntry(entry),
    lines,
    refs: coordinatesMentioned(`${entry.error ?? ""}\n${body}`, tree.indexByCoord),
  };
}
