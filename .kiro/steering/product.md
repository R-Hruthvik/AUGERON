# Product Rules: Augeron

Apply these rules to all generated UI, copy, and code.

## 1. Zero-menu Oberon UX

- No icon toolbars, dropdown menus, sidebars with nested navigation, or blocking modal dialogs.
- Every action is a text command (`Module.Action` or `Module.Action(arg)`), a slash command in the command line (`/audit`, `/find text`, `/view u`), or a documented single-key shortcut.
- Commands run by middle-click (button `1`) or Ctrl/Cmd-click on a token. The command line runs on Enter. Ctrl/Cmd+Enter in System.Tool runs the line at the cursor. A command acts on the active selection, or on the whole document when nothing is selected.
- A plain click does not run a command, except on the surfaces listed in section 1a. On other tokens it shows a hint.
- Layout is two tracks. Left is the NLS Document Track. Right is the command line, then `System.Tool` (editable command pad), then `System.Log` (append-only output).
- Single-key shortcuts work anywhere outside a text field. `a`, `h`, `f`, `u`, and `r` run `View.Spec` with that code. `/` moves the cursor to the command line. Escape clears the selection.
- Do not add a settings panel, a file menu, or a confirmation modal. For destructive intent, use `System.Undo` instead of a confirmation dialog.
- One allowed exception: the entry page (`ThresholdVeil`) covers the workbench once per browser session. It closes on Enter, Escape, or its button, and `System.Veil` brings it back. It is a threshold, not a confirmation step, and no command depends on it. While it is up, the workbench is `inert`. The veil uses `aria-modal="true"` because it holds focus. Do not add any other overlay that blocks the workbench.

### 1a. Plain-click surfaces

A plain click runs a command only on these surfaces. Everywhere else, a plain click on a token shows a hint, and Ctrl/Cmd-click or middle-click runs it.

- Status line: the view chips (`View.Spec`), the theme chips (`View.Theme`), `System.Undo`, `System.Redo`, and `System.Veil`.
- Document header: `Doc.Open`, `Edit.Source`, and `Edit.Done`.
- Document empty states: `Doc.Open`, `Doc.Load(rfc)`, `Doc.Load(brief)`, `Doc.Load(prd)`, and `View.Spec(a)`.
- Paragraph review marks: `Review.Mark(§x)` and `Review.Clear(§x)`.
- Entry page: the `Doc.Load` specimen buttons.
- System.Log empty-state hint: `Spec.Audit`.
- System.Tool on a touch screen: a tap runs the pad line.

A plain click on a `§` coordinate opens the split pane. A plain click on a paragraph selects it.

## 2. No retro CRT skins

- No scanlines, screen curvature, glow, flicker, green or amber phosphor text, bezels, or 1980s OS chrome.
- Typography is crisp, modern, Swiss editorial. Use a high-contrast sans or serif pair with a clear type scale.
- Visual style must come from layout and type. Decorative effects are out of scope.

## 3. Non-destructive NLS View-Specs

- View-Specs (`a`, `h`, `f`, `u`, `r`), `View.Level(n)`, and `View.Brief(n)` are pure projections over the `DocumentTree`.
- A View-Spec never mutates `DocNode.rawText`, never drops a node from the tree, and never changes `indexByCoord`.
- `View.Spec(a)` restores the full view, and it clears any `View.Level` clip. The document text is unchanged, so switching back to `a` restores the original document byte for byte. This is property INV-1.
- Only commands that declare "Mutates tree: Yes" in the catalog may change document text. Those commands must push a history snapshot (REQ-5.3). The current list is `Spec.Tighten`, `Outline.Promote`, `Outline.Demote`, `Outline.Move`, `Doc.InjectFlaw`, `System.Undo`, and `System.Redo`. The browser-only list is `Doc.Load`, `Doc.Open`, and `Edit.Done`.

## 4. Scope guardrails

- No cloud accounts and no server-side database. The browser keeps the document, the command pad, and the settings in `localStorage` and IndexedDB. No multi-user real-time collaboration.
- Every core command works offline without an API key. An LLM is an optional enhancement only. The optional AI calls, `AI.Config` (OpenAI-compatible API) and `AI.Nli` (model download from Hugging Face), are opt-in.
