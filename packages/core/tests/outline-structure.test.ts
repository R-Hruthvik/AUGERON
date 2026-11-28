import { describe, it, expect } from "vitest";
import {
  BUILTIN_REGISTRY,
  createWorkbenchState,
  flattenNodes,
  parseDocument,
  runLine,
  type WorkbenchState,
} from "../src/index.js";

// Outline commands run through runLine, the same path the web and the MCP server use.

function selectCoord(state: WorkbenchState, coord: string): WorkbenchState {
  const id = state.history.present.indexByCoord[coord];
  if (id === undefined) throw new Error(`No node at ${coord}`);
  return { ...state, selectedNodeIds: [id] };
}

/** A fresh workbench over the Markdown, with the node at `coord` selected. Pass no coord for no selection. */
function workbench(markdown: string, coord?: string): WorkbenchState {
  const state = createWorkbenchState(parseDocument(markdown));
  return coord === undefined ? state : selectCoord(state, coord);
}

function run(state: WorkbenchState, line: string): Promise<WorkbenchState> {
  return runLine(state, line, BUILTIN_REGISTRY);
}

/** The raw text of every node in document order. */
function rawTexts(state: WorkbenchState): string[] {
  return flattenNodes(state.history.present).map((node) => node.rawText);
}

/** Each node as "coordinate raw text", in document order. */
function addresses(state: WorkbenchState): string[] {
  return flattenNodes(state.history.present).map((node) => `${node.coordinate} ${node.rawText}`);
}

function lastError(state: WorkbenchState): string | undefined {
  return state.log.at(-1)?.error;
}

