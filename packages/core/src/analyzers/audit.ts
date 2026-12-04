import type { AuditConfig, DocNode, DocumentTree, NodeFlag } from "../types.js";
import { brokenRefFlags, isCodeFence, unverifiedClaimFlags } from "../ast/classifier.js";
import { citationKeyFlags, collectReferenceKeys } from "../ast/citations.js";
import { splitSentences } from "../ast/classifier.js";
import { flattenNodes } from "../ast/flatten.js";
import { proseForAudit, withoutTableRows } from "../ast/markdown.js";
import { applyAuditConfig, glossaryTerms } from "./auditConfig.js";
import { detectContradictions } from "./contradiction.js";
import {
  bcp14CaseFlags,
  duplicateRequirementFlags,
  isRequirementSentence,
  smellFlags,
  undefinedAcronymFlags,
} from "./smells.js";
import { suppressFlags } from "./suppress.js";
import { vagueTermsIn } from "./vague.js";

/** Terms a glossary defines. Used when no glossary is given. */
const NO_TERMS: ReadonlySet<string> = new Set<string>();

/**
 * AMBIGUOUS_TERM flags for the vague terms in the requirement sentences of the text. A sentence counts only when it
 * has a modal keyword, the same gate as REQUIREMENT_SMELL. A term in `glossary` (normalized) is treated as defined.
 */
export function vagueTermFlags(text: string, glossary: ReadonlySet<string> = NO_TERMS): NodeFlag[] {
  const terms = new Set<string>();
  // Table rows are cells, not sentences, so they are dropped as smellFlags drops them.
  for (const sentence of splitSentences(withoutTableRows(proseForAudit(text)))) {
    if (!isRequirementSentence(sentence)) continue;
    for (const term of vagueTermsIn(sentence)) terms.add(term);
  }
  return [...terms]
    .filter((term) => !glossary.has(term))
    .map((term) => ({
      type: "AMBIGUOUS_TERM",
      message: `Vague term "${term}" needs a measurable target.`,
    }));
}

/**
 * Every flag type from the text, before augeron-disable comments apply. `config.glossary` is applied here, so a glossary
 * term never gets a flag. The other config fields are not applied here. Does not mutate the tree.
 */
export function rawAuditFlags(tree: DocumentTree, config?: AuditConfig): Map<string, NodeFlag[]> {
  const nodes = flattenNodes(tree);
  const glossary = glossaryTerms(config);
  const contradictions = detectContradictions(nodes);
  const referenceKeys = collectReferenceKeys(nodes);
  const duplicates = duplicateRequirementFlags(nodes);
  const keywordCase = bcp14CaseFlags(nodes);
  const acronyms = undefinedAcronymFlags(nodes, glossary);
  const flagsById = new Map<string, NodeFlag[]>();
  for (const node of nodes) {
    flagsById.set(node.id, [
      ...(isCodeFence(node.rawText) ? [] : brokenRefFlags(node.rawText, tree.indexByCoord)),
      ...citationFlagsFor(node, referenceKeys),
      ...unverifiedClaimFlags(node, referenceKeys),
      ...vagueTermFlags(node.rawText, glossary),
      ...smellFlags(node.rawText),
      ...(duplicates.get(node.id) ?? []),
      ...(keywordCase.get(node.id) ?? []),
      ...(acronyms.get(node.id) ?? []),
      ...(contradictions.get(node.id) ?? []),
    ]);
  }
  return flagsById;
}

/**
 * Full recomputation of every flag type from the text, with augeron-disable comments applied. With a config, the
 * `disable` types and `disableRules` prefixes are dropped after suppression. Without one, the result is the same as before
 * configs existed. Does not mutate the tree.
 */
export function computeAuditFlags(tree: DocumentTree, config?: AuditConfig): Map<string, NodeFlag[]> {
  const suppressed = suppressFlags(flattenNodes(tree), rawAuditFlags(tree, config));
  return config === undefined ? suppressed : applyAuditConfig(suppressed, config);
}

function citationFlagsFor(node: DocNode, keys: ReadonlySet<string>): NodeFlag[] {
  return isCodeFence(node.rawText) ? [] : citationKeyFlags(node.rawText, keys);
}

/**
 * Recomputes the reference and unverified-claim flags, including orphan citations. Keeps the
 * other flags as they are. augeron-disable comments apply to the result.
 */
export function citeVerifyFlags(tree: DocumentTree): Map<string, NodeFlag[]> {
  const nodes = flattenNodes(tree);
  const referenceKeys = collectReferenceKeys(nodes);
  const flagsById = new Map<string, NodeFlag[]>();
  for (const node of nodes) {
    const kept = node.flags.filter(
      (flag) => flag.type !== "BROKEN_REF" && flag.type !== "UNVERIFIED_CLAIM",
    );
    flagsById.set(node.id, [
      ...(isCodeFence(node.rawText) ? [] : brokenRefFlags(node.rawText, tree.indexByCoord)),
      ...citationFlagsFor(node, referenceKeys),
      ...unverifiedClaimFlags(node, referenceKeys),
      ...kept,
    ]);
  }
  return suppressFlags(nodes, flagsById);
}

/** Returns a new tree with the given flags. Text, coordinates, and ids stay the same. */
export function applyFlags(tree: DocumentTree, flagsById: ReadonlyMap<string, NodeFlag[]>): DocumentTree {
  const withFlags = (nodes: readonly DocNode[]): DocNode[] =>
    nodes.map((node) => ({
      ...node,
      flags: flagsById.get(node.id) ?? [],
      children: withFlags(node.children),
    }));
  return { ...tree, rootNodes: withFlags(tree.rootNodes) };
}

export function flagCount(tree: DocumentTree): number {
  return flattenNodes(tree).reduce((total, node) => total + node.flags.length, 0);
}
