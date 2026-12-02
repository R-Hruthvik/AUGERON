import { describe, it, expect } from "vitest";
import { flattenNodes, parseDocument } from "../src/index.js";
import { citeVerify, specAudit } from "../src/oberon/commands.js";
import type { CommandContext, DocNode, DocumentTree, FlagType } from "../src/types.js";

function ctxFor(tree: DocumentTree, coords: string[] = []): CommandContext {
  const selectedNodeIds = coords.map((coord) => {
    const id = tree.indexByCoord[coord];
    if (id === undefined) throw new Error(`No node at ${coord}`);
    return id;
  });
  return { tree, selectedNodeIds, selectedText: "", activeViewSpec: "a" };
}

/** The node whose text starts with `start`. Throws when no node matches, so a wrong fixture fails loudly. */
function nodeStartingWith(tree: DocumentTree, start: string): DocNode {
  const node = flattenNodes(tree).find((candidate) => candidate.rawText.startsWith(start));
  if (node === undefined) throw new Error(`No node starts with "${start}"`);
  return node;
}

function typesOf(node: DocNode): FlagType[] {
  return node.flags.map((flag) => flag.type);
}

/** Spec.Audit on a fresh parse. Returns the audited tree and the log body. */
async function audit(markdown: string, coords: string[] = []): Promise<{ tree: DocumentTree; log: string }> {
  const tree = parseDocument(markdown);
  const result = await specAudit(ctxFor(tree, coords));
  return { tree: result.updatedTree, log: result.logBody };
}

// "fast" is AMBIGUOUS_TERM. "TBD" is a REQUIREMENT_SMELL placeholder, flagged in any sentence.
const FAST = "Alpha MUST stay fast.";
const FAST_AND_TBD = "Beta MUST stay fast and TBD.";

describe("augeron-disable-next", () => {
  it("suppresses every flag on the next node and nothing after it", async () => {
    const md = `# A\n\n<!-- augeron-disable-next -->\n\n${FAST_AND_TBD}\n\n${FAST}\n`;
    const { tree } = await audit(md);
    expect(typesOf(nodeStartingWith(tree, "Beta"))).toEqual([]);
    expect(typesOf(nodeStartingWith(tree, "Alpha"))).toEqual(["AMBIGUOUS_TERM"]);
  });

  it("suppresses only the listed type", async () => {
    const md = `# A\n\n<!-- augeron-disable-next AMBIGUOUS_TERM -->\n\n${FAST_AND_TBD}\n`;
    const { tree } = await audit(md);
    expect(typesOf(nodeStartingWith(tree, "Beta"))).toEqual(["REQUIREMENT_SMELL"]);
  });

  it("accepts a comma-separated list of types", async () => {
    const md = `# A\n\n<!-- augeron-disable-next AMBIGUOUS_TERM,REQUIREMENT_SMELL -->\n\n${FAST_AND_TBD}\n`;
    const { tree } = await audit(md);
    expect(typesOf(nodeStartingWith(tree, "Beta"))).toEqual([]);
  });

  it("ignores unknown type names, and a list of only unknown names suppresses nothing", async () => {
    const mixed = `# A\n\n<!-- augeron-disable-next NOT_A_TYPE,AMBIGUOUS_TERM -->\n\n${FAST_AND_TBD}\n`;
    const { tree: withMixed } = await audit(mixed);
    expect(typesOf(nodeStartingWith(withMixed, "Beta"))).toEqual(["REQUIREMENT_SMELL"]);

    const onlyUnknown = `# A\n\n<!-- augeron-disable-next NOT_A_TYPE -->\n\n${FAST_AND_TBD}\n`;
    const { tree: withUnknown } = await audit(onlyUnknown);
    expect(typesOf(nodeStartingWith(withUnknown, "Beta"))).toEqual(["AMBIGUOUS_TERM", "REQUIREMENT_SMELL"]);
  });

  it("skips other comment blocks, so stacked directives all apply to the next text node", async () => {
    const md = `# A\n\n<!-- augeron-disable-next AMBIGUOUS_TERM -->\n\n<!-- augeron-disable-next REQUIREMENT_SMELL -->\n\n${FAST_AND_TBD}\n`;
    const { tree } = await audit(md);
    expect(typesOf(nodeStartingWith(tree, "Beta"))).toEqual([]);
  });

  it("does nothing when the comment shares a block with text, because a directive must be a block by itself", async () => {
    const md = `# A\n\n<!-- augeron-disable-next -->\n${FAST}\n`;
    const { tree } = await audit(md);
    const paragraph = flattenNodes(tree).find((node) => node.rawText.includes("Alpha"));
    expect(paragraph?.rawText.startsWith("<!--")).toBe(true);
    expect(typesOf(paragraph ?? nodeStartingWith(tree, "<!--"))).toEqual(["AMBIGUOUS_TERM"]);
  });

  it("does nothing when the comment sits inside an inline code span", async () => {
    const md = `# A\n\n\`<!-- augeron-disable-next -->\` ${FAST}\n`;
    const { tree } = await audit(md);
    expect(typesOf(nodeStartingWith(tree, "`<!--"))).toEqual(["AMBIGUOUS_TERM"]);
  });
});

