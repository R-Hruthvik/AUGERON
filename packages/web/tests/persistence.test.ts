import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { serializeTree } from "@augeron/core";
import { createFakeIndexedDb, type FakeIndexedDb } from "./support/indexedDb";
import { freshImport, installBrowserStubs, removeBrowserStubs, settle, type BrowserStubs } from "./support/browser";

type Store = typeof import("../src/state/useWorkbenchStore");

const LOCAL_KEY = "augeron.workbench.v1";
const IDB_KEY = "workbench.v1";

let stubs: BrowserStubs;

beforeEach(() => {
  stubs = installBrowserStubs();
});

afterEach(() => {
  removeBrowserStubs();
});

/** Imports a fresh store. An IndexedDB stand-in is installed first, so the startup read sees it. */
async function load(idb?: FakeIndexedDb): Promise<Store> {
  if (idb) vi.stubGlobal("indexedDB", idb.factory);
  return freshImport(() => import("../src/state/useWorkbenchStore"));
}

/** A version 1 payload, the shape the store writes. */
function payload(markdown: string, toolText: string): string {
  return JSON.stringify({ v: 1, markdown, toolText, reviews: {}, comments: [] });
}

describe("startup read of the stored payload (W-COR-5)", () => {
  it("applies the IndexedDB copy when nothing was edited before it loaded", async () => {
    const idb = createFakeIndexedDb({ [IDB_KEY]: payload("# Stored\n\nStored body.", "Spec.Audit") });

    const store = await load(idb);
    await settle();

    expect(serializeTree(store.getState().wb.history.present)).toContain("Stored body.");
    expect(store.getState().toolText).toBe("Spec.Audit");
  });

  it("keeps the IndexedDB copy under a backup key when an edit lands before it loads", async () => {
    const raw = payload("# Stored\n\nStored body.", "Spec.Audit");
    const idb = createFakeIndexedDb({ [IDB_KEY]: raw });

    const store = await load(idb);
    store.setToolText("typed while loading");
    await settle();

    expect(serializeTree(store.getState().wb.history.present)).not.toContain("Stored body.");
    expect(idb.records.get(`${IDB_KEY}.backup`)).toBe(raw);
    expect(JSON.stringify(store.getState().wb.log)).toContain(`key ${IDB_KEY}.backup.`);
  });

  it("announces each backup when both localStorage and IndexedDB hold unreadable data", async () => {
    stubs.local.setItem(LOCAL_KEY, "not json");
    const idb = createFakeIndexedDb({ [IDB_KEY]: "also not json" });

    const store = await load(idb);
    await settle();

    const notices = store.getState().wb.log.filter((entry) => entry.body.includes("could not be read"));
    expect(notices).toHaveLength(2);
    expect(notices.some((entry) => entry.body.includes(`key ${LOCAL_KEY}.backup.`))).toBe(true);
    expect(notices.some((entry) => entry.body.includes(`key ${IDB_KEY}.backup.`))).toBe(true);
    expect(stubs.local.getItem(`${LOCAL_KEY}.backup`)).toBe("not json");
    expect(idb.records.get(`${IDB_KEY}.backup`)).toBe("also not json");
  });

  it("loads the pad with any key tail redacted, as an earlier build may have saved it", async () => {
    stubs.local.setItem(LOCAL_KEY, payload("# Local\n\nLocal body.", "Spec.Audit\nAI.Config(sk-tail)CD-SECRET)"));

    const store = await load();

    expect(store.getState().toolText).not.toContain("SECRET");
    expect(store.getState().toolText).toContain("AI.Config()");
  });
});

describe("writes after a failed startup read (W-COR-4)", () => {
  it("does not write IndexedDB over a record it could not read, and saves to localStorage instead", async () => {
    const raw = payload("# Stored\n\nStored body.", "Spec.Audit");
    const idb = createFakeIndexedDb({ [IDB_KEY]: raw }, { failRead: true });

    const store = await load(idb);
    await settle();
    store.setToolText("typed after the failed read");
    store.flushPersist();
    await settle();

    expect(idb.records.get(IDB_KEY)).toBe(raw);
    expect(stubs.local.getItem(LOCAL_KEY)).toContain("typed after the failed read");
  });
});
