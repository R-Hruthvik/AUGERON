/** The gap kept between a tooltip and the edge of the viewport, in CSS pixels. */
export const TIP_MARGIN = 8;

/**
 * The horizontal centre for a tooltip, clamped so the whole tooltip stays inside the viewport with `margin` to spare on
 * each side. The tooltip is centred on its trigger by a translate(-50%), so this value is the centre, not the left edge.
 * A tooltip wider than the viewport allows has no position with both edges inside, so it stays centred.
 */
export function clampTipCenter(centerX: number, width: number, viewportWidth: number, margin: number = TIP_MARGIN): number {
  const half = Math.max(0, width) / 2;
  const low = margin + half;
  const high = viewportWidth - margin - half;
  if (low > high) return viewportWidth / 2;
  return Math.min(high, Math.max(low, centerX));
}
