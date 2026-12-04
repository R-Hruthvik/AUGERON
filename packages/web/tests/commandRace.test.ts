import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { serializeTree } from "@augeron/core";
import { freshImport, installBrowserStubs, removeBrowserStubs, settle, type BrowserStubs } from "./support/browser";

type Store = typeof import("../src/state/useWorkbenchStore");

/** While `hold` is set when a command starts, runLine waits on it. A test can then change the document mid-command. */
const gate = vi.hoisted(() => ({ hold: null as Promise<void> | null }));

vi.mock("@augeron/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@augeron/core")>();
  return {
    ...actual,
    runLine: async (...args: Parameters<typeof actual.runLine>) => {
      if (gate.hold !== null) await gate.hold;
      return actual.runLine(...args);
    },
  };
});

let stubs: BrowserStubs;

beforeEach(() => {
  stubs = installBrowserStubs();
});

afterEach(() => {
  gate.hold = null;
  removeBrowserStubs();
});

async function loadStore(): Promise<Store> {
  return freshImport(() => import("../src/state/useWorkbenchStore"));
}

/** Starts a mutating command and holds it inside runLine. Returns the release function and the command's promise. */
async function holdCommand(store: Store, line: string): Promise<{ release: () => void; done: Promise<void> }> {
  let release: () => void = () => undefined;
  gate.hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  const done = store.dispatchLine(line);
  await settle();
  return { release, done };
}

describe("a command still running when the store changes", () => {
  it("drops the command result when Edit.Done replaced the document meanwhile", async () => {
    const store = await loadStore();
    const running = await holdCommand(store, "Doc.InjectFlaw");

    store.startSourceEdit();
    store.setSourceDraft("# Draft\n\nThe draft wins.\n");
    store.finishSourceEdit();
    const applied = serializeTree(store.getState().wb.history.present);
    gate.hold = null;
    running.release();
    await running.done;

    expect(serializeTree(store.getState().wb.history.present)).toBe(applied);
    expect(applied).toContain("The draft wins.");
    expect(store.getState().wb.log.at(-1)?.error).toBe(store.CHANGED_WHILE_RUNNING);
  });

  it("drops the command result when a source edit opened meanwhile, and keeps the draft", async () => {
    const store = await loadStore();
    const before = store.getState().wb.history.present;
    const running = await holdCommand(store, "Doc.InjectFlaw");

    store.startSourceEdit();
    store.setSourceDraft("typed but not applied");
    gate.hold = null;
    running.release();
    await running.done;

    expect(store.getState().sourceEdit).toBe(true);
    expect(store.getState().sourceDraft).toBe("typed but not applied");
    expect(store.getState().wb.history.present).toBe(before);
    expect(store.getState().wb.log.at(-1)?.error).toBe(store.CHANGED_WHILE_RUNNING);
    expect(stubs.session.getItem(store.SOURCE_DRAFT_KEY)).toBe("typed but not applied");
  });

  it("applies the command result when nothing changed while it ran", async () => {
    const store = await loadStore();
    const before = store.getState().wb.history.present;
    const running = await holdCommand(store, "Doc.InjectFlaw");

    gate.hold = null;
    running.release();
    await running.done;

    expect(store.getState().wb.history.present).not.toBe(before);
    expect(store.getState().wb.log.at(-1)?.error).toBeUndefined();
  });

  it("keeps an entry logged while a command ran, ahead of the command's own entry", async () => {
    const store = await loadStore();
    const running = await holdCommand(store, "Help.Show");

    store.appendLog({ title: "Note", body: "logged during the run" });
    gate.hold = null;
    running.release();
    await running.done;

    const titles = store.getState().wb.log.map((entry) => entry.title);
    expect(titles.slice(-2)).toEqual(["Note", "Help.Show"]);
  });

  it("lets System.ClearLog clear a long log, even when it ran with entries already logged", async () => {
    const store = await loadStore();
    for (let i = 0; i < 4; i += 1) store.appendLog({ title: "Note", body: `entry ${i}` });

    await store.dispatchLine("System.ClearLog");

    const log = store.getState().wb.log;
    expect(log).toHaveLength(2);
    expect(log.at(-1)?.title).toBe("System.ClearLog");
  });
});
