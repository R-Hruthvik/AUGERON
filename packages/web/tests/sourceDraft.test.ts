import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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

/** Stores a draft the way an open editor does: the base under its own key, and the draft text under the draft key. */
function storeDraft(store: Store, base: string, draft: string): void {
  stubs.session.setItem(store.SOURCE_DRAFT_BASE_KEY, base);
  stubs.session.setItem(store.SOURCE_DRAFT_KEY, draft);
}

describe("source edit draft protection (W-COR-1)", () => {
  it("keeps the draft in sessionStorage while the editor is open", async () => {
    const store = await loadStore();
    store.startSourceEdit();
    store.setSourceDraft("# Draft\nUnsaved words.\n");

    expect(store.readStoredSourceDraft()).toEqual({
      base: serializeTree(store.getState().wb.history.present),
      draft: "# Draft\nUnsaved words.\n",
    });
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
    const store = await loadStore();
    const base = serializeTree(store.getState().wb.history.present);
    storeDraft(store, base, "# Earlier draft\n");

    store.startSourceEdit();

    expect(store.getState().sourceDraft).toBe("# Earlier draft\n");
    expect(store.getState().wb.log.at(-1)?.body).toBe("Restored your unsaved source draft.");
  });

  it("discards a draft stored in the older raw-text form, so it cannot be restored", async () => {
    const store = await loadStore();
    stubs.session.setItem(store.SOURCE_DRAFT_KEY, "# Raw draft from an older build\n");

    store.startSourceEdit();

    expect(store.getState().sourceDraft).toBe(serializeTree(store.getState().wb.history.present));
    expect(stubs.session.getItem(store.SOURCE_DRAFT_KEY)).toBeNull();
  });

  it("discards a draft that has no base stored with it", async () => {
    const store = await loadStore();
    stubs.session.setItem(store.SOURCE_DRAFT_KEY, "# Draft with no base\n");

    store.startSourceEdit();

    const current = serializeTree(store.getState().wb.history.present);
    expect(store.getState().sourceDraft).toBe(current);
    expect(stubs.session.getItem(store.SOURCE_DRAFT_KEY)).toBeNull();
    expect(stubs.session.getItem(store.SOURCE_DRAFT_BASE_KEY)).toBe(current);
  });

  it("keeps a changed draft for this tab when the editor is cancelled", async () => {
    const store = await loadStore();
    store.startSourceEdit();
    store.setSourceDraft("kept after Escape");

    store.cancelSourceEdit();

    expect(store.getState().sourceEdit).toBe(false);
    expect(store.readStoredSourceDraft()?.draft).toBe("kept after Escape");
  });

  it("drops an unchanged draft from sessionStorage when the editor is cancelled", async () => {
    const store = await loadStore();
    store.startSourceEdit();

    store.cancelSourceEdit();

    expect(stubs.session.getItem(store.SOURCE_DRAFT_KEY)).toBeNull();
    expect(stubs.session.getItem(store.SOURCE_DRAFT_BASE_KEY)).toBeNull();
  });
});

