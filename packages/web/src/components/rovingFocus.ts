/**
 * The index a roving-focus key moves to, for a row of `count` controls where `current` has focus. ArrowLeft and
 * ArrowRight step one control in the row and stop at the ends, so focus does not wrap. Home and End go to the first and
 * last. Returns null for a key that does not move focus, or when the row is empty.
 */
export function rovingTarget(key: string, current: number, count: number): number | null {
  if (count <= 0) return null;
  const last = count - 1;
  const at = Math.min(Math.max(current, 0), last);
  switch (key) {
    case "ArrowLeft":
      return Math.max(at - 1, 0);
    case "ArrowRight":
      return Math.min(at + 1, last);
    case "Home":
      return 0;
    case "End":
      return last;
    default:
      return null;
  }
}
