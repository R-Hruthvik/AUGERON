import { useRef, useState, type JSX, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";
import { dispatchLine } from "../state/useWorkbenchStore";
import { MOD_KEY, isCoarsePointer } from "../platform";
import { isRepeatActivation, isRepeatClick } from "./clickGuard";

interface Props {
  /** Text shown in the document or pad, as written. */
  label: string;
  /** The Oberon line that runs. Equals the label for one token, or the whole chain for a pipeline. */
  command: string;
  commandId: string;
  /** True when the token runs a "->" chain. Shown with a longer underline. */
  chain?: boolean;
  /** When true, a plain click runs the command (System.Log and the Edit controls). Otherwise a plain click calls onPlainClick. */
  plainClickRuns: boolean;
  /**
   * When true, a plain tap runs the command on a touch or coarse pointer. Desktop plain clicks still only call
   * onPlainClick. System.Tool sets this, so a phone can run a pad line with one tap.
   */
  tapRuns?: boolean;
  sourceCoord?: string;
  onPlainClick?: (command: string) => void;
}

/**
 * A live Oberon command. States: rest (ink, dotted underline), hover and focus-visible (solid underline and a
 * 4px ring), running (the underline fills while the line executes). Middle-click and Ctrl/Cmd-click always run.
 * A plain click runs only when plainClickRuns is set, or when tapRuns is set and the pointer is touch.
 */
export function CommandToken({
  label,
  command,
  commandId,
  chain = false,
  plainClickRuns,
  tapRuns = false,
  sourceCoord,
  onPlainClick,
}: Props): JSX.Element {
  const [running, setRunning] = useState(false);
  // The pointer type of the latest press. A click event does not say which pointer made it.
  const pointerType = useRef("");

  const run = (): void => {
    setRunning(true);
    dispatchLine(command, { commandId, sourceCoord }).then(
      () => setRunning(false),
      () => setRunning(false),
    );
  };

  const onPointerDown = (event: PointerEvent<HTMLButtonElement>): void => {
    pointerType.current = event.pointerType;
  };
  const onMouseDown = (event: MouseEvent<HTMLButtonElement>): void => {
    if (event.button === 1) {
      // Block the browser's middle-click auto-scroll. A repeated press of a double-click does not run again.
      event.preventDefault();
      if (!isRepeatClick(event.detail)) run();
    }
  };
  const onAuxClick = (event: MouseEvent<HTMLButtonElement>): void => {
    if (event.button === 1) event.preventDefault();
  };
  const onClick = (event: MouseEvent<HTMLButtonElement>): void => {
    // The second click of a double-click carries detail 2. The command already ran on the first click.
    if (isRepeatClick(event.detail)) return;
    const tap = tapRuns && (pointerType.current === "touch" || isCoarsePointer());
    if (event.metaKey || event.ctrlKey || plainClickRuns || tap) {
      event.stopPropagation();
      run();
      return;
    }
    onPlainClick?.(command);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>): void => {
    // Enter runs with or without the plain-click rule. Preventing the default stops a second click event. A held Enter
    // repeats keydown, so only the first press runs the command.
    if (event.key === "Enter") {
      event.preventDefault();
      if (!isRepeatActivation(event.key, event.repeat)) run();
    }
  };

  const how = plainClickRuns ? "Click" : tapRuns && isCoarsePointer() ? "Tap" : `Middle-click or ${MOD_KEY}-click`;
  const tip = chain ? `${how} to run the chain ${command}` : `${how} to run ${command}`;
  const classes = ["cmd-token", chain ? "cmd-token--chain" : "", running ? "cmd-token--running" : ""]
    .filter((part) => part.length > 0)
    .join(" ");

  return (
    <button
      type="button"
      data-cmd-id={commandId}
      data-tip={tip}
      aria-label={running ? `${label}, running` : undefined}
      className={classes}
      onPointerDown={onPointerDown}
      onMouseDown={onMouseDown}
      onAuxClick={onAuxClick}
      onClick={onClick}
      onKeyDown={onKeyDown}
    >
      {label}
    </button>
  );
}
