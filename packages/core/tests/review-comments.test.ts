import { describe, it, expect } from "vitest";
import {
  BUILTIN_REGISTRY,
  commit,
  createWorkbenchState,
  flattenNodes,
  parseDocument,
  patchNode,
  runLine,
  serializeTree,
  type WorkbenchState,
} from "../src/index.js";

const SPEC = [
  "# Billing",
  "",
  "The service MUST respond within 30 s. Billing runs nightly.",
  "",
  "It is worth noting that retries are basically limited to 3 times.",
  "",
  "# Retention",
  "",
  "Logs are kept for 30 days.",
].join("\n");

function start(markdown = SPEC): WorkbenchState {
  return createWorkbenchState(parseDocument(markdown));
}

/** Selects the one node at a § address, as a click in the Document Track does. */
function select(state: WorkbenchState, coord: string): WorkbenchState {
  const node = flattenNodes(state.history.present).find((candidate) => candidate.coordinate === coord);
  if (!node) throw new Error(`no node ${coord}`);
  return { ...state, selectedNodeIds: [node.id], selectedText: node.rawText };
}

function run(state: WorkbenchState, line: string): Promise<WorkbenchState> {
  return runLine(state, line, BUILTIN_REGISTRY);
}

/** The last entry's output, without the "### Title" line that runLine puts above each stage. */
function lastBody(state: WorkbenchState): string {
  return (state.log.at(-1)?.body ?? "").replace(/^### [^\n]*\n/, "");
}

describe("Review.Comment, Review.Resolve and Review.Reopen", () => {
  it("adds an open comment on the selected node", async () => {
    const state = await run(select(start(), "§1a"), "Review.Comment(Needs a source.)");
    expect(state.log.at(-1)?.error).toBeUndefined();
    expect(state.comments).toHaveLength(1);
    expect(state.comments[0]).toMatchObject({ id: "c1", coordinate: "§1a", text: "Needs a source.", status: "open", seq: 1 });
    expect(state.comments[0]?.fingerprint).toMatch(/^[0-9a-f]{8}$/);
    expect(lastBody(state)).toBe("Added c1 on §1a. The document text is unchanged.");
  });

  it("resolves and reopens a comment by id", async () => {
    const added = await run(select(start(), "§1a"), "Review.Comment(Needs a source.)");
    const resolved = await run(added, "Review.Resolve(c1)");
    expect(resolved.comments[0]?.status).toBe("resolved");
    expect(lastBody(resolved)).toBe("Resolved c1 on §1a. The document text is unchanged.");
    const reopened = await run(resolved, "Review.Reopen(c1)");
    expect(reopened.comments[0]?.status).toBe("open");
    expect(lastBody(reopened)).toBe("Reopened c1 on §1a. The document text is unchanged.");
  });

  it("says so when the status is already the requested one", async () => {
    const added = await run(select(start(), "§1a"), "Review.Comment(Needs a source.)");
    const again = await run(added, "Review.Reopen(c1)");
    expect(again.log.at(-1)?.error).toBeUndefined();
    expect(lastBody(again)).toBe("c1 is already open.");
    const resolved = await run(again, "Review.Resolve(c1)");
    expect(lastBody(await run(resolved, "Review.Resolve(c1)"))).toBe("c1 is already resolved.");
  });

  it("gives deterministic ids: the next id is one past the largest seq, and resolving keeps ids", async () => {
    let state = select(start(), "§1a");
    state = await run(state, "Review.Comment(first)");
    state = await run(state, "Review.Comment(second)");
    state = await run(state, "Review.Resolve(c1)");
    state = await run(state, "Review.Comment(third)");
    expect(state.comments.map((comment) => comment.id)).toEqual(["c1", "c2", "c3"]);
    expect(state.comments.map((comment) => comment.seq)).toEqual([1, 2, 3]);
    expect(state.comments.map((comment) => comment.status)).toEqual(["resolved", "open", "open"]);
  });

  it("refuses an unknown or malformed id and leaves comments unchanged", async () => {
    const added = await run(select(start(), "§1a"), "Review.Comment(Needs a source.)");
    for (const line of ["Review.Resolve(c9)", "Review.Reopen(c0)", "Review.Resolve(x)", "Review.Resolve()", "Review.Resolve"]) {
      const next = await run(added, line);
      expect(next.log.at(-1)?.error, line).toBeDefined();
      expect(next.comments, line).toEqual(added.comments);
    }
    expect((await run(added, "Review.Resolve(c9)")).log.at(-1)?.error).toBe(
      "No review comment c9. Review.List shows the ids.",
    );
  });
});

describe("Review.Comment input rules", () => {
  it("needs exactly one selected node", async () => {
    const message = "Review.Comment needs one selected node. Select a heading or paragraph first.";
    const none = await run(start(), "Review.Comment(Needs a source.)");
    expect(none.log.at(-1)?.error).toBe(message);
    expect(none.comments).toEqual([]);

    const first = flattenNodes(start().history.present)[1];
    const second = flattenNodes(start().history.present)[2];
    if (!first || !second) throw new Error("fixture has fewer than three nodes");
    const two = { ...start(), selectedNodeIds: [first.id, second.id] };
    const many = await run(two, "Review.Comment(Needs a source.)");
    expect(many.log.at(-1)?.error).toBe(message);
    expect(many.comments).toEqual([]);
  });

  it("rejects empty text, including text that is only spaces", async () => {
    const state = select(start(), "§1a");
    for (const line of ["Review.Comment", "Review.Comment()", "Review.Comment(   )"]) {
      const next = await run(state, line);
      expect(next.log.at(-1)?.error, line).toBe(
        "Review.Comment expects the comment text, for example Review.Comment(needs a source).",
      );
      expect(next.comments, line).toEqual([]);
    }
  });

  it("accepts 2000 characters and rejects 2001", async () => {
    const state = select(start(), "§1a");
    const ok = await run(state, `Review.Comment(${"a".repeat(2000)})`);
    expect(ok.log.at(-1)?.error).toBeUndefined();
    expect(ok.comments[0]?.text).toHaveLength(2000);

    const long = await run(state, `Review.Comment(${"a".repeat(2001)})`);
    expect(long.log.at(-1)?.error).toBe("Review.Comment text is 2001 characters. The limit is 2000.");
    expect(long.comments).toEqual([]);
  });
});

describe("stale and orphaned comments", () => {
  it("marks a comment stale once Spec.Tighten changes its paragraph, and leaves the others current", async () => {
    let state = select(start(), "§1b");
    state = await run(state, "Review.Comment(Shorten the retry rule.)");
    state = { ...state, selectedNodeIds: [] };
    state = await run(state, "Spec.Tighten");
    expect(state.log.at(-1)?.error).toBeUndefined();
    state = await run(state, "Review.List");
    expect(lastBody(state)).toBe(
      "1 open, 0 resolved.\n- c1 §1b [open] Shorten the retry rule. (stale: paragraph changed)",
    );
  });

  it("marks a comment stale after an edit to its paragraph", async () => {
    let state = select(start(), "§1a");
    state = await run(state, "Review.Comment(Needs a source.)");
    const patched = patchNode(state.history.present, "§1a", "The service MUST respond within 2 s.");
    if (!patched.ok) throw new Error(patched.error);
    state = { ...state, history: commit(state.history, patched.tree) };
    state = await run(state, "Review.List");
    expect(lastBody(state)).toBe("1 open, 0 resolved.\n- c1 §1a [open] Needs a source. (stale: paragraph changed)");
  });

  it("marks a comment orphaned when its address no longer exists", async () => {
    let state = select(start(), "§2");
    state = await run(state, "Review.Comment(Check the heading.)");
    state = await run(state, "Outline.Demote");
    expect(state.log.at(-1)?.error).toBeUndefined();
    expect(Object.hasOwn(state.history.present.indexByCoord, "§2")).toBe(false);
    state = await run(state, "Review.List");
    expect(lastBody(state)).toBe("1 open, 0 resolved.\n- c1 §2 [open] Check the heading. (orphaned)");
  });
});

describe("Review.List", () => {
  it("lists open comments first, then resolved ones, each with its id and address", async () => {
    let state = select(start(), "§2a");
    state = await run(state, "Review.Comment(Confirm the 30-day period.)");
    state = await run(state, "Review.Resolve(c1)");
    state = select(state, "§1a");
    state = await run(state, "Review.Comment(Needs a source.)");
    state = await run(state, "Review.List");
    expect(lastBody(state)).toBe(
      [
        "1 open, 1 resolved.",
        "- c2 §1a [open] Needs a source.",
        "- c1 §2a [resolved] Confirm the 30-day period.",
      ].join("\n"),
    );
  });

  it("says so when there are no comments", async () => {
    const state = await run(start(), "Review.List");
    expect(lastBody(state)).toBe(
      "0 open, 0 resolved.\nNo review comments yet. Select one paragraph and run Review.Comment(text).",
    );
  });
});

describe("Review.Export", () => {
  it("writes the Markdown review summary, with open and resolved sections", async () => {
    let state = select(start(), "§1a");
    state = await run(state, "Review.Comment(Needs a source for the 30 s figure.)");
    state = select(state, "§2a");
    state = await run(state, "Review.Comment(Confirm the 30-day period.)");
    state = await run(state, "Review.Resolve(c2)");
    state = await run(state, "Review.Export");
    expect(state.log.at(-1)?.error).toBeUndefined();
    expect(lastBody(state)).toBe(
      [
        "# Review summary",
        "",
        "1 open, 1 resolved.",
        "",
        "## Open",
        "",
        "- §1a (c1): Needs a source for the 30 s figure.",
        "  > The service MUST respond within 30 s.",
        "",
        "## Resolved",
        "",
        "- §2a (c2): Confirm the 30-day period.",
        "  > Logs are kept for 30 days.",
        "",
      ].join("\n"),
    );
  });

  it("writes None under a section with no comments, and skips the quote for an orphaned comment", async () => {
    let state = select(start(), "§2");
    state = await run(state, "Review.Comment(Check the heading.)");
    state = await run(state, "Outline.Demote");
    state = await run(state, "Review.Export");
    expect(lastBody(state)).toBe(
      [
        "# Review summary",
        "",
        "1 open, 0 resolved.",
        "",
        "## Open",
        "",
        "- §2 (c1): Check the heading.",
        "",
        "## Resolved",
        "",
        "None.",
        "",
      ].join("\n"),
    );
  });

  it("quotes a heading without its # marks", async () => {
    let state = select(start(), "§2");
    state = await run(state, "Review.Comment(Check the heading.)");
    state = await run(state, "Review.Export");
    expect(lastBody(state)).toContain("- §2 (c1): Check the heading.\n  > Retention\n");
  });
});

describe("review comments never change the text or the history", () => {
  it("leaves rawText and the history length unchanged after every comment command", async () => {
    const base = await run(select(start(), "§1a"), "Review.Comment(Needs a source.)");
    const lines = [
      "Review.Comment(Another note.)",
      "Review.Resolve(c1)",
      "Review.Reopen(c1)",
      "Review.List",
      "Review.Export",
    ];
    let state = base;
    for (const line of lines) {
      const next = await run(state, line);
      expect(next.log.at(-1)?.error, line).toBeUndefined();
      expect(serializeTree(next.history.present), line).toBe(serializeTree(start().history.present));
      expect(next.history.present, line).toBe(state.history.present);
      expect(next.history.past, line).toHaveLength(state.history.past.length);
      expect(next.history.future, line).toHaveLength(state.history.future.length);
      state = next;
    }
  });

  it("is not part of undo: System.Undo keeps the comments", async () => {
    const commented = await run(select(start(), "§1a"), "Review.Comment(Needs a source.)");
    const edited = await run(commented, "Doc.InjectFlaw");
    const undone = await run(edited, "System.Undo");
    expect(undone.comments).toEqual(commented.comments);
  });
});
