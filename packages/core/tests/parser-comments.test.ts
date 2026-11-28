import { describe, it, expect } from "vitest";
import { flattenNodes, parseDocument, type DocNode } from "../src/index.js";

function coordinates(nodes: readonly DocNode[]): string[] {
  return nodes.map((node) => node.coordinate);
}

describe("HTML comments are one body block", () => {
  it("keeps a comment with a blank line inside it in one body node", () => {
    const tree = parseDocument("# A\n\n<!--\nFirst part of the note.\n\nSecond part of the note.\n-->\n\nVisible paragraph.\n");
    const nodes = flattenNodes(tree);
    expect(coordinates(nodes)).toEqual(["§1", "§1a", "§1b"]);
    const comment = nodes[1];
    expect(comment?.rawText.startsWith("<!--")).toBe(true);
    expect(comment?.rawText.endsWith("-->")).toBe(true);
    expect(comment?.rawText).toBe("<!--\nFirst part of the note.\n\nSecond part of the note.\n-->");
    expect(nodes[2]?.rawText).toBe("Visible paragraph.");
  });

  it("does not treat a heading-looking line inside a comment as a heading", () => {
    const tree = parseDocument("# A\n\n<!--\n# Not a heading\n\nText inside.\n-->\n\nAfter.\n");
    const nodes = flattenNodes(tree);
    expect(nodes.filter((node) => node.role === "Heading").map((node) => node.rawText)).toEqual(["# A"]);
    expect(coordinates(nodes)).toEqual(["§1", "§1a", "§1b"]);
  });

  it("runs an unterminated comment to the end of the document as one node", () => {
    const tree = parseDocument("# A\n\n<!--\nOpen comment.\n\n# Still inside\n\nMore text.");
    const nodes = flattenNodes(tree);
    expect(coordinates(nodes)).toEqual(["§1", "§1a"]);
    expect(nodes[1]?.rawText).toBe("<!--\nOpen comment.\n\n# Still inside\n\nMore text.");
  });

  it("leaves the paragraphs around a one-line comment unchanged", () => {
    const withComment = parseDocument("# A\n\nFirst paragraph.\n<!-- one-line note -->\nSecond line of it.\n\nNext paragraph.\n");
    const withoutComment = parseDocument("# A\n\nFirst paragraph.\nSecond line of it.\n\nNext paragraph.\n");
    const shown = flattenNodes(withComment);
    const plain = flattenNodes(withoutComment);
    expect(coordinates(shown)).toEqual(coordinates(plain));
    expect(shown[1]?.rawText.replace("<!-- one-line note -->\n", "")).toBe(plain[1]?.rawText);
    expect(shown[2]?.rawText).toBe(plain[2]?.rawText);
    expect(shown[2]?.role).toBe(plain[2]?.role);
    expect(shown[2]?.citations).toEqual(plain[2]?.citations);
    expect(shown[2]?.flags).toEqual(plain[2]?.flags);
  });

  it("keeps a fence opener inside a comment as text, so the next paragraph is not code", () => {
    const tree = parseDocument("# A\n\n<!--\n```\n-->\n\nAfter.\n");
    const nodes = flattenNodes(tree);
    expect(coordinates(nodes)).toEqual(["§1", "§1a", "§1b"]);
    expect(nodes[1]?.rawText).toBe("<!--\n```\n-->");
    expect(nodes[2]?.rawText).toBe("After.");
  });

  it("keeps a fence inside a comment as comment text, with its heading-looking line", () => {
    const tree = parseDocument("# A\n\n<!--\n```\n# not a heading\n```\n-->\n\nAfter.\n");
    const nodes = flattenNodes(tree);
    expect(nodes.filter((node) => node.role === "Heading").map((node) => node.rawText)).toEqual(["# A"]);
    expect(coordinates(nodes)).toEqual(["§1", "§1a", "§1b"]);
    expect(nodes[1]?.rawText).toBe("<!--\n```\n# not a heading\n```\n-->");
  });

  it("keeps a comment opener inside a fence as code, so the following paragraph is not swallowed", () => {
    const tree = parseDocument("# A\n\n```md\n<!--\n# Heading in fence\n```\n\nAfter the fence.\n");
    const nodes = flattenNodes(tree);
    expect(coordinates(nodes)).toEqual(["§1", "§1a", "§1b"]);
    expect(nodes[1]?.rawText).toBe("```md\n<!--\n# Heading in fence\n```");
    expect(nodes[2]?.rawText).toBe("After the fence.");
  });
});
