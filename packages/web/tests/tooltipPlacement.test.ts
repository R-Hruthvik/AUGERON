import { describe, expect, it } from "vitest";
import { TIP_MARGIN, clampTipCenter } from "../src/components/tooltipPlacement";

/** The left and right edges of a tooltip of this width that is centred at `center`. */
const edges = (center: number, width: number) => ({ left: center - width / 2, right: center + width / 2 });

describe("clampTipCenter", () => {
  it("leaves a centre that already keeps the tooltip inside the viewport", () => {
    expect(clampTipCenter(200, 120, 390)).toBe(200);
  });

  it("moves a tooltip near the right edge back inside, with the margin to spare", () => {
    const center = clampTipCenter(380, 300, 390);
    const { right, left } = edges(center, 300);
    expect(right).toBeLessThanOrEqual(390 - TIP_MARGIN);
    expect(left).toBeGreaterThanOrEqual(TIP_MARGIN);
  });

  it("moves a tooltip near the left edge back inside, with the margin to spare", () => {
    const center = clampTipCenter(4, 300, 390);
    expect(edges(center, 300).left).toBe(TIP_MARGIN);
  });

  it("keeps every tooltip inside the viewport at 390px, for any trigger position", () => {
    for (const width of [60, 180, 300, 374]) {
      for (let x = 0; x <= 390; x += 13) {
        const { left, right } = edges(clampTipCenter(x, width, 390), width);
        expect(left).toBeGreaterThanOrEqual(TIP_MARGIN);
        expect(right).toBeLessThanOrEqual(390 - TIP_MARGIN);
      }
    }
  });

  it("stays centred on a trigger when the tooltip is wider than the viewport allows", () => {
    expect(clampTipCenter(100, 500, 390)).toBe(195);
  });

  it("treats an unmeasured tooltip (width 0) as a point, clamped to the viewport margins", () => {
    expect(clampTipCenter(0, 0, 390)).toBe(TIP_MARGIN);
    expect(clampTipCenter(400, 0, 390)).toBe(390 - TIP_MARGIN);
  });
});