describe("draft writes per keystroke (W-COR-1 cost)", () => {
  /** Opens a document of about 190 KB in the store. Returns the document text as the store serializes it. */
  async function openLargeDocument(store: Store): Promise<string> {
    let text = "";
    for (let section = 1; text.length < 190_000; section += 1) {
      text += `## Section ${section}\n\n`;
      for (let i = 0; i < 6; i += 1) {
        text += `The system keeps request ${section}-${i} for thirty days and reports latency under ${40 + i} ms.\n\n`;
      }
    }
    await store.openMarkdownFile(new File([text.slice(0, 190_000)], "large.md", { type: "text/markdown" }));
    return serializeTree(store.getState().wb.history.present);
  }

  it("stores the base once when the editor opens, and writes only the draft on each keystroke", async () => {
    const store = await loadStore();
    const base = await openLargeDocument(store);
    store.startSourceEdit();
    expect(stubs.session.getItem(store.SOURCE_DRAFT_BASE_KEY)).toBe(base);

    const setItem = vi.spyOn(stubs.session, "setItem");
    let draft = store.getState().sourceDraft;
    const expected: string[] = [];
    const written: string[] = [];
    for (let keystroke = 0; keystroke < 3; keystroke += 1) {
      draft += "x";
      expected.push(draft);
      setItem.mockClear();
      store.setSourceDraft(draft);
      expect(setItem).toHaveBeenCalledTimes(1);
      const [key, value] = setItem.mock.calls[0] ?? [];
      expect(key).toBe(store.SOURCE_DRAFT_KEY);
      written.push(value ?? "");
    }

    expect(written).toEqual(expected);
    expect(stubs.session.getItem(store.SOURCE_DRAFT_BASE_KEY)).toBe(base);
  });

  it("does not write the base again when a restored draft is opened", async () => {
    const store = await loadStore();
    const base = await openLargeDocument(store);
    storeDraft(store, base, `${base}\nA draft.`);

    const setItem = vi.spyOn(stubs.session, "setItem");
    store.startSourceEdit();

    expect(setItem.mock.calls.some(([key]) => key === store.SOURCE_DRAFT_BASE_KEY)).toBe(false);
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
    expect(stubs.session.getItem(store.SOURCE_DRAFT_BASE_KEY)).toBeNull();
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

describe("stored source draft after a new document loads (W-COR-1, edge case)", () => {
  it("Doc.Load clears a stored draft, so Edit.Source cannot restore the old document's text", async () => {
    const store = await loadStore();
    const previous = serializeTree(store.getState().wb.history.present);
    storeDraft(store, previous, "# Draft of the previous document\n");

    await store.dispatchLine("Doc.Load(brief)");
    expect(stubs.session.getItem(store.SOURCE_DRAFT_KEY)).toBeNull();
    expect(stubs.session.getItem(store.SOURCE_DRAFT_BASE_KEY)).toBeNull();

    store.startSourceEdit();
    expect(store.getState().sourceDraft).not.toBe("# Draft of the previous document\n");
    expect(store.getState().wb.log.some((entry) => entry.body === "Restored your unsaved source draft.")).toBe(false);
  });

  it("Doc.Open clears a stored draft when the file replaces the document", async () => {
    const store = await loadStore();
    const previous = serializeTree(store.getState().wb.history.present);
    storeDraft(store, previous, "# Draft of the previous document\n");
    const file = new File(["# Opened file\n\nSome text.\n"], "opened.md", { type: "text/markdown" });

    await store.openMarkdownFile(file);

    expect(stubs.session.getItem(store.SOURCE_DRAFT_KEY)).toBeNull();
    expect(stubs.session.getItem(store.SOURCE_DRAFT_BASE_KEY)).toBeNull();
    expect(store.getState().wb.history.present.indexByCoord["§1"]).toBeDefined();
  });

  it("keeps a stored draft when Doc.Load names the document already loaded, because nothing changed", async () => {
    const store = await loadStore();
    const current = serializeTree(store.getState().wb.history.present);
    storeDraft(store, current, "# Draft for the current document\n");

    await store.dispatchLine("Doc.Load(rfc)");

    expect(store.getState().wb.log.at(-1)?.body).toContain("already loaded");
    expect(store.readStoredSourceDraft()?.draft).toBe("# Draft for the current document\n");
  });

  it("does not restore a draft written for document B after System.Undo returns to document A", async () => {
    const store = await loadStore();
    const original = serializeTree(store.getState().wb.history.present);
    await store.dispatchLine("Doc.Load(brief)");
    const brief = serializeTree(store.getState().wb.history.present);
    expect(brief).not.toBe(original);

    store.startSourceEdit();
    store.setSourceDraft("# Draft written for the brief\n");
    store.cancelSourceEdit();
    expect(store.readStoredSourceDraft()?.base).toBe(brief);

    await store.dispatchLine("System.Undo");
    expect(serializeTree(store.getState().wb.history.present)).toBe(original);

    store.startSourceEdit();
    expect(store.getState().sourceDraft).toBe(original);
    expect(store.getState().wb.log.some((entry) => entry.body === "Restored your unsaved source draft.")).toBe(false);
    expect(stubs.session.getItem(store.SOURCE_DRAFT_KEY)).toBeNull();
  });
});
