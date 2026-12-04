import type { AuditConfig, DocNode, DocumentTree, NodeFlag, PatchResult } from "../types.js";
import { applyFlags, computeAuditFlags } from "../analyzers/audit.js";
import { flattenNodeList, flattenNodes } from "./flatten.js";
import { parseDocument, rebuildDocument } from "./parser.js";

// Pure helpers for the outline commands (Outline.Promote, Outline.Demote, Outline.Move) and patchNode.
// Nothing here touches a DocumentTree in place. Each helper returns new text or a new tree.

/** Markdown heading level: the number of leading # characters in the text. */
export function headingLevel(rawText: string): number {
  let level = 0;
  while (rawText[level] === "#") level += 1;
  return level;
}

/** An inclusive range of indexes into the document-order list. */
export interface BranchRange {
  start: number;
  end: number;
}

/** A node plus all its descendants. Pre-order makes a branch one contiguous run of the document-order list. */
function branchSize(node: DocNode): number {
  return flattenNodeList([node]).length;
}

/** The branch of the node with this id, or undefined when no node has it. */
export function branchRange(flat: readonly DocNode[], id: string): BranchRange | undefined {
  const start = flat.findIndex((node) => node.id === id);
  const node = flat[start];
  if (node === undefined) return undefined;
  return { start, end: start + branchSize(node) - 1 };
}

/**
 * A planned outline edit. `texts` is the new rawText of every node in document order, which is what the
 * rebuilt markdown is joined from. `affected` holds the new document-order indexes of the nodes to report.
 * An unchanged plan means the document already has this order, so nothing needs to change.
 */
export type OutlinePlan =
  | { ok: true; changed: true; texts: string[]; affected: number[] }
  | { ok: true; changed: false; message: string }
  | { ok: false; error: string };

/** Adds one # (step 1) or removes one # (step -1) from every heading in the branch. Other text is kept. */
function shiftHeadings(flat: readonly DocNode[], branch: BranchRange, step: 1 | -1): { texts: string[]; affected: number[] } {
  const texts = flat.map((node) => node.rawText);
  const affected: number[] = [];
  for (let index = branch.start; index <= branch.end; index += 1) {
    const node = flat[index];
    if (node === undefined || node.role !== "Heading") continue;
    texts[index] = step > 0 ? `#${node.rawText}` : node.rawText.slice(1);
    affected.push(index);
  }
  return { texts, affected };
}

/** Outline.Promote: every heading in the branch loses one #. The selected heading must be H2 or deeper. */
export function planPromote(flat: readonly DocNode[], branch: BranchRange | undefined): OutlinePlan {
  const selected = branch === undefined ? undefined : flat[branch.start];
  if (branch === undefined || selected === undefined || selected.role !== "Heading") {
    return { ok: false, error: "Outline.Promote needs one selected heading. Select a heading first." };
  }
  if (headingLevel(selected.rawText) < 2) {
    return { ok: false, error: `Outline.Promote: ${selected.coordinate} is already H1, cannot promote.` };
  }
  return { ok: true, changed: true, ...shiftHeadings(flat, branch, -1) };
}

/** Outline.Demote: every heading in the branch gains one #. No heading in the branch may already be H6. */
export function planDemote(flat: readonly DocNode[], branch: BranchRange | undefined): OutlinePlan {
  const selected = branch === undefined ? undefined : flat[branch.start];
  if (branch === undefined || selected === undefined || selected.role !== "Heading") {
    return { ok: false, error: "Outline.Demote needs one selected heading. Select a heading first." };
  }
  for (let index = branch.start; index <= branch.end; index += 1) {
    const node = flat[index];
    if (node !== undefined && node.role === "Heading" && headingLevel(node.rawText) >= 6) {
      return { ok: false, error: `Outline.Demote would go past H6. ${node.coordinate} is already H6.` };
    }
  }
  return { ok: true, changed: true, ...shiftHeadings(flat, branch, 1) };
}

/**
 * Outline.Move: the branch goes directly after the target's last line in document order. For a heading target,
 * that is after its whole subtree. For a paragraph target, it is after the paragraph. Heading levels do not
 * change, so the tree position follows from them. Works on the flat list: remove the branch, then insert it.
 */
