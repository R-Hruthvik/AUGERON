/**
 * True for the second and later clicks of a multi-click. A double-click sends two click events, and the second one
 * carries detail 2. A control that runs a command ignores that event, so one double-click runs the command once.
 * Keyboard activation reports detail 0, and a single mouse click reports detail 1, so both still run.
 */
export function isRepeatClick(detail: number): boolean {
  return detail > 1;
}
