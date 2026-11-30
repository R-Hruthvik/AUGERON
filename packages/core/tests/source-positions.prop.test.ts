import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { flattenNodes, parseDocument, positionAt } from "../src/index.js";

const RUNS = 600;

const WORD = fc.stringMatching(/^[A-Za-z]{2,8}$/);

const headingArb = fc
  .tuple(fc.integer({ min: 1, max: 4 }), WORD, WORD)
  .map(([level, first, second]) => `${"#".repeat(level)} ${first} ${second}`);

const paragraphArb = fc
  .array(fc.tuple(WORD, WORD, WORD), { minLength: 1, maxLength: 4 })
  .map((sentences) => sentences.map(([a, b, c]) => `${a} ${b} ${c}.`).join(" "));

const blockArb = fc.oneof(headingArb, paragraphArb);

// Blocks joined by one or two newlines, with either LF or CRLF line endings.
const markdownArb = fc
  .tuple(
    fc.array(fc.tuple(blockArb, fc.constantFrom("\n", "\n\n")), { maxLength: 15 }),
    fc.boolean(),
  )
  .map(([pairs, crlf]) => {
    const lf = pairs.map(([block, sep]) => block + sep).join("");
    return crlf ? lf.replace(/\n/g, "\r\n") : lf;
  });

describe("source spans of random heading and paragraph documents", () => {
  it("gives every node a non-empty slice, with offsets strictly increasing in document order", () => {
    fc.assert(
      fc.property(markdownArb, (markdown) => {
        const nodes = flattenNodes(parseDocument(markdown));
        let previousStart = -1;
        let previousEnd = -1;
        for (const node of nodes) {
          const source = node.source;
          expect(source).toBeDefined();
          if (source === undefined) return;

          const slice = markdown.slice(source.startOffset, source.endOffset);
          expect(slice.length).toBeGreaterThan(0);
          expect(slice.replace(/\r\n/g, "\n")).toBe(node.rawText);

          expect(source.startOffset).toBeGreaterThan(previousStart);
          expect(source.endOffset).toBeGreaterThan(previousEnd);
          expect(source.startOffset).toBeGreaterThanOrEqual(previousEnd);

          expect(positionAt(markdown, source.startOffset)).toEqual({
            line: source.startLine,
            column: source.startColumn,
          });
          expect(positionAt(markdown, source.endOffset)).toEqual({
            line: source.endLine,
            column: source.endColumn,
          });

          previousStart = source.startOffset;
          previousEnd = source.endOffset;
        }
      }),
      { numRuns: RUNS },
    );
  });
});
