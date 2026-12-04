import {
  flattenNodes,
  flattenProjected,
  projectTree,
  type DocNode,
  type DocumentTree,
  type ViewSpecCode,
} from "@augeron/core";

/**
 * Presentation model for the Lantern Ridge. It maps the document onto a line of lanterns and reads the audit flags
 * that core already attached to the nodes. It runs no analysis of its own.
 */

export type LanternTone = "normal" | "contradiction" | "broken";

/** Above this many lanterns the ridge scrolls sideways instead of fitting every lantern into one row. */
export const RIDGE_DENSE_THRESHOLD = 24;

/** The width of one lantern's hit area in px. The dense track gives each lantern at least this much room. */
export const RIDGE_LANTERN_PX = 24;

/** True when the ridge draws its dense, scrolling track. Ridges with 24 or fewer lanterns keep the single row. */
export function isDenseRidge(count: number): boolean {
  return count > RIDGE_DENSE_THRESHOLD;
}

export interface Lantern {
  id: string;
  coordinate: string;
  /** Left offset on the ridge, from 0 to 100, evenly spaced in document order. */
  position: number;
  tone: LanternTone;
  /** True when the current View-Spec hides this node. A dimmed lantern does not scroll the document. */
  dimmed: boolean;
}

/** Each node's flags, keyed by node id. The shape scoreDocument reads. */
export function flagsById(tree: DocumentTree): Map<string, DocNode["flags"]> {
  return new Map(flattenNodes(tree).map((node) => [node.id, node.flags]));
}

/** The lantern tone of one node. A broken reference wins over a contradiction. */
function toneOf(node: DocNode): LanternTone {
  if (node.flags.some((flag) => flag.type === "BROKEN_REF")) return "broken";
  if (node.flags.some((flag) => flag.type === "CONTRADICTION")) return "contradiction";
  return "normal";
}

/**
 * One lantern per node, in document order. A node's position is its index over the last index, scaled to 0 to 100.
 * A single-node document puts its lantern in the middle.
 */
export function lanternsFor(tree: DocumentTree, visibleIds: ReadonlySet<string>): Lantern[] {
  const nodes = flattenNodes(tree);
  const last = nodes.length - 1;
  return nodes.map((node, index) => ({
    id: node.id,
    coordinate: node.coordinate,
    position: last <= 0 ? 50 : (index / last) * 100,
    tone: toneOf(node),
    dimmed: !visibleIds.has(node.id),
  }));
}

/** The ids of the nodes the View-Spec and level clip show. The ridge dims every other lantern. */
export function visibleNodeIds(tree: DocumentTree, view: ViewSpecCode, level: number | undefined): Set<string> {
  return new Set(flattenProjected(projectTree(tree, view, level)).map((item) => item.node.id));
}

/**
 * The ids of the paragraphs the sheet draws right now. Brief mode draws excerpts instead of paragraph rows, so it draws
 * none of them, and a lantern or a Jump control on a paragraph then has to clear the brief first.
 */
export function sheetVisibleIds(
  tree: DocumentTree,
  view: ViewSpecCode,
  level: number | undefined,
  brief: number | undefined,
): Set<string> {
  return brief === undefined ? visibleNodeIds(tree, view, level) : new Set();
}

/**
 * The number of paragraphs that carry at least one CONTRADICTION flag. Core writes the flag on both paragraphs of a
 * conflicting pair, so one pair counts as two paragraphs. The health pill reads this count.
 */
export function conflictParagraphCount(tree: DocumentTree): number {
  return flattenNodes(tree).filter((node) => node.flags.some((flag) => flag.type === "CONTRADICTION")).length;
}
