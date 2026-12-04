/**
 * Pane sizes the reader drags with the cursor. Pure maths plus one localStorage key, so it is easy to test.
 * `main` is the share of the width the document column takes, in percent. `pad` is the share of the command
 * column's height the Scriptorium pad takes, in percent. The pointer only changes how the view is laid out.
 */
export interface PaneSizes {
  main: number;
  pad: number;
}

export const PANE_KEY = "augeron.panes.v1";
export const DEFAULT_PANES: PaneSizes = { main: 62, pad: 63.5 };
export const MAIN_RANGE = { min: 40, max: 78 } as const;
export const PAD_RANGE = { min: 20, max: 82 } as const;
/** Keyboard step in percent. Shift multiplies it by 4. */
export const KEY_STEP = 2;

export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

/** The document-column share for a pointer at `x`, inside a container that starts at `left` and is `width` wide. */
export function mainFromPointer(x: number, left: number, width: number): number {
  if (width <= 0) return DEFAULT_PANES.main;
  return clamp(((x - left) / width) * 100, MAIN_RANGE.min, MAIN_RANGE.max);
}

/** The pad share for a pointer at `y`, inside a column that starts at `top`, is `height` tall, with `offset` above the pad. */
export function padFromPointer(y: number, top: number, height: number, offset: number): number {
  if (height <= 0) return DEFAULT_PANES.pad;
  return clamp(((y - top - offset) / height) * 100, PAD_RANGE.min, PAD_RANGE.max);
}

export function loadPanes(storage: Pick<Storage, "getItem"> | undefined): PaneSizes {
  try {
    const raw = storage?.getItem(PANE_KEY);
    if (!raw) return DEFAULT_PANES;
    const data = JSON.parse(raw) as Partial<PaneSizes>;
    return {
      main: clamp(Number(data.main), MAIN_RANGE.min, MAIN_RANGE.max),
      pad: clamp(Number(data.pad), PAD_RANGE.min, PAD_RANGE.max),
    };
  } catch {
    return DEFAULT_PANES;
  }
}

export function savePanes(storage: Pick<Storage, "setItem"> | undefined, sizes: PaneSizes): void {
  try {
    storage?.setItem(PANE_KEY, JSON.stringify(sizes));
  } catch {
    // A full or blocked store only means the sizes are not remembered.
  }
}
