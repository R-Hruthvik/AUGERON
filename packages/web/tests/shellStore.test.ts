import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { LogEntry } from "@augeron/core";
import { INITIAL_SHELL, advanceUnread, reduceShell, type ShellState } from "../src/state/shellStore";
import { freshImport, installBrowserStubs, removeBrowserStubs, settle } from "./support/browser";

type Store = typeof import("../src/state/useWorkbenchStore");

const closed: ShellState = INITIAL_SHELL;

describe("shell drawer reducer", () => {
  it("starts closed, unpinned, with nothing unread", () => {
    expect(INITIAL_SHELL).toEqual({ drawer: "closed", pinned: false, unread: 0 });
  });

  it("opens Grimoire from closed on toggle", () => {
    const next = reduceShell(closed, { type: "toggleDrawer", tab: "grimoire" });
    expect(next.drawer).toBe("grimoire");
  });

  it("closes Grimoire when toggled again while it is open", () => {
    const open = reduceShell(closed, { type: "toggleDrawer", tab: "grimoire" });
    const again = reduceShell(open, { type: "toggleDrawer", tab: "grimoire" });
    expect(again.drawer).toBe("closed");
  });

  it("switches to Chronicle when Chronicle is toggled while Grimoire is open", () => {
    const open = reduceShell(closed, { type: "toggleDrawer", tab: "grimoire" });
    const switched = reduceShell(open, { type: "toggleDrawer", tab: "chronicle" });
    expect(switched.drawer).toBe("chronicle");
  });

  it("returns to closed on closeDrawer from any open tab", () => {
    const chronicle = reduceShell(closed, { type: "openDrawer", tab: "chronicle" });
    expect(reduceShell(chronicle, { type: "closeDrawer" }).drawer).toBe("closed");
  });

  it("keeps the pin and leaves the drawer alone on setPinned", () => {
    const open = reduceShell(closed, { type: "openDrawer", tab: "grimoire" });
    const pinned = reduceShell(open, { type: "setPinned", pinned: true });
    expect(pinned.pinned).toBe(true);
    expect(pinned.drawer).toBe("grimoire");
  });

  it("returns the same object when an action changes nothing", () => {
    expect(reduceShell(closed, { type: "closeDrawer" })).toBe(closed);
    expect(reduceShell(closed, { type: "setPinned", pinned: false })).toBe(closed);
  });

  it("does not change its input", () => {
    const before = { ...closed };
    reduceShell(closed, { type: "toggleDrawer", tab: "chronicle" });
    expect(closed).toEqual(before);
  });
});

describe("Chronicle unread count in the shell", () => {
  it("clears the count when Chronicle opens", () => {
    const counted: ShellState = { ...closed, unread: 4 };
    expect(reduceShell(counted, { type: "openDrawer", tab: "chronicle" }).unread).toBe(0);
    expect(reduceShell(counted, { type: "toggleDrawer", tab: "chronicle" }).unread).toBe(0);
  });

  it("keeps the count when Grimoire opens", () => {
    const counted: ShellState = { ...closed, unread: 4 };
    expect(reduceShell(counted, { type: "openDrawer", tab: "grimoire" }).unread).toBe(4);
  });

  it("stores a new count while the drawer is closed or on Grimoire", () => {
    expect(reduceShell(closed, { type: "setUnread", unread: 3 }).unread).toBe(3);
    const grimoire = reduceShell(closed, { type: "openDrawer", tab: "grimoire" });
    expect(reduceShell(grimoire, { type: "setUnread", unread: 2 }).unread).toBe(2);
  });

  it("stays at zero while Chronicle is in view, so new lines are read on arrival", () => {
    const chronicle = reduceShell(closed, { type: "openDrawer", tab: "chronicle" });
    expect(reduceShell(chronicle, { type: "setUnread", unread: 7 }).unread).toBe(0);
  });

  it("never stores a negative count", () => {
    expect(reduceShell(closed, { type: "setUnread", unread: -3 }).unread).toBe(0);
  });
});

/** Entries are compared by object identity, as the store's log is, so each test builds its own objects. */
function entry(n: number): LogEntry {
  return { title: `line ${n}`, body: "" };
}

describe("advanceUnread", () => {
  it("adds one for each line appended after the last entry the reader saw", () => {
    const first = [entry(0)];
    const a = entry(1);
    const b = entry(2);
    const next = [...first, a, b];
    expect(advanceUnread(first, [...first, a], 0)).toBe(1);
    expect(advanceUnread([...first, a], next, 1)).toBe(2);
  });

  it("adds nothing when the log has not changed", () => {
    const log = [entry(0), entry(1)];
    expect(advanceUnread(log, log, 3)).toBe(3);
  });

  it("still counts each new line once the log is at its cap", () => {
    // A capped log keeps the first entry and the newest entries after it. The last entry the reader saw stays in it.
    const first = entry(0);
    const kept = Array.from({ length: 199 }, (_, i) => entry(i + 1));
    const atCap = [first, ...kept];
    const appended = entry(500);
    const capped = [first, ...atCap.slice(-(199 - 1)), appended];

    expect(atCap).toHaveLength(200);
    expect(capped).toHaveLength(200);
    expect(advanceUnread(atCap, capped, 10)).toBe(11);
  });

  it("resets to zero when the reader's last entry is gone, as System.ClearLog does", () => {
    const before = [entry(0), entry(1), entry(2)];
    const cleared = [entry(9)];
    expect(advanceUnread(before, cleared, 5)).toBe(0);
  });

  it("starts at zero on first load, because the welcome entry is the baseline", () => {
    const welcome = [entry(0)];
    expect(advanceUnread(welcome, welcome, 0)).toBe(0);
  });

  it("returns zero when there was no previous entry to compare against", () => {
    expect(advanceUnread([], [entry(0), entry(1)], 4)).toBe(0);
  });
});

describe("advanceUnread against the real System.Log", () => {
  beforeEach(() => {
    installBrowserStubs();
  });

  afterEach(() => {
    removeBrowserStubs();
  });

  async function loadStore(): Promise<Store> {
    return freshImport(() => import("../src/state/useWorkbenchStore"));
  }

  it("counts every appended line, including the ones that arrive after the log is capped", async () => {
    const store = await loadStore();
    let prev = store.getState().wb.log;
    let unread = advanceUnread(prev, prev, 0);
    const appends = store.LOG_LIMIT + 5;

    for (let i = 0; i < appends; i += 1) {
      store.appendLog({ title: `line ${i}`, body: "" });
      const next = store.getState().wb.log;
      unread = advanceUnread(prev, next, unread);
      prev = next;
    }

    expect(prev).toHaveLength(store.LOG_LIMIT);
    expect(unread).toBe(appends);
  });

  it("resets to zero when System.ClearLog replaces the log, and then counts from there", async () => {
    const store = await loadStore();
    let prev = store.getState().wb.log;
    let unread = 0;
    for (let i = 0; i < 3; i += 1) {
      store.appendLog({ title: `line ${i}`, body: "" });
      const next = store.getState().wb.log;
      unread = advanceUnread(prev, next, unread);
      prev = next;
    }
    expect(unread).toBe(3);

    await store.dispatchLine("System.ClearLog");
    await settle();
    const cleared = store.getState().wb.log;
    unread = advanceUnread(prev, cleared, unread);
    prev = cleared;
    expect(unread).toBe(0);

    store.appendLog({ title: "after clear", body: "" });
    const after = store.getState().wb.log;
    unread = advanceUnread(prev, after, unread);
    expect(unread).toBe(1);
  });
});
