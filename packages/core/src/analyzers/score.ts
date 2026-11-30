import type { DocumentScore, DocumentTree, FlagType, NodeFlag, NodeScore } from "../types.js";
import { flattenNodes } from "../ast/flatten.js";

/**
 * Points each flag type takes off a node's score of 100. A node with two flags of one type loses the weight twice.
 * The Record type makes the compiler reject a build when FlagType gains a member that has no weight.
 */
const FLAG_WEIGHTS: Readonly<Record<FlagType, number>> = {
  CONTRADICTION: 40,
  BROKEN_REF: 25,
  REQUIREMENT_SMELL: 15,
  AMBIGUOUS_TERM: 15,
  UNVERIFIED_CLAIM: 10,
};

const PERFECT_SCORE = 100;

/** A node's score: 100 minus the weight of each flag, never below 0. */
function nodeScore(flags: readonly NodeFlag[]): number {
  let cost = 0;
  for (const flag of flags) cost += FLAG_WEIGHTS[flag.type];
  return Math.max(0, PERFECT_SCORE - cost);
}

/** Score ascending, then coordinate. Coordinates are unique within a tree, so no two nodes tie completely. */
function compareNodes(a: NodeScore, b: NodeScore): number {
  if (a.score !== b.score) return a.score - b.score;
  if (a.coordinate < b.coordinate) return -1;
  return a.coordinate > b.coordinate ? 1 : 0;
}

/**
 * Scores the document from the flags that computeAuditFlags returns. A node is scored when it has the
 * Requirement role or at least one flag. Every other node is left out. When `scope` is given, only the nodes
 * whose ids it holds are considered. Pure: the tree and the flags are read, never changed.
 */
export function scoreDocument(
  tree: DocumentTree,
  flags: ReadonlyMap<string, readonly NodeFlag[]>,
  scope: ReadonlySet<string> | null = null,
): DocumentScore {
  const nodes: NodeScore[] = [];
  for (const node of flattenNodes(tree)) {
    if (scope !== null && !scope.has(node.id)) continue;
    const nodeFlags = flags.get(node.id) ?? [];
    if (node.role !== "Requirement" && nodeFlags.length === 0) continue;
    nodes.push({ coordinate: node.coordinate, score: nodeScore(nodeFlags) });
  }
  nodes.sort(compareNodes);
  if (nodes.length === 0) return { score: PERFECT_SCORE, scoredNodes: 0, nodes };
  const total = nodes.reduce((sum, node) => sum + node.score, 0);
  return { score: Math.round(total / nodes.length), scoredNodes: nodes.length, nodes };
}
