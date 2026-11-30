// Review comments: a reviewer's note on one § node. Like review marks, comments live outside rawText. Nothing here
// changes the text, and the commands that use these functions never add an undo snapshot.
import type { DocNode, DocumentTree, ReviewComment } from "../types.js";
import { flattenNodes } from "../ast/flatten.js";
import { reviewFingerprint } from "./marks.js";

/** The longest comment text, in characters, after trimming. */
export const COMMENT_MAX_CHARS = 2000;

/** The id form: "c" and a positive integer. */
export const COMMENT_ID_PATTERN = /^c[1-9]\d*$/;

/** The next seq: one more than the largest seq in use, or 1 when there are no comments. Ids are never reused. */
export function nextCommentSeq(comments: readonly ReviewComment[]): number {
  let largest = 0;
  for (const comment of comments) largest = Math.max(largest, comment.seq);
  return largest + 1;
}

/** `current` means the paragraph text has not changed since the comment was added. */
type CommentState = "current" | "stale" | "orphaned";

function nodesByCoordinate(tree: DocumentTree): Map<string, DocNode> {
  const nodes = new Map<string, DocNode>();
  for (const node of flattenNodes(tree)) nodes.set(node.coordinate, node);
  return nodes;
}

/**
 * Classifies each comment against the tree, keyed by id. Orphaned means its § address no longer exists. Stale means
 * the node there has a different fingerprint than the one stored when the comment was added. Otherwise current.
 */
function commentStates(tree: DocumentTree, comments: readonly ReviewComment[]): Map<string, CommentState> {
  const nodes = nodesByCoordinate(tree);
  const states = new Map<string, CommentState>();
  for (const comment of comments) {
    const node = Object.hasOwn(tree.indexByCoord, comment.coordinate) ? nodes.get(comment.coordinate) : undefined;
    if (node === undefined) {
      states.set(comment.id, "orphaned");
    } else {
      states.set(comment.id, reviewFingerprint(node.rawText) === comment.fingerprint ? "current" : "stale");
    }
  }
  return states;
}

/** Open comments first, then resolved, and by seq within each group. Returns a new array. */
function inListOrder(comments: readonly ReviewComment[]): ReviewComment[] {
  return [...comments].sort((a, b) => {
    if (a.status !== b.status) return a.status === "open" ? -1 : 1;
    return a.seq - b.seq;
  });
}

/**
 * The Review.List body. The summary line comes first, then one line per comment in list order. A comment on a
 * changed paragraph is marked "(stale: paragraph changed)", and one whose address is gone is marked "(orphaned)".
 */
export function renderReviewList(tree: DocumentTree, comments: readonly ReviewComment[]): string {
  const open = comments.filter((comment) => comment.status === "open").length;
  const summary = `${open} open, ${comments.length - open} resolved.`;
  if (comments.length === 0) return `${summary}\nNo review comments yet. Select one paragraph and run Review.Comment(text).`;
  const states = commentStates(tree, comments);
  const lines = inListOrder(comments).map((comment) => {
    const state = states.get(comment.id) ?? "orphaned";
    const mark = state === "stale" ? " (stale: paragraph changed)" : state === "orphaned" ? " (orphaned)" : "";
    return `- ${comment.id} ${comment.coordinate} [${comment.status}] ${comment.text}${mark}`;
  });
  return [summary, ...lines].join("\n");
}

/** The first sentence of a node for a quote. A heading's text carries its # marks, so they are removed. */
function quotedSentence(node: DocNode): string {
  return (node.role === "Heading" ? node.firstSentence.replace(/^#+\s*/, "") : node.firstSentence).trim();
}

export interface ReviewExport {
  markdown: string;
  open: number;
  resolved: number;
}

/**
 * The Review.Export document, in Markdown. Open comments come first under "## Open", then resolved comments under
 * "## Resolved". Each comment is one "- § (id): text" line, and a quote line follows it with the first sentence of
 * its paragraph. A comment whose address is gone has no quote line. Pure: it reads the tree and the comments only.
 */
export function buildReviewExport(tree: DocumentTree, comments: readonly ReviewComment[]): ReviewExport {
  const nodes = nodesByCoordinate(tree);
  const ordered = inListOrder(comments);
  const open = ordered.filter((comment) => comment.status === "open");
  const resolved = ordered.filter((comment) => comment.status === "resolved");
  const item = (comment: ReviewComment): string[] => {
    const head = `- ${comment.coordinate} (${comment.id}): ${comment.text}`;
    const node = nodes.get(comment.coordinate);
    const quote = node === undefined ? "" : quotedSentence(node);
    return quote === "" ? [head] : [head, `  > ${quote}`];
  };
  const section = (items: readonly ReviewComment[]): string[] => (items.length === 0 ? ["None."] : items.flatMap(item));
  const lines = [
    "# Review summary",
    "",
    `${open.length} open, ${resolved.length} resolved.`,
    "",
    "## Open",
    "",
    ...section(open),
    "",
    "## Resolved",
    "",
    ...section(resolved),
  ];
  return { markdown: `${lines.join("\n")}\n`, open: open.length, resolved: resolved.length };
}
