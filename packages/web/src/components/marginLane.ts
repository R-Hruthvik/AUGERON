/**
 * True when a paragraph has something in its margin lane: a flag callout or an open review comment. A paragraph with
 * neither gives its text the lane as well, so unflagged prose runs across the sheet at full measure.
 */
export function hasMarginCallouts(flagCount: number, openCommentCount: number): boolean {
  return flagCount > 0 || openCommentCount > 0;
}
