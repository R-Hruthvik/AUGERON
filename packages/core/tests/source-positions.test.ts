import { describe, it, expect } from "vitest";
import {
  flattenNodes,
  parseDocument,
  positionAt,
  rebuildDocument,
  type DocNode,
} from "../src/index.js";

// Line numbers below are 1-based and count the blank lines, as an editor does.
const DOC_LINES = [
  "Preamble line one.", // 1
  "Preamble line two.", // 2
  "", // 3
  "# Alpha", // 4
  "", // 5
  "Intro paragraph here.", // 6
  "", // 7
  "## Beta", // 8
  "", // 9
  "- item one", // 10
  "- item two", // 11
  "", // 12
  "```ts", // 13
  "const x = 1;", // 14
  "", // 15
  "const y = 2;", // 16
  "```", // 17
  "", // 18
  "<!--", // 19
  "Hidden note.", // 20
  "", // 21
  "Second note.", // 22
  "-->", // 23
  "", // 24
  "## Gamma", // 25
  "", // 26
  "Last words.", // 27
];

interface ExpectedNode {
  coordinate: string;
  lines: string[];
  startLine: number;
  endLine: number;
}

// Each body node spans its block from the first line to the last line, and leaves out the blank lines around it.
const EXPECTED: ExpectedNode[] = [
  { coordinate: "§0a", lines: ["Preamble line one.", "Preamble line two."], startLine: 1, endLine: 2 },
  { coordinate: "§1", lines: ["# Alpha"], startLine: 4, endLine: 4 },
  { coordinate: "§1a", lines: ["Intro paragraph here."], startLine: 6, endLine: 6 },
  { coordinate: "§1.1", lines: ["## Beta"], startLine: 8, endLine: 8 },
  { coordinate: "§1.1a", lines: ["- item one", "- item two"], startLine: 10, endLine: 11 },
  {
    coordinate: "§1.1b",
    lines: ["```ts", "const x = 1;", "", "const y = 2;", "```"],
    startLine: 13,
    endLine: 17,
  },
  {
    coordinate: "§1.1c",
    lines: ["<!--", "Hidden note.", "", "Second note.", "-->"],
    startLine: 19,
    endLine: 23,
  },
  { coordinate: "§1.2", lines: ["## Gamma"], startLine: 25, endLine: 25 },
  { coordinate: "§1.2a", lines: ["Last words."], startLine: 27, endLine: 27 },
];

function checkNodes(markdown: string, eol: string): DocNode[] {
  const nodes = flattenNodes(parseDocument(markdown));
  expect(nodes.map((node) => node.coordinate)).toEqual(EXPECTED.map((expected) => expected.coordinate));

  nodes.forEach((node, index) => {
    const expected = EXPECTED[index];
    if (expected === undefined) throw new Error("expected list is shorter than the node list");
    const source = node.source;
    if (source === undefined) throw new Error(`${node.coordinate} has no source`);

    // The slice keeps the file's own line endings. rawText always uses "\n".
    expect(markdown.slice(source.startOffset, source.endOffset)).toBe(expected.lines.join(eol));
    expect(node.rawText).toBe(expected.lines.join("\n"));

    expect(source.startLine).toBe(expected.startLine);
    expect(source.endLine).toBe(expected.endLine);
    expect(source.startColumn).toBe(1);
    expect(source.endColumn).toBe((expected.lines.at(-1)?.length ?? 0) + 1);

    expect(positionAt(markdown, source.startOffset)).toEqual({ line: source.startLine, column: source.startColumn });
    expect(positionAt(markdown, source.endOffset)).toEqual({ line: source.endLine, column: source.endColumn });
  });
  return nodes;
}

describe("source positions on parsed nodes", () => {
  it("records offsets, lines and columns for every node of a mixed LF document", () => {
    const markdown = `${DOC_LINES.join("\n")}\n`;
    checkNodes(markdown, "\n");
  });

  it("gives the same nodes for CRLF input, with offsets into the CRLF text", () => {
    const markdown = `${DOC_LINES.join("\r\n")}\r\n`;
    const lf = flattenNodes(parseDocument(`${DOC_LINES.join("\n")}\n`));
    const crlf = checkNodes(markdown, "\r\n");
    expect(crlf.map((node) => node.rawText)).toEqual(lf.map((node) => node.rawText));
    expect(crlf.map((node) => node.coordinate)).toEqual(lf.map((node) => node.coordinate));
  });

  it("counts columns in UTF-16 code units", () => {
    // "😀" takes two code units, so the heading ends at column 11 and the paragraph at column 9.
    const markdown = "# 😀 Title\n\né😀 end.";
    const nodes = flattenNodes(parseDocument(markdown));
    expect(nodes.map((node) => node.source)).toEqual([
      { startLine: 1, startColumn: 1, endLine: 1, endColumn: 11, startOffset: 0, endOffset: 10 },
      { startLine: 3, startColumn: 1, endLine: 3, endColumn: 9, startOffset: 12, endOffset: 20 },
    ]);
    expect(markdown.slice(12, 20)).toBe("é😀 end.");
  });

  it("gives rebuilt trees positions in the markdown that was re-parsed", () => {
    const tree = parseDocument("# A\n\nOld text.");
    const next = "# A\n\nNew text is longer.\n\nMore.";
    const rebuilt = rebuildDocument(tree, next);
    for (const node of flattenNodes(rebuilt)) {
      const source = node.source;
      if (source === undefined) throw new Error(`${node.coordinate} has no source`);
      expect(next.slice(source.startOffset, source.endOffset)).toBe(node.rawText);
    }
  });
});

describe("positionAt", () => {
  it("returns 1-based line and column, with a newline sitting on the line it ends", () => {
    expect(positionAt("ab\ncd", 0)).toEqual({ line: 1, column: 1 });
    expect(positionAt("ab\ncd", 2)).toEqual({ line: 1, column: 3 });
    expect(positionAt("ab\ncd", 3)).toEqual({ line: 2, column: 1 });
    expect(positionAt("ab\ncd", 5)).toEqual({ line: 2, column: 3 });
  });

  it("treats a CRLF break as one line break, and keeps the carriage return on its line", () => {
    expect(positionAt("a\r\nb", 2)).toEqual({ line: 1, column: 3 });
    expect(positionAt("a\r\nb", 3)).toEqual({ line: 2, column: 1 });
  });

  it("counts UTF-16 code units", () => {
    expect(positionAt("é😀x", 3)).toEqual({ line: 1, column: 4 });
  });

  it("rejects offsets outside the string", () => {
    expect(() => positionAt("ab", -1)).toThrow(RangeError);
    expect(() => positionAt("ab", 3)).toThrow(RangeError);
    expect(() => positionAt("ab", 1.5)).toThrow(RangeError);
  });
});
