import { useSyncExternalStore } from "react";
import type { LogEntry } from "@augeron/core";

/**
 * Presentation state of the workbench shell: which slide-over drawer is open, whether it is pinned, and how many
 * System.Log lines the reader has not seen yet. It is independent of useWorkbenchStore. The pinned choice lives for
 * this page session only, so nothing here reads or writes localStorage.
 */

export type DrawerTab = "grimoire" | "chronicle";
export type DrawerState = "closed" | DrawerTab;

export interface ShellState {
  drawer: DrawerState;
  pinned: boolean;
  /** System.Log lines added since the reader last had the Chronicle tab in view. Always zero while that tab is open. */
  unread: number;
}

export type ShellAction =
  | { type: "toggleDrawer"; tab: DrawerTab }
  | { type: "openDrawer"; tab: DrawerTab }
  | { type: "closeDrawer" }
  | { type: "setPinned"; pinned: boolean }
  | { type: "setUnread"; unread: number };

export const INITIAL_SHELL: ShellState = { drawer: "closed", pinned: false, unread: 0 };

/** Sets the drawer. Opening Chronicle reads every line, so the unread count clears with it. */
function withDrawer(state: ShellState, drawer: DrawerState): ShellState {
  if (state.drawer === drawer) return state;
  if (drawer === "chronicle") return { ...state, drawer, unread: 0 };
  return { ...state, drawer };
}

/** The next shell state for an action. Pure: the input is never changed. */
export function reduceShell(state: ShellState, action: ShellAction): ShellState {
  switch (action.type) {
    case "toggleDrawer":
      // The tab that is already open closes. Any other tab, or a closed drawer, opens on that tab.
      return withDrawer(state, state.drawer === action.tab ? "closed" : action.tab);
    case "openDrawer":
      return withDrawer(state, action.tab);
    case "closeDrawer":
      return withDrawer(state, "closed");
    case "setPinned":
      return state.pinned === action.pinned ? state : { ...state, pinned: action.pinned };
    case "setUnread": {
      // Lines that arrive while Chronicle is in view are read the moment they appear.
      const unread = state.drawer === "chronicle" ? 0 : Math.max(0, action.unread);
      return unread === state.unread ? state : { ...state, unread };
    }
  }
}

/**
 * The unread count after System.Log changed from `previous` to `next`. Entries are compared by identity. The log keeps
 * the same entry objects when it is capped, so the last entry the reader saw is still in the log after each append.
 * Lines after that entry are new, and they add to the count, even when the log sits at its cap.
 * If that entry is gone (System.ClearLog, or any reset), the count is zero. An empty previous log has no entry to
 * compare against, so its count is zero too. On first load the welcome entry is the baseline, so the count starts at 0.
 */
export function advanceUnread(previous: readonly LogEntry[], next: readonly LogEntry[], unread: number): number {
  const last = previous[previous.length - 1];
  if (last === undefined) return 0;
  const index = next.lastIndexOf(last);
  if (index === -1) return 0;
  return unread + (next.length - 1 - index);
}

let shell: ShellState = INITIAL_SHELL;
const listeners = new Set<() => void>();

export function getShell(): ShellState {
  return shell;
}

/** Applies an action to the shell and tells subscribers, unless the action changes nothing. */
export function shellAction(action: ShellAction): void {
  const next = reduceShell(shell, action);
  if (next === shell) return;
  shell = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Reads one part of the shell state. Selectors return primitives, so the snapshot stays stable between renders. */
export function useShell<T>(selector: (s: ShellState) => T): T {
  return useSyncExternalStore(subscribe, () => selector(shell));
}
