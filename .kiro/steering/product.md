# Product Rules: Augeron

Apply these rules to all generated UI, copy, and code.

## 1. Zero-menu Oberon UX

- No icon toolbars, dropdown menus, sidebars with nested navigation, or blocking modal dialogs. The slide-over Grimoire and Chronicle drawer (section 5.4) is approved. It has no backdrop, no `aria-modal`, and no focus trap, so it does not block the workbench.
- Every action is a text command (`Module.Action` or `Module.Action(arg)`), a slash command in the command line (`/audit`, `/find text`, `/view u`), or a documented single-key shortcut.
- Commands run by middle-click (button `1`) or Ctrl/Cmd-click on a token. The command line runs on Enter. Ctrl/Cmd+Enter in System.Tool runs the line at the cursor. A command acts on the active selection, or on the whole document when nothing is selected.
- A plain click does not run a command, except on the surfaces listed in section 1a. On other tokens it shows a hint.
- Layout is two tracks. Left is the NLS Document Track. Right is the command line, then `System.Tool` (editable command pad), then `System.Log` (append-only output).
- Single-key shortcuts work anywhere outside a text field. `a`, `h`, `f`, `u`, and `r` run `View.Spec` with that code. `/` moves the cursor to the command line, which may show a keyboard-accessible suggestion list (section 5.2). Escape closes an open drawer first (section 5.4). With the drawer closed, Escape clears the selection.
- Do not add a settings panel, a file menu, or a confirmation modal. For destructive intent, use `System.Undo` instead of a confirmation dialog.
- One allowed exception: the entry page (`ThresholdVeil`) covers the workbench once per browser session. It closes on Enter, Escape, or its button, and `System.Veil` brings it back. It is a threshold, not a confirmation step, and no command depends on it. While it is up, the workbench is `inert`. The veil uses `aria-modal="true"` because it holds focus. Do not add any other overlay that blocks the workbench. In halloween mode the veil button shows the label `Exhume.Workbench` as plain text. That name is an existing web-only token that closes the veil, the same action as Enter, Escape, and the button (section 5.5). It adds no new command.

### 1a. Plain-click surfaces

A plain click runs a command only on these surfaces. Everywhere else, a plain click on a token shows a hint, and Ctrl/Cmd-click or middle-click runs it.

- Status line: the view chips (`View.Spec`), the theme chips (`View.Theme`), `System.Undo`, `System.Redo`, and `System.Veil`.
- Document header: `Doc.Open`, `Edit.Source`, and `Edit.Done`.
- Document empty states: `Doc.Open`, `Doc.Load(rfc)`, `Doc.Load(brief)`, `Doc.Load(prd)`, and `View.Spec(a)`.
- Paragraph review marks: `Review.Mark(§x)` and `Review.Clear(§x)`.
- Entry page: the `Doc.Load` specimen buttons.
- System.Log empty-state hint: `Spec.Audit`.
- System.Tool on a touch screen: a tap runs the pad line.
- Header controls: the `System.Veil` sigil, the specimen loaders (`Doc.Load(rfc)`, `Doc.Load(brief)`, `Doc.Load(prd)`, `Doc.Open`, and `Edit.Source`), `Audio.On` and `Audio.Off`, and the theme chips (`View.Theme`). The Grimoire and Chronicle toggles open or close the drawer and run no command.
- Lantern Ridge lanterns: a plain click selects the section and scrolls the sheet to it. When the current view or Brief mode does not draw that section, the click runs `View.Spec(a)` first (section 5.7).
- Ritual Dock runes and buttons: `View.Spec(a)`, `View.Spec(h)`, `View.Spec(f)`, `View.Spec(u)`, `View.Spec(r)`, `View.Brief(2)`, `Spec.Audit`, and `System.Undo`. The scope clear control clears the selection.
- Pinned rail: every command token in the Pinned rail above the Scriptorium pad (`Doc.Open`, `System.Export`, `Spec.Audit`, and the rest of `PINNED` in `pinnedCommands.ts`). Plain text tokens, no icons.
- Split-view Jump: the `Jump to` control in the split pane runs the same jump as a lantern.
- Rendered System.Tool command tokens: a plain click on a command in the pad's rendered view runs it. A click on blank space in the pad opens the raw editor instead.

The pane splitters (document and command desk, pad and echoes) are drag handles, not menus or dialogs. They change layout only, take arrow keys, and reset on double-click.

A plain click on a `§` coordinate opens the split pane. A plain click on a paragraph selects it.

## 2. No retro CRT skins

- No scanlines, screen curvature, green or amber phosphor text, bezels, or 1980s OS chrome. Glow and flicker are not allowed in `light` or `dark`. In `halloween` mode they are allowed only for the atmosphere in section 5.3. Halloween command ink (pumpkin ember) and brass headings are palette colours, not a phosphor effect. Prose stays moon-ivory.
- Typography is crisp, modern, Swiss editorial. Use a high-contrast sans or serif pair with a clear type scale.
- Visual style must come from layout and type. Decorative effects are out of scope, except the halloween atmosphere in section 5.3.

## 3. Non-destructive NLS View-Specs

- View-Specs (`a`, `h`, `f`, `u`, `r`), `View.Level(n)`, and `View.Brief(n)` are pure projections over the `DocumentTree`.
- A View-Spec never mutates `DocNode.rawText`, never drops a node from the tree, and never changes `indexByCoord`.
- `View.Spec(a)` restores the full view, and it clears any `View.Level` clip. The document text is unchanged, so switching back to `a` restores the original document byte for byte. This is property INV-1.
- Only commands that declare "Mutates tree: Yes" in the catalog may change document text. Those commands must push a history snapshot (REQ-5.3). The current list is `Spec.Tighten`, `Outline.Promote`, `Outline.Demote`, `Outline.Move`, `Doc.InjectFlaw`, `System.Undo`, and `System.Redo`. The browser-only list is `Doc.Load`, `Doc.Open`, and `Edit.Done`.

