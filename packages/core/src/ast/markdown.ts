import { codeSpans, linesSpanScanner } from "./codeSpans.js";

/**
 * Text that a reference check should read. Inline code spans are removed, because they show syntax
 * examples such as `§2`. Markdown link text is removed, so "[Story 1](#story-1)" leaves only its target.
 * Lengths and positions do not matter to callers, so spans are replaced by a space.
 * Code spans follow the CommonMark rule in codeSpans.ts. Each line is read alone, as the regex was.
 */
export function withoutCodeAndLinkText(text: string): string {
  return text
    .split("\n")
    .map((line) => linkTargets(blankCodeSpans(line)))
    .join("\n");
}

/** One line with each code span replaced by a space. */
function blankCodeSpans(line: string): string {
  let out = "";
  let pos = 0;
  for (const span of codeSpans(line)) {
    out += `${line.slice(pos, span.start)} `;
    pos = span.end;
  }
  return out + line.slice(pos);
}

/**
 * One line with each link "[text](target)" replaced by " target ". A link is "[", then text with no "]", then "](",
 * then a target with no ")", then ")". The leftmost link wins, and a "[" that does not complete a link is skipped.
 * A link cannot cross a newline, so each line is read alone. The text ends at the first "]" after the "[", and the
 * target ends at the first ")" after "](", so each search is a forward scan. Searches are cached, so the scan is linear.
 */
function linkTargets(line: string): string {
  const findBracket = nextIndexOf(line, "]");
  const findParen = nextIndexOf(line, ")");
  let out = "";
  let copied = 0;
  let open = line.indexOf("[");
  while (open !== -1) {
    const close = findBracket(open + 1);
    // No "]" after this "[", so no later "[" can complete a link either.
    if (close === -1) break;
    if (line[close + 1] === "(") {
      const end = findParen(close + 2);
      if (end !== -1) {
        out += `${line.slice(copied, open)} ${line.slice(close + 2, end)} `;
        copied = end + 1;
        open = line.indexOf("[", copied);
        continue;
      }
    }
    open = line.indexOf("[", open + 1);
  }
  return out + line.slice(copied);
}

/**
 * Returns `indexOf(ch, from)` for a fixed line. The last result is kept. A later query with `from` at or after the
 * last search start, and at or before the last result, reuses that result, because no `ch` lies between them. So a
 * run of queries with rising `from` scans each character once.
 */
function nextIndexOf(line: string, ch: string): (from: number) => number {
  let searchedFrom = -1;
  let found = -2;
  return (from: number): number => {
    const reusable = found === -1 ? from >= searchedFrom : from >= searchedFrom && from <= found;
    if (!reusable) {
      searchedFrom = from;
      found = line.indexOf(ch, from);
    }
    return found;
  };
}

// Fence rules match the parser: up to 3 indent characters, then a run of 3 or more ` or ~.
const FENCE_OPEN = /^[ \t]{0,3}(`{3,}|~{3,})/;

/**
 * Table lines: a row that starts with "|", and a delimiter row such as "| --- | :---: |" or "---|---". Each pattern
 * has one way to match, so the scan is linear.
 */
const LEADING_PIPE_ROW = /^[ \t]*\|/;
const DELIMITER_ROW = /^[ \t]*(?:\|[ \t]*)?:?-+:?(?:[ \t]*\|[ \t]*:?-+:?)+[ \t]*(?:\|[ \t]*)?$/;

/**
 * The text with each Markdown table row replaced by one space. Cells are not sentences, so a whole table read as prose
 * would merge every row into one sentence. Smell, vague-term, claim, and contradiction checks read the text after this.
 * A row is a line that starts with "|", or, in a table written without outer pipes, the header line above a
 * delimiter row and each line with a "|" below it.
 */
export function withoutTableRows(text: string): string {
  const lines = text.split("\n");
  const drop = lines.map((line) => LEADING_PIPE_ROW.test(line));
  for (let i = 0; i < lines.length; i += 1) {
    if (!DELIMITER_ROW.test(lines[i] ?? "")) continue;
    drop[i] = true;
    if (i > 0 && (lines[i - 1] ?? "").includes("|")) drop[i - 1] = true;
    let j = i + 1;
    while (j < lines.length && (lines[j] ?? "").includes("|")) {
      drop[j] = true;
      j += 1;
    }
    i = j - 1;
  }
  return lines.map((line, i) => (drop[i] ? " " : line)).join("\n");
}
const FENCE_CLOSE = /^[ \t]{0,3}(`{3,}|~{3,})[ \t\r]*$/;
const HEADING_LINE = /^ {0,3}#{1,6}[ \t]/;

/**
 * The text that Spec.Audit reads as prose. Each removed span becomes one space, and newlines around
 * it stay. Removed spans are HTML comments (from `<!--` to the next `-->`, or to the end when
 * unterminated), fenced code blocks (an unclosed fence runs to the end), heading lines, inline code
 * spans, and URLs.
 *
 * Block rules apply at the start of a line outside a comment. Inline spans are matched left to
 * right, so a comment that opens inside a code span is code, and a code span inside a comment is
 * comment text. Lines are split on "\n" only, so a trailing "\r" is kept as it was.
 */