describe("augeron-disable and augeron-enable ranges", () => {
  it("covers every node between the comments, across headings, and stops at augeron-enable", async () => {
    const md = [
      "# A",
      "",
      "<!-- augeron-disable AMBIGUOUS_TERM -->",
      "",
      "## B",
      "",
      "Alpha MUST stay fast.",
      "",
      "## C",
      "",
      "Beta MUST stay fast and TBD.",
      "",
      "<!-- augeron-enable -->",
      "",
      "## D",
      "",
      "Gamma MUST stay fast.",
      "",
    ].join("\n");
    const { tree } = await audit(md);
    expect(typesOf(nodeStartingWith(tree, "Alpha"))).toEqual([]);
    expect(typesOf(nodeStartingWith(tree, "Beta"))).toEqual(["REQUIREMENT_SMELL"]);
    expect(typesOf(nodeStartingWith(tree, "Gamma"))).toEqual(["AMBIGUOUS_TERM"]);
  });

  it("suppresses every type in the range when the disable comment has no list", async () => {
    const md = `# A\n\n<!-- augeron-disable -->\n\n## B\n\n${FAST_AND_TBD}\n\n<!-- augeron-enable -->\n\n## C\n\n${FAST}\n`;
    const { tree } = await audit(md);
    expect(typesOf(nodeStartingWith(tree, "Beta"))).toEqual([]);
    expect(typesOf(nodeStartingWith(tree, "Alpha"))).toEqual(["AMBIGUOUS_TERM"]);
  });

  it("runs to the end of the document when no augeron-enable closes it", async () => {
    const md = `# A\n\n<!-- augeron-disable AMBIGUOUS_TERM -->\n\n## B\n\n${FAST}\n\n## C\n\nGamma MUST stay fast.\n`;
    const { tree } = await audit(md);
    const flagged = [nodeStartingWith(tree, "Alpha"), nodeStartingWith(tree, "Gamma")];
    expect(flagged.map((node) => typesOf(node))).toEqual([[], []]);
  });

  it("treats augeron-enable with a list as ordinary text, so the range stays open", async () => {
    const md = `# A\n\n<!-- augeron-disable AMBIGUOUS_TERM -->\n\n${FAST}\n\n<!-- augeron-enable AMBIGUOUS_TERM -->\n\n## B\n\nGamma MUST stay fast.\n`;
    const { tree } = await audit(md);
    const flagged = [nodeStartingWith(tree, "Alpha"), nodeStartingWith(tree, "Gamma")];
    expect(flagged.map((node) => typesOf(node))).toEqual([[], []]);
  });
});

describe("code fences", () => {
  it("does nothing when a suppression comment is inside a fenced code block", async () => {
    const md = `# A\n\n\`\`\`md\n<!-- augeron-disable-next -->\n\`\`\`\n\n${FAST}\n`;
    const { tree } = await audit(md);
    expect(typesOf(nodeStartingWith(tree, "Alpha"))).toEqual(["AMBIGUOUS_TERM"]);
  });

  it("does nothing for a range comment inside a fence", async () => {
    const md = `# A\n\n\`\`\`md\n<!-- augeron-disable -->\n\`\`\`\n\n## B\n\n${FAST}\n`;
    const { tree } = await audit(md);
    expect(typesOf(nodeStartingWith(tree, "Alpha"))).toEqual(["AMBIGUOUS_TERM"]);
  });
});

describe("parse-time flags", () => {
  it("removes parse-time flags from a suppressed node, before any audit runs", () => {
    const md = "# A\n\n<!-- augeron-disable-next UNVERIFIED_CLAIM -->\n\nThe limit is 200 ms.\n\nThe budget is 500 ms.\n";
    const tree = parseDocument(md);
    expect(typesOf(nodeStartingWith(tree, "The limit"))).toEqual([]);
    expect(typesOf(nodeStartingWith(tree, "The budget"))).toEqual(["UNVERIFIED_CLAIM"]);
  });

  it("removes a parse-time BROKEN_REF from a suppressed node", () => {
    const md = "# A\n\n<!-- augeron-disable-next BROKEN_REF -->\n\nSee §9.9z.\n";
    const tree = parseDocument(md);
    expect(typesOf(nodeStartingWith(tree, "See"))).toEqual([]);
  });
});

