import { describe, it, expect } from "vitest";
import {
  BUILTIN_REGISTRY,
  commit,
  createHistory,
  createWorkbenchState,
  parseDocument,
  redo,
  runLine,
  runPipeline,
  serializeTree,
  type History,
} from "../src/index.js";

const SPEC = "# Billing\n\nBasically we should try to keep things simple.\n\nThe team discussed the design.\n";

describe("atomic pipelines (W-COR-9)", () => {
  it("a failing later stage rolls back an earlier Spec.Tighten, and logs the error", async () => {
    const before = createWorkbenchState(parseDocument(SPEC));
    const tightened = await runLine(before, "Spec.Tighten", BUILTIN_REGISTRY);
    expect(serializeTree(tightened.history.present)).not.toBe(serializeTree(before.history.present));

    const after = await runLine(before, "Spec.Tighten -> Review.Mark(§99z)", BUILTIN_REGISTRY);
    expect(serializeTree(after.history.present)).toBe(serializeTree(before.history.present));
    expect(after.history.past).toHaveLength(before.history.past.length);
    expect(after.commandHistory).toEqual(before.commandHistory);

    expect(after.log).toHaveLength(before.log.length + 1);
    const entry = after.log.at(-1);
    expect(entry?.error).toBe("No paragraph or heading at §99z.");
    expect(entry?.body).toContain("ERROR: No paragraph or heading at §99z.");
    expect(entry?.body).toContain("Earlier stages in this line were rolled back.");
  });

  it("a failing first stage returns the input state object unchanged", async () => {
    const before = createWorkbenchState(parseDocument(SPEC));
    const result = await runPipeline(before, "Review.Mark(§99z) -> Spec.Tighten", BUILTIN_REGISTRY);
    expect(result.state).toBe(before);
    expect(result.affectedCoordinates).toEqual([]);
    expect(result.error).toBe("No paragraph or heading at §99z.");
  });
});

describe("history depth cap (W-COR-10)", () => {
  it("commit keeps the 50 most recent snapshots", () => {
    let history = createHistory(0);
    for (let value = 1; value <= 60; value += 1) history = commit(history, value);
    expect(history.past).toHaveLength(50);
    expect(history.past[0]).toBe(10);
    expect(history.past.at(-1)).toBe(59);
    expect(history.present).toBe(60);
  });

  it("redo keeps the cap when it moves a snapshot into past", () => {
    const full: History<number> = {
      past: Array.from({ length: 50 }, (_, index) => index),
      present: 50,
      future: [51],
    };
    const next = redo(full);
    expect(next.past).toHaveLength(50);
    expect(next.past[0]).toBe(1);
    expect(next.past.at(-1)).toBe(50);
    expect(next.present).toBe(51);
    expect(next.future).toEqual([]);
  });

  it("after 60 commits, undo walks back the 50 kept snapshots and then stops", async () => {
    let state = createWorkbenchState(parseDocument(SPEC));
    const texts: string[] = [serializeTree(state.history.present)];
    for (let step = 0; step < 60; step += 1) {
      state = await runLine(state, "Doc.InjectFlaw", BUILTIN_REGISTRY);
      texts.push(serializeTree(state.history.present));
    }
    expect(state.history.past).toHaveLength(50);

    for (let step = 0; step < 50; step += 1) {
      state = await runLine(state, "System.Undo", BUILTIN_REGISTRY);
    }
    // Snapshot 10 is the oldest one still kept, so 50 undos land on the text after injection 10.
    expect(serializeTree(state.history.present)).toBe(texts[10]);
    expect(state.history.past).toHaveLength(0);

    const extra = await runLine(state, "System.Undo", BUILTIN_REGISTRY);
    expect(serializeTree(extra.history.present)).toBe(texts[10]);
    expect(extra.log.at(-1)?.body).toContain("Nothing to undo.");
  }, 30_000);
});
