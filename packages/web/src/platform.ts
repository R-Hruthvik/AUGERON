/**
 * The modifier key to name in hints. On Apple systems Ctrl-click is the secondary click and opens the
 * context menu, so hints there say Cmd. Both keys still run commands everywhere; only the wording changes.
 * MDN documents choosing the shortcut label this way as the one sound use of navigator.platform.
 */
function isApple(): boolean {
  if (typeof navigator === "undefined") return false;
  const platform = navigator.platform;
  return platform.startsWith("Mac") || platform === "iPhone" || platform === "iPad";
}

/** "Cmd" on Apple systems, "Ctrl" elsewhere. */
export const MOD_KEY: "Cmd" | "Ctrl" = isApple() ? "Cmd" : "Ctrl";

/** True when the primary pointer cannot hover, as on phones and most tablets. Desktop mice and trackpads return false. */
export function isCoarsePointer(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(hover: none)").matches;
}
