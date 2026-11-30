/**
 * The 1-based line and column of a UTF-16 offset in `markdown`. Lines end at "\n", so a "\r" before it stays on
 * its line, which matches how parseDocument splits lines. Columns count UTF-16 code units from the start of the
 * line. Valid offsets run from 0 to markdown.length, and the last one is the position just past the final character.
 */
export function positionAt(markdown: string, offset: number): { line: number; column: number } {
  if (!Number.isInteger(offset) || offset < 0 || offset > markdown.length) {
    throw new RangeError(`positionAt expects an offset from 0 to ${markdown.length}, got ${offset}`);
  }
  let line = 1;
  let lineStart = 0;
  for (let newline = markdown.indexOf("\n"); newline !== -1 && newline < offset; newline = markdown.indexOf("\n", newline + 1)) {
    line += 1;
    lineStart = newline + 1;
  }
  return { line, column: offset - lineStart + 1 };
}