/** The last entry's command output, without the "### Title" line that runLine puts in front of it. */
function lastBody(state: WorkbenchState): string | undefined {
  return state.log.at(-1)?.body.replace(/^### [^\n]*\n/, "");
}

function flagsAt(state: WorkbenchState, rawTextPart: string): string[] {
  const node = flattenNodes(state.history.present).find((candidate) => candidate.rawText.includes(rawTextPart));
  if (node === undefined) throw new Error(`No node with "${rawTextPart}"`);
  return node.flags.map((flag) => flag.type);
}

describe("Outline.Promote", () => {
  it("moves the selected heading and its subheading up one level", async () => {
    const after = await run(workbench("## A\n\n### B\n\nbody\n", "§1"), "Outline.Promote");

    expect(lastError(after)).toBeUndefined();
    expect(rawTexts(after)).toEqual(["# A", "## B", "body"]);
    expect(lastBody(after)).toBe("Promoted 2 heading(s): §1, §1.1.");
  });

  it("fails on H1 and leaves the tree unchanged", async () => {
    const before = workbench("# A\n\n## B\n\nbody\n", "§1");
    const after = await run(before, "Outline.Promote");

    expect(lastError(after)).toContain("already H1, cannot promote");
    expect(after.history.present).toBe(before.history.present);
  });

  it("fails with no selection", async () => {
    const after = await run(workbench("## A\n\nbody\n"), "Outline.Promote");
    expect(lastError(after)).toBe("Outline.Promote needs one selected heading. Select a heading first.");
  });

  it("fails when a paragraph is selected", async () => {
    const before = workbench("## A\n\nbody\n", "§1a");
    const after = await run(before, "Outline.Promote");
    expect(lastError(after)).toBe("Outline.Promote needs one selected heading. Select a heading first.");
    expect(after.history.present).toBe(before.history.present);
  });
});

describe("Outline.Demote", () => {
  it("moves the selected heading and its subheading down one level", async () => {
    const after = await run(workbench("# A\n\n## B\n\nbody", "§1"), "Outline.Demote");

    expect(lastError(after)).toBeUndefined();
    expect(rawTexts(after)).toEqual(["## A", "### B", "body"]);
    expect(lastBody(after)).toBe("Demoted 2 heading(s): §1, §1.1.");
  });

  it("fails when a heading in the branch is already H6, and leaves the tree unchanged", async () => {
    const before = workbench("# A\n\nbody\n\n###### B\n", "§1");
    const after = await run(before, "Outline.Demote");

    expect(lastError(after)).toContain("would go past H6");
    expect(after.history.present).toBe(before.history.present);
  });

  it("fails with no selection", async () => {
    const after = await run(workbench("# A\n\nbody\n"), "Outline.Demote");
    expect(lastError(after)).toBe("Outline.Demote needs one selected heading. Select a heading first.");
  });

  it("fails when a paragraph is selected", async () => {
    const after = await run(workbench("# A\n\nbody\n", "§1a"), "Outline.Demote");
    expect(lastError(after)).toBe("Outline.Demote needs one selected heading. Select a heading first.");
  });
});

describe("Outline.Move", () => {
  it("puts a heading branch after the target heading's branch", async () => {
    const after = await run(workbench("# A\n\nA body.\n\n# B\n\nB body.\n", "§1"), "Outline.Move(§2)");

    expect(lastError(after)).toBeUndefined();
    expect(rawTexts(after)).toEqual(["# B", "B body.", "# A", "A body."]);
    expect(lastBody(after)).toBe("Moved §1 to after §2. Now at §2.");
  });

  it("puts a paragraph after a heading target, which means after that heading's whole branch", async () => {
    const after = await run(
      workbench("# A\n\nbody A\n\n## A1\n\nbody A1\n\n# B\n\nbody B\n", "§1a"),
      "Outline.Move(§2)",
    );

    expect(lastError(after)).toBeUndefined();
    expect(rawTexts(after)).toEqual(["# A", "## A1", "body A1", "# B", "body B", "body A"]);
    expect(lastBody(after)).toBe("Moved §1a to after §2. Now at §2b.");
  });

  it("fails when the target is inside the moved branch", async () => {
    const before = workbench("# A\n\n## B\n\nbody\n", "§1");
    const inside = await run(before, "Outline.Move(§1.1)");
    expect(lastError(inside)).toContain("cannot move a branch into itself");
    expect(inside.history.present).toBe(before.history.present);

    const itself = await run(before, "Outline.Move(§1)");
    expect(lastError(itself)).toContain("cannot move a branch into itself");
    expect(itself.history.present).toBe(before.history.present);
  });

  it("fails on a missing, malformed, or unknown target", async () => {
    const before = workbench("# A\n\nbody\n\n# B\n\nbody B\n", "§1");

    const malformed = await run(before, "Outline.Move(2)");
    expect(lastError(malformed)).toContain("expects a § address");
    expect(malformed.history.present).toBe(before.history.present);

    const missing = await run(before, "Outline.Move");
    expect(lastError(missing)).toContain("expects a § address");

    const unknown = await run(before, "Outline.Move(§9)");
    expect(lastError(unknown)).toBe("No paragraph or heading at §9.");
    expect(unknown.history.present).toBe(before.history.present);
  });

  it("is a no-op when the branch already sits at the target position", async () => {
    const before = workbench("# A\n\nbody\n\n# B\n\nbody B\n", "§2");
    const after = await run(before, "Outline.Move(§1)");

    expect(lastError(after)).toBeUndefined();
    expect(lastBody(after)).toBe("§2 is already there. Nothing moved.");
    expect(after.history.present).toBe(before.history.present);
    expect(after.history.past).toHaveLength(before.history.past.length);
  });
});

describe("Outline commands undo and redo through System.Undo and System.Redo", () => {
  const cases: { name: string; markdown: string; coord: string; line: string }[] = [
    { name: "Outline.Promote", markdown: "## A\n\n### B\n\nbody\n", coord: "§1", line: "Outline.Promote" },
    { name: "Outline.Demote", markdown: "# A\n\n## B\n\nbody\n", coord: "§1", line: "Outline.Demote" },
    { name: "Outline.Move", markdown: "# A\n\nA body.\n\n# B\n\nB body.\n", coord: "§1", line: "Outline.Move(§2)" },
  ];

  for (const { name, markdown, coord, line } of cases) {
    it(`${name}: undo restores the prior tree exactly, and redo restores the result`, async () => {
      const before = workbench(markdown, coord);
      const after = await run(before, line);
      expect(lastError(after)).toBeUndefined();
      expect(after.history.present).not.toBe(before.history.present);

      const restored = await run(after, "System.Undo");
      expect(restored.history.present).toEqual(before.history.present);

      const redone = await run(restored, "System.Redo");
      expect(redone.history.present).toEqual(after.history.present);
    });
  }
});

describe("Outline commands keep audit flags after the change", () => {
  it("Outline.Demote keeps CONTRADICTION on both requirements", async () => {
    const audited = await run(
      workbench("# A\n\nThe cache SHALL keep latency under 50 ms.\n\n# B\n\nThe cache SHALL keep latency at 200 ms.\n"),
      "Spec.Audit",
    );
    const after = await run(selectCoord(audited, "§1"), "Outline.Demote");

    expect(lastError(after)).toBeUndefined();
    expect(flagsAt(after, "under 50 ms")).toContain("CONTRADICTION");
    expect(flagsAt(after, "at 200 ms")).toContain("CONTRADICTION");
  });

  it("Outline.Promote keeps CONTRADICTION on both requirements", async () => {
    const audited = await run(
      workbench(
        "# A\n\n## B\n\nThe cache SHALL keep latency under 50 ms.\n\n# C\n\nThe cache SHALL keep latency at 200 ms.\n",
      ),
      "Spec.Audit",
    );
    const after = await run(selectCoord(audited, "§1.1"), "Outline.Promote");

    expect(lastError(after)).toBeUndefined();
    expect(flagsAt(after, "under 50 ms")).toContain("CONTRADICTION");
    expect(flagsAt(after, "at 200 ms")).toContain("CONTRADICTION");
  });

  it("Outline.Move keeps CONTRADICTION, and the partner names the new address", async () => {
    const audited = await run(
      workbench("# A\n\nThe cache SHALL keep latency under 50 ms.\n\n# B\n\nThe cache SHALL keep latency at 200 ms.\n"),
      "Spec.Audit",
    );
    const after = await run(selectCoord(audited, "§1a"), "Outline.Move(§2)");

    expect(lastError(after)).toBeUndefined();
    expect(addresses(after)).toEqual([
      "§1 # A",
      "§2 # B",
      "§2a The cache SHALL keep latency at 200 ms.",
      "§2b The cache SHALL keep latency under 50 ms.",
    ]);
    const partner = flattenNodes(after.history.present).find((node) => node.rawText.includes("at 200 ms"));
    expect(partner?.flags.find((flag) => flag.type === "CONTRADICTION")?.relatedCoordinate).toBe("§2b");
    expect(flagsAt(after, "under 50 ms")).toContain("CONTRADICTION");
  });
});
