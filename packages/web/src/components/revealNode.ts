import { dispatchLine, setSelection } from "../state/useWorkbenchStore";
import { scrollToCoord } from "./scrollToCoord";

/** Animation frames to wait for a paragraph to render after View.Spec(a) clears the view. Ten frames is about 170ms at 60Hz. */
export const REVEAL_FRAMES = 10;

function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

/**
 * Scrolls the sheet to a § paragraph and selects it. A paragraph that the view hides, or that Brief mode replaces with
 * excerpts, is not on the sheet, so View.Spec(a) runs first. It clears the view and the brief. The scroll then retries
 * for up to REVEAL_FRAMES frames, until the paragraph has rendered. Resolves true once the paragraph is selected.
 * A click on a visible paragraph scrolls and selects on the first attempt, with no wait.
 */
export async function revealNode(target: { id: string; coordinate: string; onSheet: boolean }): Promise<boolean> {
  if (!target.onSheet) await dispatchLine("View.Spec(a)");
  for (let frame = 0; frame <= REVEAL_FRAMES; frame += 1) {
    if (frame > 0) await nextFrame();
    if (scrollToCoord(target.coordinate)) {
      setSelection([target.id], "");
      return true;
    }
  }
  return false;
}
