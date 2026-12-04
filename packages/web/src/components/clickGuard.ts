/**
 * True for the second and later clicks of a multi-click. A double-click sends two click events, and the second one
 * carries detail 2. A control that runs a command ignores that event, so one double-click runs the command once.
 * Keyboard activation reports detail 0, and a single mouse click reports detail 1, so both still run.
 */
export function isRepeatClick(detail: number): boolean {
  return detail > 1;
}

/**
 * The value a toggle moves to on a click. A repeated click of a double-click keeps the value the first click set, so a
 * double-click on Pin or Edit pad changes the state once, not twice.
 */
export function nextToggle(current: boolean, detail: number): boolean {
  return isRepeatClick(detail) ? current : !current;
}

/**
 * True when a click runs its command as a Ctrl- or Cmd-click: the modifier is held and the click is not a repeat of a
 * double-click.
 */
export function runsOnModifiedClick(click: { detail: number; ctrlKey: boolean; metaKey: boolean }): boolean {
  return (click.ctrlKey || click.metaKey) && !isRepeatClick(click.detail);
}
