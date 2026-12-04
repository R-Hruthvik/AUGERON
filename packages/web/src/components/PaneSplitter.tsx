import { useRef, type KeyboardEvent, type PointerEvent } from 'react';
import { KEY_STEP } from '../state/paneSizes';

interface PaneSplitterProps {
  orientation: 'vertical' | 'horizontal';
  label: string;
  /** Current size in percent, shown to assistive tech. */
  value: number;
  min: number;
  max: number;
  /** Turns a pointer position into a new size in percent. */
  fromPointer: (event: { clientX: number; clientY: number }) => number;
  onChange: (value: number) => void;
  onReset: () => void;
  className?: string;
}

/**
 * A drag handle between two panes. Drag with the cursor, press the arrow keys (Shift for bigger steps), or
 * double-click to reset. It is not a menu or a dialog, and it changes layout only, never the document.
 */
export function PaneSplitter({
  orientation,
  label,
  value,
  min,
  max,
  fromPointer,
  onChange,
  onReset,
  className = '',
}: PaneSplitterProps) {
  const dragging = useRef(false);
  // A vertical bar sits between side-by-side panes and moves along x. A horizontal bar moves along y.
  const grow = orientation === 'vertical' ? 'ArrowRight' : 'ArrowDown';
  const shrink = orientation === 'vertical' ? 'ArrowLeft' : 'ArrowUp';

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const step = KEY_STEP * (event.shiftKey ? 4 : 1);
    if (event.key === grow) onChange(Math.min(max, value + step));
    else if (event.key === shrink) onChange(Math.max(min, value - step));
    else if (event.key === 'Home') onReset();
    else return;
    event.preventDefault();
  }

  return (
    <div
      role="separator"
      aria-orientation={orientation}
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={Math.round(value)}
      tabIndex={0}
      title={`${label}. Drag, arrow keys, double-click to reset.`}
      className={`pane-splitter pane-splitter--${orientation} ${className}`}
      onPointerDown={(event: PointerEvent<HTMLDivElement>) => {
        if (event.button !== 0) return;
        dragging.current = true;
        event.currentTarget.setPointerCapture(event.pointerId);
        event.preventDefault();
      }}
      onPointerMove={(event) => {
        if (dragging.current) onChange(fromPointer(event));
      }}
      onPointerUp={(event) => {
        dragging.current = false;
        event.currentTarget.releasePointerCapture(event.pointerId);
      }}
      onPointerCancel={() => {
        dragging.current = false;
      }}
      onDoubleClick={onReset}
      onKeyDown={onKeyDown}
    />
  );
}
