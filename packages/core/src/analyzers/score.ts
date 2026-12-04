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
/**
 * The highest document score while any scored node has a CONTRADICTION flag. Without it, padding a conflicting spec
 * with clean requirements would raise the mean past any useful threshold.
 */
export const CONTRADICTION_SCORE_CAP = 75;

/**
 * A node's score: 100 minus the weight of each distinct flag, never below 0. Flags with the same type and message
 * count once, so one finding reported twice costs its weight once.
 */
function nodeScore(flags: readonly NodeFlag[]): number {
  const seen = new Set<string>();
  let cost = 0;
  for (const flag of flags) {
    const key = `${flag.type}\u0000${flag.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    cost += FLAG_WEIGHTS[flag.type];
  }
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
 * whose ids it holds are considered. When any scored node has a CONTRADICTION flag, the document score is at most
 * CONTRADICTION_SCORE_CAP. Node scores are not capped. Pure: the tree and the flags are read, never changed.
 */
export function scoreDocument(
  tree: DocumentTree,
  flags: ReadonlyMap<string, readonly NodeFlag[]>,
  scope: ReadonlySet<string> | null = null,
): DocumentScore {
  const nodes: NodeScore[] = [];
  let contradicted = false;
  for (const node of flattenNodes(tree)) {
    if (scope !== null && !scope.has(node.id)) continue;
    const nodeFlags = flags.get(node.id) ?? [];
    if (node.role !== "Requirement" && nodeFlags.length === 0) continue;
    if (nodeFlags.some((flag) => flag.type === "CONTRADICTION")) contradicted = true;
    nodes.push({ coordinate: node.coordinate, score: nodeScore(nodeFlags) });
  }
  nodes.sort(compareNodes);
  if (nodes.length === 0) return { score: PERFECT_SCORE, scoredNodes: 0, nodes };
  const total = nodes.reduce((sum, node) => sum + node.score, 0);
  const mean = Math.round(total / nodes.length);
  const score = contradicted ? Math.min(mean, CONTRADICTION_SCORE_CAP) : mean;
  return { score, scoredNodes: nodes.length, nodes };
}
