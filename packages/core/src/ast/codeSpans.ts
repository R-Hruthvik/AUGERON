/**
 * Backtick code spans, defined once for the Markdown readers in markdown.ts and the comment scanner in parser.ts.
 *
 * The rule is CommonMark's length rule. A maximal run of N backticks opens a code span, and the span closes at the
 * next maximal run of exactly N backticks on the same line. A run with no closer is literal text, and scanning
 * resumes after the whole run. Backslash escapes are not handled, as before. Everything here is linear in the line
 * length, and it uses no regex quantifiers over backticks.
 */

/** A maximal run of backticks. `closeEnd` is the offset just past the closing run, or -1 when the run has no closer. */
interface BacktickRun {
  start: number;
  length: number;
  closeEnd: number;
}

/** A code span. `start` is the first backtick of the opening run, and `end` is just past the closing run. */
export interface CodeSpan {
  start: number;
  end: number;
}

/** Every maximal backtick run in `line`, in order. One forward pass finds the runs, and one backward pass sets `closeEnd`. */
function backtickRuns(line: string): BacktickRun[] {
  const runs: BacktickRun[] = [];
  let start = line.indexOf("`");
  while (start !== -1) {
    let end = start + 1;
    while (line[end] === "`") end += 1;
    runs.push({ start, length: end - start, closeEnd: -1 });
    start = line.indexOf("`", end);
  }
  // Walking right to left, the map holds the nearest run to the right for each length. That run is the closer.
  const nearestEndByLength = new Map<number, number>();
  for (const run of [...runs].reverse()) {
    run.closeEnd = nearestEndByLength.get(run.length) ?? -1;
    nearestEndByLength.set(run.length, run.start + run.length);
  }
  return runs;
}

/**
 * A left-to-right reader of the code spans in one line. `next(from)` returns the first span whose opening run starts
 * at or after `from`, or null. Each run is passed once, so a line costs linear time in total. `from` must not decrease
 * between calls. A caller that skips text, such as an HTML comment, moves `from` past the skipped text, so a span that
 * opens inside it is never returned.
 */
export interface CodeSpanScanner {
  next(from: number): CodeSpan | null;
}

/** A scanner over `line`. Runs are read from the whole line, which is correct because a closer always follows its opener. */
export function codeSpanScanner(line: string): CodeSpanScanner {
  const runs = backtickRuns(line);
  let at = 0;
  return {
    next(from: number): CodeSpan | null {
      let run = runs[at];
      // Runs before `from` and runs with no closer are never spans for any later `from`, so the index moves past them.
      while (run !== undefined && (run.start < from || run.closeEnd === -1)) {
        at += 1;
        run = runs[at];
      }
      return run === undefined ? null : { start: run.start, end: run.closeEnd };
    },
  };
}

/** Every code span in `line`, left to right, with no overlap. */
export function codeSpans(line: string): CodeSpan[] {
  const scanner = codeSpanScanner(line);
  const spans: CodeSpan[] = [];
  for (let span = scanner.next(0); span !== null; span = scanner.next(span.end)) {
    spans.push(span);
  }
  return spans;
}
