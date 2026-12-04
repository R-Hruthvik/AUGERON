import { flattenNodes } from "../ast/flatten.js";
import { parseDocument } from "../ast/parser.js";
import type {
  AuditConfig,
  ChangedNode,
  ComparedFlag,
  ComparedNode,
  DocNode,
  DocumentComparison,
  NodeFlag,
} from "../types.js";
import { computeAuditFlags } from "./audit.js";
import { scoreDocument } from "./score.js";

/**
 * Where a list entry sits in after-document order. `anchor` is an after-version index. An entry that exists only in the
 * before version takes the anchor of the matched node before it, with kind 1, so it sorts just after that node.
 */
interface Place {
  anchor: number;
  kind: number;
  order: number;
}

interface Placed<T> {
  place: Place;
  /** Breaks ties between entries at one place. Flags use their type and message, and nodes use "". */
  key: string;
  item: T;
}

function compareText(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

function comparePlace(a: Place, b: Place): number {
  return a.anchor - b.anchor || a.kind - b.kind || a.order - b.order;
}

function sortPlaced<T>(entries: readonly Placed<T>[]): T[] {
  return [...entries]
    .sort((a, b) => comparePlace(a.place, b.place) || compareText(a.key, b.key))
    .map((entry) => entry.item);
}

/**
 * A flag's identity: its type and its message with every § coordinate replaced by "§". Messages name other
 * paragraphs by coordinate ("conflicts with ... in §1.2a"), and an inserted heading renumbers them. Without the
 * replacement that edit would report the same contradiction as one new flag and one resolved flag.
 * The type never contains a newline, so the first newline always ends the type.
 */
const COORDINATE_IN_MESSAGE = /§(?:0[a-z]+|[1-9]\d*(?:\.[1-9]\d*)*[a-z]*)/g;
function flagKey(flag: NodeFlag): string {
  return `${flag.type}\n${flag.message.replace(COORDINATE_IN_MESSAGE, "§")}`;
}

/**
 * The flags in `flags` that `others` does not have. Each flag in `others` cancels one matching flag, so two equal flags
 * on a node count as two. The inputs are not changed.
 */
function unmatchedFlags(flags: readonly NodeFlag[], others: readonly NodeFlag[]): NodeFlag[] {
  const counts = new Map<string, number>();
  for (const other of others) {
    const key = flagKey(other);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const out: NodeFlag[] = [];
  for (const flag of flags) {
    const key = flagKey(flag);
    const available = counts.get(key) ?? 0;
    if (available > 0) counts.set(key, available - 1);
    else out.push(flag);
  }
  return out;
}

function flagAt(coordinate: string, flag: NodeFlag): ComparedFlag {
  return { coordinate, type: flag.type, message: flag.message };
}

/**
 * Pairs nodes across the two versions and returns the before index for each matched after index. The first pass pairs
 * nodes with identical rawText, in document order, and each node is used once. A paragraph that moved still matches.
 * The second pass pairs the rest by identical coordinate and role. Nodes left over are added or removed.
 */
function matchNodes(before: readonly DocNode[], after: readonly DocNode[]): Map<number, number> {
  const matches = new Map<number, number>();
  const matchedBefore = new Set<number>();

  const beforeByText = new Map<string, number[]>();
  before.forEach((node, i) => {
    const list = beforeByText.get(node.rawText);
    if (list) list.push(i);
    else beforeByText.set(node.rawText, [i]);
  });
  after.forEach((node, j) => {
    const i = beforeByText.get(node.rawText)?.shift();
    if (i === undefined) return;
    matches.set(j, i);
    matchedBefore.add(i);
  });

  const beforeByCoord = new Map<string, number>();
  before.forEach((node, i) => {
    if (!matchedBefore.has(i)) beforeByCoord.set(node.coordinate, i);
  });
  after.forEach((node, j) => {
    if (matches.has(j)) return;
    const i = beforeByCoord.get(node.coordinate);
    if (i === undefined || before[i]?.role !== node.role) return;
    matches.set(j, i);
    beforeByCoord.delete(node.coordinate);
  });
  return matches;
}

/**
 * Compares two Markdown versions of one document. Both are parsed and audited, nodes are matched across them, and the
 * result lists what was added, removed, or changed, and which audit flags are new or resolved. `config` is applied to
 * both audits the same way computeAuditFlags applies it, so a disabled flag type is absent from the flags and the scores.
 * Pure: the inputs are read and nothing is kept. The same inputs always give the same result.
 */
export function compareDocuments(
  beforeMarkdown: string,
  afterMarkdown: string,
  config?: AuditConfig,
): DocumentComparison {
  const beforeTree = parseDocument(beforeMarkdown);
  const afterTree = parseDocument(afterMarkdown);
  const before = flattenNodes(beforeTree);
  const after = flattenNodes(afterTree);
  const beforeFlags = computeAuditFlags(beforeTree, config);
  const afterFlags = computeAuditFlags(afterTree, config);

  const matches = matchNodes(before, after);
  const afterOfBefore = new Map<number, number>();
  for (const [j, i] of matches) afterOfBefore.set(i, j);

  const added: Placed<ComparedNode>[] = [];
  const changed: Placed<ChangedNode>[] = [];
  const newFlags: Placed<ComparedFlag>[] = [];
  const resolvedFlags: Placed<ComparedFlag>[] = [];

  after.forEach((node, j) => {
    const place: Place = { anchor: j, kind: 0, order: 0 };
    const i = matches.get(j);
    const nowFlags = afterFlags.get(node.id) ?? [];
    if (i === undefined) {
      added.push({ place, key: "", item: { coordinate: node.coordinate, role: node.role, text: node.rawText } });
      for (const flag of nowFlags) newFlags.push({ place, key: flagKey(flag), item: flagAt(node.coordinate, flag) });
      return;
    }
    const old = before[i];
    if (old === undefined) return;
    const oldFlags = beforeFlags.get(old.id) ?? [];
    if (old.rawText !== node.rawText) {
      changed.push({
        place,
        key: "",
        item: {
          beforeCoordinate: old.coordinate,
          afterCoordinate: node.coordinate,
          role: node.role,
          beforeText: old.rawText,
          afterText: node.rawText,
        },
      });
    }
    for (const flag of unmatchedFlags(nowFlags, oldFlags)) {
      newFlags.push({ place, key: flagKey(flag), item: flagAt(node.coordinate, flag) });
    }
    for (const flag of unmatchedFlags(oldFlags, nowFlags)) {
      resolvedFlags.push({ place, key: flagKey(flag), item: flagAt(node.coordinate, flag) });
    }
  });

  const removed: Placed<ComparedNode>[] = [];
  let anchor = -1;
  before.forEach((node, i) => {
    const kept = afterOfBefore.get(i);
    if (kept !== undefined) {
      anchor = kept;
      return;
    }
    const place: Place = { anchor, kind: 1, order: i };
    removed.push({ place, key: "", item: { coordinate: node.coordinate, role: node.role, text: node.rawText } });
    for (const flag of beforeFlags.get(node.id) ?? []) {
      resolvedFlags.push({ place, key: flagKey(flag), item: flagAt(node.coordinate, flag) });
    }
  });

  return {
    added: sortPlaced(added),
    removed: sortPlaced(removed),
    changed: sortPlaced(changed),
    newFlags: sortPlaced(newFlags),
    resolvedFlags: sortPlaced(resolvedFlags),
    beforeScore: scoreDocument(beforeTree, beforeFlags).score,
    afterScore: scoreDocument(afterTree, afterFlags).score,
  };
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

function flagLine(flag: ComparedFlag): string {
  return `- ${flag.coordinate} [${flag.type}] ${flag.message}`;
}

/** The after address, plus the before address when the paragraph moved. */
function changedLine(paragraph: ChangedNode): string {
  const moved = paragraph.beforeCoordinate === paragraph.afterCoordinate ? "" : ` (was ${paragraph.beforeCoordinate})`;
  return `- ${paragraph.afterCoordinate}${moved}`;
}

function section(heading: string, lines: readonly string[]): string {
  return [heading, ...lines].join("\n");
}

/**
 * The comparison as plain text for a System.Log body: a summary line, then one section per non-empty list of new
 * flags, resolved flags, and changed paragraphs. Pure text in, text out.
 */
export function renderComparison(comparison: DocumentComparison): string {
  const { newFlags, resolvedFlags, added, removed, changed, beforeScore, afterScore } = comparison;
  const summary =
    `${plural(newFlags.length, "new flag")}, ${resolvedFlags.length} resolved, ${added.length} added, ` +
    `${removed.length} removed, ${plural(changed.length, "changed paragraph")}. Score ${beforeScore} -> ${afterScore}.`;
  const sections: string[] = [summary];
  if (newFlags.length > 0) sections.push(section("### New flags", newFlags.map(flagLine)));
  if (resolvedFlags.length > 0) sections.push(section("### Resolved flags", resolvedFlags.map(flagLine)));
  if (changed.length > 0) sections.push(section("### Changed paragraphs", changed.map(changedLine)));
  return sections.join("\n\n");
}
