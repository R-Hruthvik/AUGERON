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
 * True for an auto-repeat keydown of Enter or Space. Holding either key repeats keydown. A focused button turns each
 * repeat into a click, and a row or command line runs its action on the keydown itself. Each of those must ignore the
 * repeats, so one held key acts once.
 */
export function isRepeatActivation(key: string, repeat: boolean): boolean {
  return repeat && (key === "Enter" || key === " ");
}

/**
 * True when a click runs its command as a Ctrl- or Cmd-click: the modifier is held and the click is not a repeat of a
 * double-click.
 */
export function runsOnModifiedClick(click: { detail: number; ctrlKey: boolean; metaKey: boolean }): boolean {
  return (click.ctrlKey || click.metaKey) && !isRepeatClick(click.detail);
}