## 4. Scope guardrails

- No cloud accounts and no server-side database. The browser keeps the document, the command pad, and the settings in `localStorage` and IndexedDB. No multi-user real-time collaboration.
- Every core command works offline without an API key. An LLM is an optional enhancement only. The optional AI calls, `AI.Config` (OpenAI-compatible API) and `AI.Nli` (model download from Hugging Face), are opt-in.
- The Halloween atmosphere, the entry veil, and every Halloween effect load no external URL, font, image, or script, and make no network call. They run offline.

## 5. Haunted Crypt Scriptorium (approved architecture)

This section records the approved design of the workbench shell. Where an earlier section conflicts with it, this section wins, and section 5.6 lists those conflicts.

### 5.1 Plain-click execution

Section 1a is the list of plain-click surfaces. This design permits a plain click to run a command on the header controls, the specimen loaders, Lantern Ridge, the Ritual Dock runes and buttons, the Jump to control in the split pane, and rendered System.Tool command tokens. Every other token still shows a hint on a plain click.

### 5.2 Command input

The `/` command input may show a keyboard-accessible suggestion list of up to five command names. ArrowUp and ArrowDown move the highlight. Tab fills the field with the highlighted name without running it. Enter runs the typed text, never the highlighted name. Escape clears the field. A click on a suggestion fills the field and does not run it. An unknown slash name lists the closest names as clickable text, and a click on one fills the field.

### 5.3 Halloween atmosphere (halloween mode only)

These effects appear only when `data-theme` is `halloween`. The atmosphere layer is not mounted in `light` or `dark`, and every effect below is off in both.

- Canvas layer: ground mist in the bottom quarter of the viewport, and rising ember sparks in the open left and right margins. Faint bat or moth silhouettes cross the upper margins. None of them is drawn over the reading sheet.
- Cursor-tracked lantern glow: a warm light pool follows the pointer. It lights faint gothic arch and thorn flourishes, and the runes `1968 NLS §` and `1987 OBERON`, in the open margins.
- Inset obsidian vignette: a dark edge shadow framing the viewport. The reading sheet and its prose stay sharp, with moon-ivory text on the sheet colour.
- Crimson suture threads: a taut crimson Bezier thread in the left margin of the sheet links the two paragraphs of each `CONTRADICTION` flag that names a related coordinate. Hovering either paragraph pulses the thread and highlights both paragraphs.
- Crimson wax seals and fractured-glass hairlines on `CONTRADICTION` and `BROKEN_REF` callout cards. The callout text keeps at least 4.5:1 contrast.
- Audit sweep: `Spec.Audit` draws a 420 ms crimson-ember light bar from top to bottom across the sheet. `Doc.InjectFlaw` draws a 220 ms crimson edge pulse.
- Backdrop blur on the Ritual Dock and on the drawer.

Each effect is disabled in `light` and `dark`. Under `prefers-reduced-motion: reduce`, each effect is turned off or shown as a static frame. Canvas animation pauses while `document.hidden` is true.

### 5.4 Drawer and theme switch

The Grimoire and Chronicle drawer is a full-height slide-over on the right side of the stage. Grimoire shows System.Tool, and Chronicle shows System.Log. The drawer has no backdrop and no focus trap. Its tabs move with the arrow keys.

Escape, the close button, and the header toggle that opened the drawer close an unpinned drawer. Escape also closes a pinned drawer. That is a recorded decision.

The theme switch offers three themes: `halloween` (the default), `light`, and `dark`. It is the set of `View.Theme` chips in the header.

### 5.5 Veil button label

`Exhume.Workbench` is an existing web-only token. It is listed with the other web-only tokens in the web layer, not in the core command registry, and running it closes the veil. In halloween mode, the entry veil button shows the same name as plain text. The veil does not pass that text through the token renderer, so the button is not a command token by itself. Its click runs the same veil-close action as Enter, Escape, and the other veil controls. The other themes keep the label `Open the workbench`. This design adds no new command.

### 5.6 Superseded rules

This section replaces the following earlier text.

- Section 1, overlay rule: the Grimoire and Chronicle drawer is approved. It is not a blocking overlay. The veil remains the only overlay that covers the workbench.
- Section 2, glow and flicker: allowed only in halloween mode, for the atmosphere in section 5.3, except the contradiction ring described in section 5.7. Scanlines, screen curvature, bezels, 1980s chrome, and phosphor text stay forbidden in every theme.
- Section 2, decorative effects: out of scope, except the halloween atmosphere in section 5.3.
- Section 1a, surface list: extended as listed in section 1a.

### 5.7 Known exceptions

A lantern for a section that the current view or Brief mode does not draw runs `View.Spec(a)` on a plain click, then selects that section. The Jump to control in the split pane behaves the same way.

The contradiction lantern in the Lantern Ridge draws a crimson ring that grows and fades out in a loop (`lantern-ring` in `index.css`). It is a non-glow indicator for a CONTRADICTION flag. It adds no blur, no shadow, and no strobe, so it is not the glow or flicker that section 2 forbids in `light` and `dark`. It runs in every theme, so light and dark look as they did before the halloween work. It is off under `prefers-reduced-motion: reduce`.
