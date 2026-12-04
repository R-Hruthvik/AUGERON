/** Paragraphs fold out for this long before a new view replaces them. Matches --dur-slow in styles/tokens.css. */
export const FOLD_MS = 280;

/** True when the user asked the OS to reduce motion. Every JS-driven animation checks this first. */
export function prefersReducedMotion(): boolean {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}
