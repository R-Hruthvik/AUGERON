import { describe, it, expect } from "vitest";
import {
  applyFlags,
  computeAuditFlags,
  flattenNodes,
  parseDocument,
  type DocNode,
  type FlagType,
} from "../src/index.js";
import { KEP_TEMPLATE } from "./fixtures/kep-template.js";

// Flags that Spec.Audit raises as noise on the KEP template. Both come from visible prose only.
const NOISE_TYPES: readonly FlagType[] = ["AMBIGUOUS_TERM", "UNVERIFIED_CLAIM"];

/** Marks each character of `text` that a whole-document scan puts inside an HTML comment, from "<!--" to "-->". */
function commentMask(text: string): Uint8Array {
  const mask = new Uint8Array(text.length);
  for (const match of text.matchAll(/<!--[\s\S]*?(?:-->|$)/g)) {
    const start = match.index ?? 0;
    mask.fill(1, start, start + match[0].length);
  }
  return mask;
}

/** Node start offsets in `text`. Node text is verbatim and in document order, so each search starts after the last node. */
function offsetsOf(nodes: readonly DocNode[], text: string): Map<string, number> {
  const offsets = new Map<string, number>();
  let cursor = 0;
  for (const node of nodes) {
    const at = text.indexOf(node.rawText, cursor);
    if (at < 0) throw new Error(`node ${node.coordinate} is not verbatim in the template`);
    offsets.set(node.id, at);
    cursor = at + node.rawText.length;
  }
  return offsets;
}

describe("KEP template: Spec.Audit noise from HTML comments", () => {
  const tree = parseDocument(KEP_TEMPLATE);
  const nodes = flattenNodes(applyFlags(tree, computeAuditFlags(tree)));
  const mask = commentMask(KEP_TEMPLATE);
  const offsets = offsetsOf(nodes, KEP_TEMPLATE);

  /** True when every visible character of the node lies inside a comment of the template. */
  const isCommentOnly = (node: DocNode): boolean => {
    const start = offsets.get(node.id) ?? 0;
    for (let i = 0; i < node.rawText.length; i += 1) {
      if (/\s/.test(node.rawText.charAt(i))) continue;
      if (mask[start + i] !== 1) return false;
    }
    return true;
  };

  const noiseOn = (selected: DocNode[]): string[] =>
    selected
      .filter((node) => node.flags.some((flag) => NOISE_TYPES.includes(flag.type)))
      .map((node) => node.coordinate);

  it("puts no AMBIGUOUS_TERM or UNVERIFIED_CLAIM flag on a node whose rawText contains a comment", () => {
    expect(noiseOn(nodes.filter((node) => node.rawText.includes("<!--")))).toEqual([]);
  });

  it("puts no such flag on a node that is only comment text, including continuation paragraphs", () => {
    expect(noiseOn(nodes.filter(isCommentOnly))).toEqual([]);
  });

  it("has the totals the code produces, and no flag on visible text", () => {
    // After the fix: AMBIGUOUS_TERM 0 and UNVERIFIED_CLAIM 0. No flag is left, so no coordinate is listed.
    // Before the fix the same template had 8 AMBIGUOUS_TERM and 5 UNVERIFIED_CLAIM, all on comment text:
    //   AMBIGUOUS_TERM: §0b (1), §0e (3), §0k (2), §1.5.1b (1), §1.6b (1)
    //   UNVERIFIED_CLAIM: §1.6d (1), §1.6.3.3b (3), §1.6.5.7b (1)
    // The parser cut each comment at its blank lines, so the continuation paragraphs lacked "<!--" and looked like prose.
    const countOf = (type: FlagType): number =>
      nodes.reduce((total, node) => total + node.flags.filter((flag) => flag.type === type).length, 0);
    expect({ AMBIGUOUS_TERM: countOf("AMBIGUOUS_TERM"), UNVERIFIED_CLAIM: countOf("UNVERIFIED_CLAIM") }).toEqual({
      AMBIGUOUS_TERM: 0,
      UNVERIFIED_CLAIM: 0,
    });
  });
});
