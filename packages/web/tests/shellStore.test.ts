import { describe, expect, it } from "vitest";
import { INITIAL_SHELL, reduceShell, unreadCount, type ShellState } from "../src/state/shellStore";

const closed: ShellState = INITIAL_SHELL;

describe("shell drawer reducer", () => {
  it("starts closed, unpinned, with nothing seen", () => {
    expect(INITIAL_SHELL).toEqual({ drawer: "closed", pinned: false, seenLogLength: 0 });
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

  it("records the log length on markChronicleSeen", () => {
    const seen = reduceShell(closed, { type: "markChronicleSeen", logLength: 7 });
    expect(seen.seenLogLength).toBe(7);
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

describe("Chronicle unread count", () => {
  it("is zero while Chronicle is the open tab", () => {
    expect(unreadCount(12, 3, "chronicle")).toBe(0);
  });

  it("counts the lines added since Chronicle was last seen, for other drawer states", () => {
    expect(unreadCount(12, 3, "closed")).toBe(9);
    expect(unreadCount(12, 3, "grimoire")).toBe(9);
  });

  it("never goes negative when the log is shorter than the seen count", () => {
    expect(unreadCount(2, 5, "closed")).toBe(0);
  });
});
