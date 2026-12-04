# Augeron Web UI Design Specification (`packages/web`)

This file describes the web UI on `master`. The code is the source of truth. Where this file and the code disagree, fix this file. Sections 1.2, 1.3, 1.4, and 3 were checked against `packages/web/src`. Section 7 lists what was not checked.

## 1. Visual System

### 1.1 Principles

- Style comes from layout and type. The UI has no CRT skin: no scanlines, curvature, glow, flicker, phosphor colour, or bezels (`product.md` rule 2).
- The look is a drafting sheet. Hairline grid, registration marks, and a redline for anything that needs attention.
- Two signal colours only: ink (a command you can run or follow) and redline (look here: a flag, a broken reference, an error).
- Surfaces are square. The sheet has no radius. Chips use a 2px radius.

### 1.2 Themes

The theme is set by a `data-theme` attribute on `<html>`. `packages/web/src/theme.ts` owns the list, `THEMES = ["light", "dark", "halloween"]`.

| Theme | Palette in `index.css` |
| --- | --- |
| `halloween` (default) | Moonlit palette: the `.umbra-app` rule. The root also gets `data-mood="halloween"`, which turns on the Halloween styling. |
| `dark` | Same moonlit palette as `halloween`. `App.tsx` writes `data-theme="dark"` for both. |
| `light` | Daylight palette: the `.umbra-app[data-theme='light']` override. |

- Switch with `View.Theme(light)`, `View.Theme(dark)`, or `View.Theme(halloween)`. The theme toggle in `App.tsx` dispatches these same commands.
- The choice is saved in `localStorage` under `augeron.theme`. `index.html` applies it before first paint. A missing or invalid saved value falls back to `halloween`.
- Theme changes run a command. There is no settings panel.

### 1.3 Colour Tokens

The tokens are CSS custom properties set on the `.umbra-app` root in `packages/web/src/index.css`: the moonlit set at line 75, and the daylight override at line 102. There is no `packages/web/src/styles/tokens.css`. That file was removed in `05cbdd5`.

| Token | Moonlit (`halloween`, `dark`) | Daylight (`light`) |
| --- | --- | --- |
| `--bg` | `#07080d` | `#e9e3d6` |
| `--paper` | `#0b0d12` | `#f1ebdf` |
| `--desk` | `#0c0e14` | `#e9e3d8` |
| `--ink` | `#ebe6dc` | `#2b2520` |
| `--prose` | `#ded9cf` | `#3d362f` |
| `--muted` | `#b0afb9` | `#5f564d` |
| `--faint` | `#9b9aa6` | `#6c6257` |
| `--line` | `#c2bfce13` | `#5142321b` |
| `--line-strong` | `#c2bfce24` | `#51423233` |
| `--ember` | `#e3a57f` | `#8f4a28` |
| `--ember-bright` | `#f3bb96` | `#7a3816` |
| `--teal` | `#9cbfb6` | `#3f675d` |
| `--serif` | `'Cormorant Garamond', Georgia, serif` | same |
| `--mono` | `'IBM Plex Mono', monospace` | same |

No contrast check runs on these values (section 7).

### 1.4 Typography

- **Body:** `DM Sans`, set on `:root` in `index.css`.
- **Serif:** `Cormorant Garamond`, through `--serif`.
- **Mono:** `IBM Plex Mono`, through `--mono`.
- `packages/web/src/fonts.css` declares the `@font-face` rules, and `index.css` imports it. `packages/web/package.json` lists `@fontsource/ibm-plex-mono` and `@fontsource/ibm-plex-serif`.

## 2. Layout

Not re-checked against the current layout. See section 7.

The layout is one full-viewport column (`100dvh`): the status line on top, then two tracks.