export function planMove(
  flat: readonly DocNode[],
  branch: BranchRange | undefined,
  targetCoordinate: string,
): OutlinePlan {
  const moved = branch === undefined ? undefined : flat[branch.start];
  if (branch === undefined || moved === undefined) {
    return { ok: false, error: "Outline.Move needs one selected node. Select a heading or paragraph first." };
  }
  const targetIndex = flat.findIndex((node) => node.coordinate === targetCoordinate);
  const target = flat[targetIndex];
  if (target === undefined) return { ok: false, error: `No paragraph or heading at ${targetCoordinate}.` };
  if (targetIndex >= branch.start && targetIndex <= branch.end) {
    return {
      ok: false,
      error: `Outline.Move cannot move a branch into itself. ${targetCoordinate} is inside the branch of ${moved.coordinate}.`,
    };
  }

  const length = branch.end - branch.start + 1;
  const targetEnd = targetIndex + branchSize(target) - 1;
  // Removing the branch moves every index after it down by `length`. A target that ends before the branch keeps its index.
  const targetEndAfterRemoval = targetEnd < branch.start ? targetEnd : targetEnd - length;
  const insertAt = targetEndAfterRemoval + 1;
  if (insertAt === branch.start) {
    return { ok: true, changed: false, message: `${moved.coordinate} is already there. Nothing moved.` };
  }

  const rest = [...flat.slice(0, branch.start), ...flat.slice(branch.end + 1)];
  const unit = flat.slice(branch.start, branch.end + 1);
  const texts = [...rest.slice(0, insertAt), ...unit, ...rest.slice(insertAt)].map((node) => node.rawText);
  const affected = Array.from({ length }, (_, offset) => insertAt + offset);
  return { ok: true, changed: true, texts, affected };
}

/** A stable fingerprint of a flag set: the sorted type and message pairs. Used to detect changed flags. */
function flagSignature(flags: readonly NodeFlag[]): string {
  return flags.map((flag) => JSON.stringify([flag.type, flag.message])).sort().join("\n");
}

/**
 * Replaces the text of the one paragraph or heading at `coord`. The replacement must parse to exactly one block,
 * of the same kind as the node it replaces. The tree is rebuilt from the flat text list with the same id, and the
 * result is always re-audited with the same rule config as computeAuditFlags. This is a pure function, so it does
 * not follow the carry-forward rule.
 */
export function patchNode(tree: DocumentTree, coord: string, replacement: string, config?: AuditConfig): PatchResult {
  const flat = flattenNodes(tree);
  const index = flat.findIndex((node) => node.coordinate === coord);
  const target = flat[index];
  if (target === undefined) return { ok: false, error: `No paragraph or heading at ${coord}.` };

  const text = replacement.trim();
  if (text === "") {
    return { ok: false, error: `The replacement for ${coord} is empty. Give one paragraph or one heading.` };
  }
  const blocks = flattenNodes(parseDocument(text));
  const block = blocks[0];
  if (blocks.length !== 1 || block === undefined) {
    return { ok: false, error: `Replacement must be one paragraph or one heading. It has ${blocks.length} blocks.` };
  }

  const targetIsHeading = target.role === "Heading";
  if (targetIsHeading !== (block.role === "Heading")) {
    return {
      ok: false,
      error: targetIsHeading
        ? `${coord} is a heading. Replace it with a heading, not a paragraph.`
        : `${coord} is a paragraph. Replace it with a paragraph, not a heading.`,
    };
  }

  const texts = flat.map((node, position) => (position === index ? text : node.rawText));
  const rebuilt = rebuildDocument(tree, texts.join("\n\n"));
  const reparsed = flattenNodes(rebuilt).map((node) => node.rawText);
  // The new node index must line up with the new tree. A replacement that opens a code fence breaks that, so refuse it.
  if (reparsed.length !== texts.length || reparsed.some((rawText, position) => rawText !== texts[position])) {
    return {
      ok: false,
      error: `The replacement for ${coord} would change how the rest of the document splits into blocks, for example by opening a code fence that is never closed.`,
    };
  }

  const next = applyFlags(rebuilt, computeAuditFlags(rebuilt, config));
  // The reparse check above keeps node count and document order, so nodes line up by position. Comparing by
  // coordinate would miss a paragraph whose coordinate shifts when a heading changes level.
  const baseline = flattenNodes(applyFlags(tree, computeAuditFlags(tree, config)));
  const affectedCoordinates = flattenNodes(next)
    .filter((node, position) => {
      const before = baseline[position];
      return position === index || flagSignature(node.flags) !== flagSignature(before?.flags ?? []);
    })
    .map((node) => node.coordinate);
  return { ok: true, tree: next, affectedCoordinates };
}