describe("Cite.Verify agrees with Spec.Audit", () => {
  it("reports the same BROKEN_REF and UNVERIFIED_CLAIM nodes, with suppression on or off", async () => {
    const md = [
      "# A",
      "",
      "<!-- augeron-disable-next -->",
      "",
      "The limit is 200 ms and see §9.9z.",
      "",
      "The budget is 500 ms.",
      "",
      "<!-- augeron-disable BROKEN_REF -->",
      "",
      "See §8.8z.",
      "",
    ].join("\n");
    const tree = parseDocument(md);
    const audited = await specAudit(ctxFor(tree));
    const verified = await citeVerify(ctxFor(tree));
    const pick = (t: DocumentTree): string[] =>
      flattenNodes(t).flatMap((node) =>
        node.flags
          .filter((flag) => flag.type === "BROKEN_REF" || flag.type === "UNVERIFIED_CLAIM")
          .map((flag) => `${node.coordinate} ${flag.type} ${flag.message}`),
      );
    expect(pick(verified.updatedTree)).toEqual(pick(audited.updatedTree));
    expect(pick(audited.updatedTree).map((line) => line.split(" ")[1])).toEqual(["UNVERIFIED_CLAIM"]);
  });
});

describe("the suppressed-count line in Spec.Audit", () => {
  it("ends the log with the count when at least one flag was suppressed", async () => {
    const md = `# A\n\n<!-- augeron-disable-next -->\n\n${FAST_AND_TBD}\n\n${FAST}\n`;
    const { log } = await audit(md);
    expect(log.split("\n").at(-1)).toBe("2 flags suppressed by augeron-disable comments.");
    expect(log.split("\n")[0]).toBe("AMBIGUOUS_TERM: 1");
  });

  it("reports No flags followed by the count when everything was suppressed", async () => {
    const md = `# A\n\n<!-- augeron-disable -->\n\n${FAST_AND_TBD}\n`;
    const { log } = await audit(md);
    expect(log).toBe(
      "No flags.\nQuality score: 100/100 across 1 scored node.\n2 flags suppressed by augeron-disable comments.",
    );
  });

  it("has no count line when nothing was suppressed", async () => {
    const md = `# A\n\n${FAST}\n`;
    const { log } = await audit(md);
    expect(log).not.toContain("suppressed");
    expect(log.split("\n")[0]).toBe("AMBIGUOUS_TERM: 1");
  });

  it("counts only the nodes the audit covers", async () => {
    const md = `# A\n\n<!-- augeron-disable-next -->\n\n${FAST_AND_TBD}\n\n## B\n\n${FAST}\n`;
    const tree = parseDocument(md);
    const scoped = await specAudit(ctxFor(tree, ["§1.1"]));
    expect(scoped.logBody).not.toContain("suppressed");
    const whole = await specAudit(ctxFor(tree));
    expect(whole.logBody.split("\n").at(-1)).toBe("2 flags suppressed by augeron-disable comments.");
  });
});

describe("contradictions across a suppressed side", () => {
  const PAIR = ["The API MUST respond within 200 ms.", "", "The API MUST respond in at least 500 ms.", ""];

  it("reports the pair when nothing is suppressed", async () => {
    const { tree } = await audit(["# A", "", ...PAIR].join("\n"));
    const flags = flattenNodes(tree).flatMap((node) => node.flags.filter((flag) => flag.type === "CONTRADICTION"));
    expect(flags).toHaveLength(2);
  });

  it("hides the suppressed side and keeps the other side, which still names the hidden coordinate", async () => {
    const md = ["# A", "", "<!-- augeron-disable-next CONTRADICTION -->", "", ...PAIR].join("\n");
    const { tree } = await audit(md);
    const hidden = nodeStartingWith(tree, "The API MUST respond within");
    const kept = nodeStartingWith(tree, "The API MUST respond in at least");
    expect(hidden.flags.some((flag) => flag.type === "CONTRADICTION")).toBe(false);
    expect(kept.flags.filter((flag) => flag.type === "CONTRADICTION").map((flag) => flag.relatedCoordinate)).toEqual([
      hidden.coordinate,
    ]);
  });
});

describe("comment blocks and text", () => {
  it("keeps a comment block in the tree with its rawText and no flags", () => {
    const tree = parseDocument("# A\n\n<!-- augeron-disable-next -->\n\n<!-- see §99 -->\n\nText.\n");
    const comment = nodeStartingWith(tree, "<!-- see");
    expect(comment.rawText).toBe("<!-- see §99 -->");
    expect(comment.flags).toEqual([]);
  });

  it("leaves rawText unchanged when the directives are present", () => {
    const plain = parseDocument(`# A\n\n${FAST_AND_TBD}\n`);
    const directed = parseDocument(`# A\n\n<!-- augeron-disable -->\n\n${FAST_AND_TBD}\n\n<!-- augeron-enable -->\n`);
    expect(flattenNodes(directed).map((node) => node.rawText).filter((text) => !text.startsWith("<!--"))).toEqual(
      flattenNodes(plain).map((node) => node.rawText),
    );
  });
});