- **Tracks.** A fixed grid of 5 parts to 3. There is no draggable splitter.
- **Document Track (left).** A header with the node count (`N nodes`), a scrolling document body, and a footer (`HiddenFooter`) that says what the current view hides. When a § reference is opened, a split pane (`CoordinateSplitPane`) appears below the document at roughly 3:1.
- **System Track (right).** Three parts from top to bottom:
  1. The command line (`CommandLine`), placeholder `Type / for commands`.
  2. System.Tool, the editable command pad. It takes at most 42% of the track height.
  3. System.Log, the append-only output. It takes the remaining height.
- **Status line.** Plain text and chips, left to right:
  - `Augeron`. Runs `System.Veil`.
  - The document title.
  - View chips `a`, `h`, `f`, `u`, `r`. A `brief` chip for `View.Brief`.
  - A `headings to level N` note while `View.Level` is active.
  - Focus: a § button for the focused node, or `none`.
  - Scope: `selection §x`, `selection, N paragraphs` with a `clear` action, or `whole document`.
  - Theme chips: `light`, `dark`, `halloween`.
  - History: `undo N` and `redo N`.
- **Narrow screens.** Under 1024px the two tracks stack, and the command line pins to the bottom.
- **Inert.** While the entry page is open, the status line and both tracks are `inert`. The entry page and the tooltip sit outside that region.
- **No menus.** There are no icon toolbars, dropdowns, sidebars, settings panels, or confirmation dialogs. The entry page is the one overlay allowed by `product.md` rule 1 (section 5.3).

## 3. Components

The files below are the tracked files in `packages/web/src`, with the names each one exports. The earlier version of this table listed components that are not in the tree. Those are `TrackLayout.tsx`, `StatusLine.tsx`, `ViewChip.tsx`, `NlsDocumentPane.tsx`, `BriefView.tsx`, `HiddenFooter.tsx`, `CoordinateSplitPane.tsx`, `MarkdownBlock.tsx`, `RedlineCallout.tsx`, `OberonTextRenderer.tsx`, `CommandToken.tsx`, `CommandLine.tsx`, `SystemToolPane.tsx`, `SystemLogPane.tsx`, `LogEntry.tsx`, `ThresholdVeil.tsx`, `ObsidianTooltip.tsx`, and `usePaneNudge.ts`. `OberonTextRenderer.tsx` and `CommandToken.tsx` were deleted in `05cbdd5`.

| File | Exports |
| --- | --- |
| `App.tsx` | `App` |
| `main.tsx` | Entry point. Calls `initTheme()` and renders `App`. |
| `theme.ts` | `THEMES`, `ThemeName`, `isThemeName`, `savedTheme`, `applyTheme`, `initTheme` |
| `components/Atmosphere.tsx` | `Atmosphere` |
| `components/CommandArc.tsx` | `Arc`, `CommandArcs` |
| `components/CommandDesk.tsx` | `CommandDesk` |
| `components/Engravings.tsx` | `Engravings`, `CompassRose` |
| `components/EntryGate.tsx` | `EntryGate` |
| `components/Manuscript.tsx` | `Manuscript` |
| `components/PaneSplitter.tsx` | `PaneSplitter` |
| `components/Workspace.tsx` | `Workspace` |
| `components/clickGuard.ts` | `isRepeatClick`, `nextToggle`, `isRepeatActivation`, `runsOnModifiedClick` |
| `components/lanternModel.ts` | `LanternTone`, `RIDGE`, `isDenseRidge`, `Lantern`, `flagsById`, `lanternsFor`, `visibleNodeIds`, `sheetVisibleIds`, `conflictParagraphCount` |
| `components/motion.ts` | `FOLD`, `prefersReducedMotion` |
| `components/passageModel.ts` | `VIEW`, `FilterLabel`, `FLAG`, `Passage`, `passagesFromProjection`, `passagesFromBrief`, `totalFlags`, `EchoKind`, `EchoStatus`, `EchoLine`, `EchoTally`, `Echo`, `echoOf` |
| `components/revealNode.ts` | `REVEAL`, `RevealTarget`, `RevealDeps`, `revealFailureText`, `noteRevealFailure` |
| `components/scrollToCoord.ts` | `indexOfCoord`, `scrollToCoord`, `focusCoordRow` |
| `state/useWorkbenchStore.ts` | `useWorkbench`, `dispatchLine`, `getState`, `openVeil`, `closeVeil`, and others |
| `state/slashCommands.ts` | `SLASH`, `ParseResult`, `closestSlashNames`, `nearestKnown`, `parseCommandLine` |
| `state/commandSuggestions.ts` | `SUGGESTION`, `commandCandidates`, `suggestCommands` |
| `state/pinnedCommands.ts` | `Pin`, `PINNED`, `pinnedLine` |
| `state/paneSizes.ts` | `PaneSizes`, `PANE`, `DEFAULT`, `MAIN`, `PAD`, `KEY`, `clamp`, `mainFromPointer`, `padFromPointer`, `loadPanes`, `savePanes` |
| `state/idbStore.ts` | `idbGet`, `idbSet` |
| `adapters/optionalLlmAdapter.ts` | `setLlmKey`, `isLlmConfigured`, `llmEndpoint`, `LlmReview`, `stripHtmlComments`, `buildReviewMessages`, `NliScorer`, `NliRun`, `setNliScorer`, `isNliReady` |
| `audio/soundscape.ts` | `Cue`, `setAudioEnabled`, `playCue` |