export function proseForAudit(text: string): string {
  const out: string[] = [];
  let fence: string | null = null;
  let inComment = false;
  const lines = text.split("\n");
  const spans = linesSpanScanner(lines);
  // The absolute end of a code span that an earlier line opened, or -1.
  let codeUntil = -1;
  for (const [index, line] of lines.entries()) {
    const lineStart = spans.lineStarts[index] ?? 0;
    if (fence !== null) {
      const close = FENCE_CLOSE.exec(line);
      const run = close?.[1] ?? "";
      if (run.charAt(0) === fence.charAt(0) && run.length >= fence.length) fence = null;
      continue;
    }
    if (codeUntil > lineStart + line.length) {
      out.push(" ");
      continue;
    }
    let pos = 0;
    let kept = "";
    if (codeUntil !== -1) {
      pos = codeUntil - lineStart;
      kept = " ";
      codeUntil = -1;
    } else if (!inComment) {
      const open = FENCE_OPEN.exec(line);
      if (open) {
        fence = open[1] ?? "";
        out.push(" ");
        continue;
      }
      if (HEADING_LINE.test(line)) {
        out.push(" ");
        continue;
      }
    }
    if (inComment) {
      const close = line.indexOf("-->");
      if (close === -1) continue;
      inComment = false;
      pos = close + 3;
    }
    // Each backtick is a candidate. The code span scanner accepts it only when a CommonMark span opens there.
    // A span may run onto later lines of the paragraph, so a "<!--" inside it never opens a comment.
    const markup = /<!--|`|https?:\/\/\S+/g;
    let consumed = pos;
    markup.lastIndex = pos;
    for (let match = markup.exec(line); match !== null; match = markup.exec(line)) {
      let end: number;
      if (match[0] === "`") {
        const span = spans.next(lineStart + consumed);
        if (span === null || span.start !== lineStart + match.index) continue;
        if (span.end > lineStart + line.length) {
          kept += `${line.slice(pos, match.index)} `;
          codeUntil = span.end;
          pos = line.length;
          break;
        }
        end = span.end - lineStart;
      } else {
        end = match.index + match[0].length;
      }
      kept += `${line.slice(pos, match.index)} `;
      if (match[0] === "<!--") {
        const close = line.indexOf("-->", end);
        if (close === -1) {
          inComment = true;
          pos = line.length;
          break;
        }
        pos = close + 3;
      } else {
        pos = end;
      }
      consumed = pos;
      markup.lastIndex = pos;
    }
    out.push(kept + line.slice(pos));
  }
  return out.join("\n");
}

/**
 * Removes HTML comments, fenced code blocks, and inline code spans. Headings and URLs stay. Each removed span
 * becomes one space, and each source line stays one output line. The fence and comment rules match
 * proseForAudit, which also removes headings and URLs. Inline code and "<!--" inside it are examples, not markup.
 */
function withoutCommentsAndCode(text: string): string {
  const out: string[] = [];
  let fence: string | null = null;
  let inComment = false;
  const lines = text.split("\n");
  const spans = linesSpanScanner(lines);
  // The absolute end of a code span that an earlier line opened, or -1.
  let codeUntil = -1;
  for (const [index, line] of lines.entries()) {
    const lineStart = spans.lineStarts[index] ?? 0;
    if (fence !== null) {
      const close = FENCE_CLOSE.exec(line);
      const run = close?.[1] ?? "";
      if (run.charAt(0) === fence.charAt(0) && run.length >= fence.length) fence = null;
      out.push(" ");
      continue;
    }
    if (codeUntil > lineStart + line.length) {
      out.push(" ");
      continue;
    }
    let pos = 0;
    let kept = "";
    if (codeUntil !== -1) {
      pos = codeUntil - lineStart;
      kept = " ";
      codeUntil = -1;
    } else if (!inComment) {
      const open = FENCE_OPEN.exec(line);
      if (open) {
        fence = open[1] ?? "";
        out.push(" ");
        continue;
      }
    }
    if (inComment) {
      const close = line.indexOf("-->");
      if (close === -1) {
        out.push(" ");
        continue;
      }
      inComment = false;
      pos = close + 3;
      kept = " ";
    }
    // A backtick is a candidate at every position. The code span scanner decides whether it opens a span, so a
    // span that opens before a "<!--" or a URL wins, as it did under the regex's left-to-right match.
    const markup = /<!--|`|https?:\/\/\S+/g;
    // Every token before `consumed` is used up, so a backtick inside a URL is not a span opener.
    let consumed = pos;
    markup.lastIndex = pos;
    for (let match = markup.exec(line); match !== null; match = markup.exec(line)) {
      // A URL is kept in place. Its text is copied with the next removed span or with the line tail.
      if (match[0].startsWith("http")) {
        consumed = match.index + match[0].length;
        continue;
      }
      if (match[0] === "`") {
        const span = spans.next(lineStart + consumed);
        if (span === null || span.start !== lineStart + match.index) continue;
        kept += `${line.slice(pos, match.index)} `;
        if (span.end > lineStart + line.length) {
          // The span runs onto a later line of the paragraph.
          codeUntil = span.end;
          pos = line.length;
          break;
        }
        pos = span.end - lineStart;
      } else {
        kept += `${line.slice(pos, match.index)} `;
        const close = line.indexOf("-->", match.index + match[0].length);
        if (close === -1) {
          inComment = true;
          pos = line.length;
          break;
        }
        pos = close + 3;
      }
      consumed = pos;
      markup.lastIndex = pos;
    }
    out.push(kept + line.slice(pos));
  }
  return out.join("\n");
}

/**
 * The text a reader sees as prose. Role classification reads this text, so a comment that says MUST, or a
 * code span that shows a keyword or a number, does not make a paragraph a requirement or a claim.
 */
export function visibleText(text: string): string {
  return withoutCommentsAndCode(text);
}

/**
 * The text that citation extraction reads. It has the same removals as visibleText, so a `§1` in a code span,
 * or a [1] or URL inside a comment, is not a citation. § references and URLs in prose stay.
 */
export function citableText(text: string): string {
  return withoutCommentsAndCode(text);
}
