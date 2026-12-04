import { appendLog, dispatchLine, setSelection } from "../state/useWorkbenchStore";
import { scrollToCoord } from "./scrollToCoord";

/**
 * How long a reveal keeps retrying after View.Spec(a) clears the view. The sheet folds the outgoing paragraphs out for
 * FOLD_MS before the new view mounts, so the target is absent until that fold ends. The budget must outlast the fold.
 */
export const REVEAL_BUDGET_MS = 600;

/** A hard cap on retry frames. It ends the loop even when the clock does not move, so a reveal always returns. */
export const REVEAL_MAX_FRAMES = 240;

export interface RevealTarget {
  id: string;
  coordinate: string;
  /** False when the current view or Brief mode does not draw the paragraph, so View.Spec(a) must run first. */
  onSheet: boolean;
}

/** The side effects of a reveal. Tests replace them; the browser uses the defaults below. */
export interface RevealDeps {
  dispatch: (line: string) => Promise<void>;
  scroll: (coordinate: string) => boolean;
  select: (nodeId: string) => void;
  now: () => number;
  nextFrame: () => Promise<void>;
}

const BROWSER_DEPS: RevealDeps = {
  dispatch: (line) => dispatchLine(line),
  scroll: (coordinate) => scrollToCoord(coordinate),
  select: (nodeId) => setSelection([nodeId], ""),
  now: () => performance.now(),
  nextFrame: () => new Promise((resolve) => requestAnimationFrame(() => resolve())),
};

/**
 * Scrolls the sheet to a § paragraph and selects it. A paragraph that the view hides, or that Brief mode replaces with
 * excerpts, is not on the sheet, so View.Spec(a) runs first. It clears the view and the brief. The scroll is tried once
 * at once, then on each animation frame until REVEAL_BUDGET_MS has passed. A visible paragraph is found on the first
 * try, with no wait. Resolves true once the paragraph is selected, and false when the budget ends first. Rejects only
 * when the dispatch of View.Spec(a) rejects, so the caller can report it.
 */
export async function revealNode(target: RevealTarget, overrides: Partial<RevealDeps> = {}): Promise<boolean> {
  const deps: RevealDeps = { ...BROWSER_DEPS, ...overrides };
  if (!target.onSheet) await deps.dispatch("View.Spec(a)");
  const start = deps.now();
  if (deps.scroll(target.coordinate)) {
    deps.select(target.id);
    return true;
  }
  let frames = 0;
  while (deps.now() - start < REVEAL_BUDGET_MS && frames < REVEAL_MAX_FRAMES) {
    await deps.nextFrame();
    frames += 1;
    if (deps.scroll(target.coordinate)) {
      deps.select(target.id);
      return true;
    }
  }
  return false;
}

/**
 * The System.Log text for a reveal that did not reach the sheet. It states the result only. The reader has already
 * seen the View.Spec(a) advice from the tooltip, so the message does not repeat it.
 */
export function revealFailureText(coordinate: string): string {
  return `Could not show ${coordinate}: it is still not on the sheet.`;
}

/**
 * Logs a reveal that did not reach the sheet. The crypt header and the split pane have no hint line of their own, so the
 * System.Log is the place a failed Jump or lantern click is reported.
 */
export function noteRevealFailure(coordinate: string): void {
  appendLog({
    title: `Reveal ${coordinate}`,
    body: "",
    error: revealFailureText(coordinate),
  });
}