## 4. Interaction

Not re-checked against the current code. See section 7.

### 4.1 Keys

- `a`, `h`, `f`, `u`, `r`: switch the view (`View.Spec(key)`). These keys do nothing while the user types in a field, while Ctrl, Cmd, or Alt is held, or while the entry page is open.
- `/`: focus the command line.
- `Escape`: clear the selection.
- Command line: `Enter` runs the line. `Escape` clears it.
- System.Tool: `Escape` leaves the editor. `Ctrl/Cmd+Enter` runs the line at the cursor. Plain `Enter` adds a new line.
- Live token: `Enter` runs it.
- Log entry heading: `Enter` or `Space` expands it.
- Document node row: `Enter` or `Space` selects it.

### 4.2 Mouse

- **Middle-click or Ctrl/Cmd-click** runs a live token. Middle-click cancels the browser's auto-scroll.
- **Plain click** runs a token only where that token is marked to run on click: entry page specimens, empty-document prompts, `Edit.Source`, `Edit.Done`, and `Spec.Audit` in an empty log. Anywhere else, the pad or log shows a hint: `To run X, middle-click it or Ctrl/Cmd-click it.`
- **In the document,** a plain click selects that paragraph. Clicking the only selected paragraph clears the selection.
- **A § reference** opens that node in the split pane.
- **Ctrl/Cmd-click on a flag** runs `Link.Back` for that coordinate.

### 4.3 Selection and Scope

- Dragging across rows, or extending a selection with Shift+arrow keys, selects each row the text range touches. It never selects ancestor headings, because each row is tested on its own.
- The scope shows in the status line.
- `Spec.Tighten` and `Outline.ExtractTasks` act on the selection when one exists. Otherwise they act on the whole document.
- `Spec.Audit` and `Cite.Verify` always check the whole document.

### 4.4 Slash Commands

The command line expands slash names into canonical commands. The expansion is shown inline. The log always records the canonical command.

| Input | Expands to |
| --- | --- |
| `/audit`, `/ledger`, `/tighten` | `Spec.Audit`, `Spec.Ledger`, `Spec.Tighten` |
| `/undo`, `/redo` | `System.Undo`, `System.Redo` |
| `/brief [n]` | `View.Brief(n)`, with `n` defaulting to 2 |
| `/view a\|h\|f\|u\|r` | `View.Spec(x)` |
| `/find text` | `Find.Look(text)` |
| `/backlinks §x`, `/explain §x` | `Link.Back(§x)` |
| `/help [token]` | `Help.Show` or `Help.Show(token)` |

Names are case-insensitive. An unknown name logs `No command named /x.` and offers the three closest names as buttons. Choosing one replaces the input.

