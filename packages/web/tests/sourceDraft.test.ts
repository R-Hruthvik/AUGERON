import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { serializeTree } from "@augeron/core";
import { freshImport, installBrowserStubs, removeBrowserStubs, type BrowserStubs } from "./support/browser";

type Store = typeof import("../src/state/useWorkbenchStore");

let stubs: BrowserStubs;

beforeEach(() => {
  stubs = installBrowserStubs();
});

afterEach(() => {
  removeBrowserStubs();
});

async function loadStore(): Promise<Store> {
  return freshImport(() => import("../src/state/useWorkbenchStore"));
}

/** Text of the last log entry's error, or an empty string. */
function lastError(store: Store): string {
  return store.getState().wb.log.at(-1)?.error ?? "";
}

describe("source edit draft protection (W-COR-1)", () => {
  it("keeps the draft in sessionStorage while the editor is open", async () => {
    const store = await loadStore();
    store.startSourceEdit();
    store.setSourceDraft("# Draft\nUnsaved words.\n");

    expect(stubs.session.getItem(store.SOURCE_DRAFT_KEY)).toBe("# Draft\nUnsaved words.\n");
  });

  it("refuses a command that changes the document while the editor is open", async () => {
    const store = await loadStore();
    store.startSourceEdit();
    store.setSourceDraft("# Draft\nUnsaved words.\n");
    const present = store.getState().wb.history.present;

    await store.dispatchLine("Spec.Tighten");

    expect(store.getState().sourceEdit).toBe(true);
    expect(store.getState().sourceDraft).toBe("# Draft\nUnsaved words.\n");
    expect(store.getState().wb.history.present).toBe(present);
    expect(lastError(store)).toBe(store.SOURCE_EDIT_REFUSAL);
  });

  it("refuses Doc.Load while the editor is open and keeps the draft", async () => {
    const store = await loadStore();
    store.startSourceEdit();
    store.setSourceDraft("typed but not applied");

    await store.dispatchLine("Doc.Load(brief)");

    expect(store.getState().sourceEdit).toBe(true);
    expect(store.getState().sourceDraft).toBe("typed but not applied");
    expect(lastError(store)).toBe(store.SOURCE_EDIT_REFUSAL);
  });

  it("still runs a read-only command while the editor is open", async () => {
    const store = await loadStore();
    store.startSourceEdit();
    store.setSourceDraft("typed but not applied");

    await store.dispatchLine("Help.Show");

    expect(store.getState().sourceEdit).toBe(true);
    expect(store.getState().sourceDraft).toBe("typed but not applied");
    expect(lastError(store)).not.toBe(store.SOURCE_EDIT_REFUSAL);
  });

  it("restores a draft left in sessionStorage, with a note", async () => {
    stubs.session.setItem("augeron.sourceDraft.v1", "# Earlier draft\n");
    const store = await loadStore();

    store.startSourceEdit();

    expect(store.getState().sourceDraft).toBe("# Earlier draft\n");
    expect(store.getState().wb.log.at(-1)?.body).toBe("Restored your unsaved source draft.");
  });

  it("keeps a changed draft for this tab when the editor is cancelled", async () => {
    const store = await loadStore();
    store.startSourceEdit();
    store.setSourceDraft("kept after Escape");

    store.cancelSourceEdit();

    expect(store.getState().sourceEdit).toBe(false);
    expect(stubs.session.getItem(store.SOURCE_DRAFT_KEY)).toBe("kept after Escape");
  });

  it("drops an unchanged draft from sessionStorage when the editor is cancelled", async () => {
    const store = await loadStore();
    store.startSourceEdit();

    store.cancelSourceEdit();

    expect(stubs.session.getItem(store.SOURCE_DRAFT_KEY)).toBeNull();
  });
});

describe("no-op history snapshots (W-COR-10)", () => {
  it("applies a changed draft as one snapshot and clears the stored draft", async () => {
    const store = await loadStore();
    const current = serializeTree(store.getState().wb.history.present);
    store.startSourceEdit();
    store.setSourceDraft(`${current}\nA new paragraph.\n`);

    store.finishSourceEdit();

    expect(store.getState().wb.history.past).toHaveLength(1);
    expect(store.getState().sourceEdit).toBe(false);
    expect(stubs.session.getItem(store.SOURCE_DRAFT_KEY)).toBeNull();
  });

  it("adds no snapshot when Edit.Done applies unchanged text", async () => {
    const store = await loadStore();
    store.startSourceEdit();

    store.finishSourceEdit();

    expect(store.getState().wb.history.past).toHaveLength(0);
    expect(store.getState().wb.log.at(-1)?.body).toBe("Edit.Done: no changes.");
  });

  it("adds no snapshot when Doc.Load names the document already loaded", async () => {
    const store = await loadStore();
    const present = store.getState().wb.history.present;

    await store.dispatchLine("Doc.Load(rfc)");

    expect(store.getState().wb.history.past).toHaveLength(0);
    expect(store.getState().wb.history.present).toBe(present);
    expect(store.getState().wb.log.at(-1)?.body).toContain("already loaded");
  });

  it("adds a snapshot when Doc.Load replaces the document", async () => {
    const store = await loadStore();

    await store.dispatchLine("Doc.Load(brief)");

    expect(store.getState().wb.history.past).toHaveLength(1);
  });
});
