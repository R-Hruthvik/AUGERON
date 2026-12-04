/**
 * The pinned command list. One row per pin. This is the only place to edit to pin a command: add a row and it
 * appears in the Pinned rail, in plain text, in this order. Run by plain click, middle-click, or Ctrl/Cmd-click.
 *
 * `tier: "primary"` draws the ember-underlined, brighter style for the commands a reader uses most.
 * `id` is the stable Module.Action. `toggle` swaps the line with the state, so one pin can carry a pair.
 * A test checks that every pin names a command that can run, so a typo cannot ship.
 */
export interface Pin {
  readonly id: string;
  readonly line: string;
  readonly hint: string;
  readonly tier: "primary" | "normal";
  /** Optional line shown instead of `line` while the toggle state is on. */
  readonly toggle?: { readonly when: "sound" | "light"; readonly line: string };
}

export const PINNED: readonly Pin[] = [
  { id: "Doc.Open", line: "Doc.Open", hint: "open a Markdown file from your computer", tier: "primary" },
  { id: "System.Export", line: "System.Export", hint: "export the audited Markdown copy", tier: "primary" },
  { id: "Spec.Audit", line: "Spec.Audit", hint: "flag contradictions, broken references, vague claims", tier: "primary" },
  { id: "Edit.Source", line: "Edit.Source", hint: "edit the raw Markdown", tier: "normal" },
  { id: "Spec.Tighten", line: "Spec.Tighten", hint: "strip filler phrases", tier: "normal" },
  { id: "Cite.Verify", line: "Cite.Verify", hint: "check § references and citations", tier: "normal" },
  { id: "Doc.Stats", line: "Doc.Stats", hint: "count headings, paragraphs, words, flags", tier: "normal" },
  { id: "System.Undo", line: "System.Undo", hint: "restore the previous snapshot", tier: "normal" },
  { id: "System.Redo", line: "System.Redo", hint: "reapply the last undone snapshot", tier: "normal" },
];

/** The line a pin runs now. */
export function pinnedLine(pin: Pin, state: { soundEnabled: boolean; light: boolean }): string {
  if (pin.toggle === undefined) return pin.line;
  const on = pin.toggle.when === "sound" ? state.soundEnabled : state.light;
  return on ? pin.toggle.line : pin.line;
}