There is no popup autocomplete. That would be a menu, which the product rules forbid.

## 5. Motion, Sound, and the Entry Page

### 5.1 Motion

| Effect | Trigger | Duration |
| --- | --- | --- |
| Undo and redo fade | `System.Undo`, `System.Redo` | 160 ms |
| View change fold | `View.Spec`, `View.Level` | 280 ms |
| Flag drop-in | `Spec.Audit` | 530 ms each, 30 ms apart, at most 12 staggered |
| Leader line | `Spec.Audit` | 280 ms, starting at 180 ms |
| Section outline | Split pane opens | 1060 ms |
| Tooltip | Hover | 260 ms delay |

There is no pulse or beam overlay in `packages/web/src`. The name `PulseOverlay` appears only in this spec folder. Feedback comes from the log, the flags, and the leader lines.

### 5.2 Reduced Motion

Reduced motion works in two places:

- `index.css` has a `prefers-reduced-motion: reduce` block (line 2555).
- `prefersReducedMotion()` in `components/motion.ts` is exported. Its use is not checked here (section 7).

### 5.3 Entry Page

The entry page (`components/EntryGate.tsx`) covers the workbench once per browser session. Its state is kept in `sessionStorage` under `augeron.veil.seen`.

- **Load sequence:** about 2.4 seconds. Grid rules draw, a specimen paragraph appears, its § address stamps in, `/audit` types into a command line, and a redline callout lands.
- **Skip:** any key during the sequence jumps to the final frame.
- **Close:** after the sequence, `Enter`, `Escape`, or the "Open the workbench" button closes it. `Exhume.Workbench` closes it too.
- **Specimens:** three buttons run `Doc.Load(rfc)`, `Doc.Load(brief)`, and `Doc.Load(prd)`.
- **Reopen:** `System.Veil` or the status-line `Augeron` button reopens it.
- **Dialog semantics:** `role="dialog"` with `aria-modal="true"`. The workbench is `inert` behind it.

This entry page is the one allowed overlay in `product.md` §1.

### 5.4 Sound

- Sound is off by default. `Audio.On` and `Audio.Off` turn it on and off.
- A run plays at most one cue:
  - A bell after `Spec.Audit` or `Doc.InjectFlaw` finds a `[CONTRADICTION]`.
  - A chime after `Spec.Tighten`.
  - A whoosh after `View.Spec`.
- Sound cues play whether or not reduced motion is set. Reduced motion covers motion only.

## 6. Accessibility

Not re-checked against the current code. See section 7.

- The entry page has `role="dialog"`, `aria-modal="true"`, and a label and description. Focus moves to its button when it opens. The code has no focus trap. Focus stays out of the workbench because the workbench is `inert`.
- The focus ring is 4px wide at 50% of `--ink`, with a 1px offset.
- The command hint has `role="status"`. The log has `role="log"`. Pad errors have `role="alert"`. View chips use `aria-pressed`.
- Flags carry text labels. Colour is not the only signal.

## 7. Known Gaps

- `packages/web/tests` has 14 test files: `aiConfig`, `clickGuard`, `commandRace`, `commandSuggestions`, `lanternModel`, `nliGuard`, `optionalLlmAdapter`, `padDispatch.test.tsx`, `persistence`, `pinsAndSlash`, `revealNode`, `slashCommands`, `sourceDraft`, and `theme`. None tests the Oberon renderer, which is no longer in the tree. No test checks colour contrast or reduced motion.
- Sections 1.1, 2, 4, 5.1, 5.2, 5.4, and 6 were not re-checked, and section 5.3 was checked only for its component name and storage key. These sections describe the earlier drafting-sheet layout. Their component names (for example `StatusLine`, `CommandLine`, `ThresholdVeil`) do not match the tracked files in section 3, and their behaviour is unverified. Section 1.1 also names a `redline` signal colour, which no token in `index.css` defines.
- The type scale and line heights in section 1.4 were not re-checked.
