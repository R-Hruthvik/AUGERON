import { useSyncExternalStore } from "react";

/**
 * Presentation state of the workbench shell: which slide-over drawer is open, whether it is pinned, and how much of
 * System.Log the reader has seen. It is independent of useWorkbenchStore. The pinned choice lives for this page
 * session only, so nothing here reads or writes localStorage.
 */

export type DrawerTab = "grimoire" | "chronicle";
export type DrawerState = "closed" | DrawerTab;

export interface ShellState {
  drawer: DrawerState;
  pinned: boolean;
  /** System.Log length when the reader last had the Chronicle tab in view. */
  seenLogLength: number;
}

export type ShellAction =
  | { type: "toggleDrawer"; tab: DrawerTab }
  | { type: "openDrawer"; tab: DrawerTab }
  | { type: "closeDrawer" }
  | { type: "setPinned"; pinned: boolean }
  | { type: "markChronicleSeen"; logLength: number };

export const INITIAL_SHELL: ShellState = { drawer: "closed", pinned: false, seenLogLength: 0 };

/** The next shell state for an action. Pure: the input is never changed. */
export function reduceShell(state: ShellState, action: ShellAction): ShellState {
  switch (action.type) {
    case "toggleDrawer":
      // The tab that is already open closes. Any other tab, or a closed drawer, opens on that tab.
      return { ...state, drawer: state.drawer === action.tab ? "closed" : action.tab };
    case "openDrawer":
      return state.drawer === action.tab ? state : { ...state, drawer: action.tab };
    case "closeDrawer":
      return state.drawer === "closed" ? state : { ...state, drawer: "closed" };
    case "setPinned":
      return state.pinned === action.pinned ? state : { ...state, pinned: action.pinned };
    case "markChronicleSeen":
      return state.seenLogLength === action.logLength ? state : { ...state, seenLogLength: action.logLength };
  }
}

/**
 * The Chronicle badge count. It is zero while the Chronicle tab is in view, because the reader is looking at it.
 * Otherwise it counts the log lines added since the tab was last in view.
 */
export function unreadCount(logLength: number, seenLogLength: number, drawer: DrawerState): number {
  if (drawer === "chronicle") return 0;
  return Math.max(0, logLength - seenLogLength);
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
