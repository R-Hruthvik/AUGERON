<p align="center">
  <img src="packages/web/public/brand/augeron-seal-512.png" alt="Augeron seal" width="160" />
</p>

# Augeron

Augeron resurrects Engelbart's 1968 NLS View-Specs and Wirth's 1987 Oberon text-as-command as a deterministic, offline auditor for bloated AI-generated Markdown specs.

**Live demo:** [Live Demo URL] · **Demo video:** [YouTube Demo Video]

1,209 tests across 5 workspaces · 8 fast-check property invariants · MIT

<!-- Hero screenshot of the workbench UI goes here once captured, for example:
<p align="center"><img src="packages/web/public/brand/workbench-hero.png" alt="Augeron workbench" width="900" /></p>
-->

A dense spec in a flat editor hides its structure, its contradictions, and its broken links. Two paragraphs can disagree on a retention period, or a `§` reference can point at a section that was renamed. Augeron parses the spec into numbered sections and paragraphs, then runs deterministic checks that point at those problems.

## What it does

- **`§` coordinates.** Every heading and paragraph gets a structural address such as `§2.1b`, inspired by NLS. Coordinates come from position and are re-indexed on edit. A `§` reference to an address that does not exist is flagged as `BROKEN_REF`.
- **View-Specs `a`, `h`, `f`, `u`, `r`.** One key switches between all text, headings, first sentences, unverified claims, and requirements. Views are pure projections: they never change the text, and `View.Spec(a)` restores the document byte for byte. The letters are Augeron's own, not NLS's.
- **`Module.Action` tokens and `->` pipelines.** As in Oberon, any registered token in text is a live command. Middle-click or Ctrl/Cmd-click runs it, and there are no menus. `Spec.Audit -> Outline.ExtractTasks` runs as one pipeline, and a failed stage rolls back the whole line.
- **Deterministic offline auditing.** Contradictions, broken references, unverified claims, vague terms, and INCOSE-style requirement smells are found by TypeScript rules with no network and no API key. `AI.Config(key)` (an advisory review through an OpenAI-compatible API) and `AI.Nli` (a local NLI model downloaded from Hugging Face on first use) are opt-in and never change the flags.

## Quickstart

Augeron needs Node.js 22.12.0 or later (see `.nvmrc`). On a fresh clone:

```bash
npm install --legacy-peer-deps && npm run build && npm test
npm --workspace=packages/web run dev   # workbench at http://127.0.0.1:5173 (fails if the port is busy)
```

`npm run build` builds `packages/core` first, which the web dev server needs. `npm ci` also works and installs the exact versions in `package-lock.json`. `npm run dev` builds core and starts the same dev server, and `npm run test:pbt` runs only the property suite.

Current test counts: core 726 tests in 54 files, cli 126 in 5, mcp-server 180 in 5, vscode 48 in 6, and web 129 in 14, for 1,209 in total. The fonts (Cormorant Garamond, DM Sans, and IBM Plex Mono) are self-hosted woff2 files in `packages/web/public/fonts`, loaded through `src/fonts.css`, so the app requests no fonts from a third party.

## File I/O and core commands

Run a command by middle-clicking or Ctrl/Cmd-clicking its token, by typing it in the command line (`/` then Enter), or with the buttons in the Scriptorium pad. A command acts on the selection, or on the whole document when nothing is selected.

| Command | Mutates text | What it does |
| --- | --- | --- |
| `Doc.Open` | Yes | Opens a `.md`, `.markdown` or `.txt` file up to 200 KB from your computer. Undoable. |
| Drag and drop | Yes | Dropping a Markdown file on the document runs `Doc.Open` on it. |
| `Doc.Load(rfc\|brief\|prd)` | Yes | Loads one of the bundled showcase specs. Undoable. |
| `Edit.Source` / `Edit.Done` | No / Yes | Opens the Markdown source for editing. `Edit.Done` re-parses it and replaces the tree. |
| `Spec.Audit` | No | Flags contradictions, broken `§` references, unverified claims, vague terms, and requirement smells, and scores the document. |
| `Spec.Tighten` | Yes | Removes filler phrases such as "basically" and "it is important to note that". Never changes modal verbs. |
| `Outline.ExtractTasks` | No | Builds a prioritized checklist: P0 contradictions and broken references, P1 requirements, P2 other flags. |
| `Doc.InjectFlaw` | Yes | Demo helper. Appends a latency conflict and a broken reference. |
| `System.Export` | No | Downloads the audited Markdown as `augeron-audited-spec.md`. |
| `System.Undo` / `System.Redo` | Yes | Steps through the in-memory history. Every mutating command is undoable. |

The full catalog, the slash commands, and the audit rules are in the [Reference](#reference) section.

## Built with Kiro

This project was built with Kiro as a spec-driven workflow, and its Kiro artifacts are tracked at the repo root. [KIRO_USAGE.md](./KIRO_USAGE.md) maps each Kiro feature to its files and records the hook runs, preflight runs, and MCP calls, with evidence for each.

- **`.kiro/specs/augeron-workbench/`:** `requirements.md`, `design.md`, `tasks.md` (the phase checklist), and `ui-design.md` (the design system and its three themes).
- **`.kiro/steering/`:** `product.md` (zero-menu UX and scope), `architecture.md` (package boundaries and the deterministic-fallback rule), and `oberon-nls-grammar.md` (the `§` coordinate and command token grammar).
- **`.kiro/hooks/`:** `verify-invariants.json` runs the 8 fast-check property invariants (INV-1 to INV-5, plus `View.Brief`, `Spec.Ledger`, and outline undo) when a file under `packages/core/src` is saved. `augeron-spec-check.json` runs the CLI gate on `.kiro/specs` when a spec is saved.
- **`.kiro/skills/kiroween-preflight/`:** checks repo structure and submission readiness.
- **`.kiro/settings/mcp.json`:** registers the local `augeron` stdio MCP server (`node packages/mcp-server/dist/index.js`, after `npm run build`).

## Packages

| Path | Purpose |
| --- | --- |
| `packages/core` | Domain engine: parser, `§` coordinates, View-Specs, analyzers, command tokenizer and registry, history. Pure TypeScript with no DOM, Node I/O, or network. |
| `packages/web` | React and Vite workbench, fully offline. Owns DOM events, hotkeys, browser storage, and the optional AI adapters. |
| `packages/cli` | `check` and `diff` commands that run the same audit over Markdown files, with text, JSON, and SARIF output. |
| `packages/mcp-server` | Stdio MCP server that exposes the core engine to Kiro and other MCP clients as five tools. |
| `packages/vscode` | VS Code extension that runs the audit in-process and shows findings as diagnostics. |
| `crew-augeron/` | Kiro Crew App: a `spec-reviewer` agent, the Augeron MCP server entry, and two skills. |
| `power-augeron/` | Kiro Power that bundles the MCP server with the `review-spec` and `kiro-specs` skills. |

## Reference

The sections below hold the detailed reference. Each one opens on click.

<details>
<summary><b>View codes and level clipping</b></summary>


A `§` coordinate comes from position, not from numbers typed in heading text. The first top-level heading is `§1`, and its child headings count from 1 under it. So in `# Title`, then `## 1. Intro`, then `## 2. Performance`, Title is `§1`, Intro is `§1.1`, and Performance is `§1.2`. Body paragraphs add a letter, so the first paragraph under Performance is `§1.2a`. `node packages/cli/dist/index.js check` prints these coordinates.

Press a view key anywhere outside a text field. The keys do nothing while you type in System.Tool or the command line. `/` moves the cursor to the command line, and Escape clears the selection.

| Key | View | Shows |
| --- | --- | --- |
| `a` | All | Every node, with its text unchanged. Also clears any `View.Level` clip. |
| `h` | Headings | Headings only. |
| `f` | First sentence | Each paragraph's opening sentence and every sentence with an RFC 2119 keyword (SHALL, MUST, SHOULD, MAY, OPTIONAL, RECOMMENDED, and the rest), with `[+Nw]` for hidden words. Node roles and audit flags do not depend on this list. |
| `u` | Unverified | Claims and assumptions with no citation or `§` reference. |
| `r` | Requirements | SHALL and MUST requirements, plus nodes with CONTRADICTION or BROKEN_REF. |

View codes are projections. They never change the document text or the coordinate index.

#### Level clipping: `View.Level(n)`

`View.Level(n)` clips the view to heading depth `n`, as NLS level clipping does. A heading deeper than `n` is hidden with its whole subtree. Body text follows the heading that owns it, so `View.Level(1)` shows the top-level sections and their paragraphs only.

The clip layers on the active view code. `View.Level(1)` followed by `View.Spec(u)` shows unverified claims under top-level headings only. `View.Spec(h)`, `f`, `u`, and `r` keep the clip. `View.Spec(a)` clears it. `n` must be a positive integer. Other arguments return an error and leave the clip as it was.

Level clipping is a projection. It does not change the tree, `rawText`, or the coordinates.

</details>

<details>
<summary><b>Oberon command catalog, audit rules, and scoring</b></summary>


Tokens take the form `Module.Action` or `Module.Action(arg)`. Pipelines look like `Spec.Audit -> Outline.ExtractTasks`. The whole line is validated before any stage runs. The first error stops the chain, and the stages that already ran are rolled back, so a failed line changes nothing.

| Token | Mutates text | What it does |
| --- | --- | --- |
| `View.Spec(a\|h\|f\|u\|r)` | No | Switches the view code. Same as the keys. `View.Spec(a)` also clears the level clip. |
| `View.Level(n)` | No | Clips the view to heading depth `n`. See [Level clipping](#level-clipping-viewleveln). |
| `View.Brief(n)` | No | Excerpt view. Keeps up to `n` whole sentences per section (default 2), picked by RFC 2119 keyword, then numbers and definitions, then words shared with the heading. Each sentence shows its `§` address. A footer gives the word counts. Any View-Spec or `View.Level` turns it off. |
| `View.Theme(light\|dark\|halloween)` | No | Web only. Switches the theme. `halloween` is the default. The choice is saved in the browser. |
| `Spec.Audit` | No | Flags contradictions, broken `§` references, unverified claims, vague terms, and requirement smells, then gives the document a quality score. With a selection, it checks only the selected nodes. The rules and the score are in [Audit rules and scoring](#audit-rules-and-scoring). |
| `Spec.Ledger(n)` | No | Lists every sentence with an RFC 2119 keyword: address, modal, condition or exception clause, and whether `View.Brief(n)` keeps it (default `n` is 2). Also checks that every row is in the brief or marked omitted. |
| `Review.Mark(§x)` | No | Web only. Marks one `§` paragraph reviewed. The mark is kept in the browser, outside the text, and stops counting when that paragraph changes. |
| `Review.Clear(§x)` | No | Web only. Removes the review mark from one `§` paragraph. The text is unchanged. |
| `Review.Comment(text)` | No | Web only. Adds an open comment to the one selected paragraph or heading, up to 2,000 characters. The comment shows in the margin and stays out of the text and the undo history. It is marked stale when its paragraph changes. |
| `Review.Resolve(c3)` / `Review.Reopen(c3)` | No | Web only. Marks a comment resolved, or open again, by its id. The text is unchanged. An unknown id is an error. |
| `Review.List` | No | Web only. Lists the comments, open first, with each id, `§` address and status. A comment is marked `(stale: paragraph changed)` or `(orphaned)` when its address no longer exists. |
| `Review.Export` | No | Web only. Logs a Markdown review summary with open and resolved sections. Each comment has its `§` address and the first sentence of its paragraph. The web app downloads `augeron-review.md` and logs a receipt. |
| `Spec.Tighten` | Yes | Removes the filler phrases "it is important to note that", "basically", and "very". Turns "in order to" into "to". It never changes modal verbs such as "should", "will", or "is required to", and it does not rewrite passive voice into EARS form. It skips headings and code fences, and it acts on the selection when one exists. |
| `Cite.Verify` | No | Checks `§` references and citations. With a selection, it checks only the selected nodes, and a selected heading covers its subtree. A `§` written in code is a syntax example, not a citation. A bracket escaped with a backslash (`\[0]`) or an array index (`x[0]`, `a[1][0]`) is not a citation. In a reference-style link, `[text][id]`, the text is a label, not a citation, and `[id]` resolves when a `[id]: url` definition exists anywhere in the document. Unverified claims use the same function as `Spec.Audit`, so both commands report the same count. |
| `Outline.Promote` | Yes | Moves the selected heading and its subtree up one heading level. A heading at H1 cannot be promoted. Needs exactly one selected heading. |
| `Outline.Demote` | Yes | Moves the selected heading and its subtree down one heading level. Fails if any heading in the branch is already H6. Needs exactly one selected heading. |
| `Outline.Move(§x)` | Yes | Moves the selected paragraph or heading branch to directly after `§x`, the target's last line in document order. Refuses a move into itself. Heading levels do not change, so the new position follows from them. |
| `Outline.ExtractTasks` | No | Builds a prioritized checklist. P0 is CONTRADICTION or BROKEN_REF, P1 is other requirements, and P2 is other flagged nodes. |
| `Doc.InjectFlaw` | Yes | Demo helper. Appends a latency conflict and a broken reference. |
| `Doc.Load(rfc\|brief\|prd)` | Yes | Web only. Loads a showcase fixture. Undoable. |
| `Doc.Open` | Yes | Web only. Opens a `.md`, `.markdown` or `.txt` file up to 200 KB from your computer. Dropping a file on the document does the same. Undoable. |
| `Doc.Stats` | No | Counts headings, body paragraphs, words, and open flags. |
| `Doc.Compare` | No | Web only. Asks for an earlier version of the spec, in a `.md`, `.markdown` or `.txt` file up to 200 KB, and logs how it differs from the current document: new and resolved flags, added, removed and changed paragraphs, and the score before and after. The document and its history do not change. The same comparison as `node packages/cli/dist/index.js diff`. |
| `System.Undo` / `System.Redo` | Yes | Steps through the history stack. |
| `System.ClearLog` | No | Clears the log and keeps the welcome block. |
| `System.Export` | No | Logs the audited Markdown. The web app downloads `augeron-audited-spec.md` and logs a receipt. |
| `Find.Look(text)` | No | Acme-style Look. Lists every paragraph and heading that contains `text`, ignoring case, with its `§` address and an excerpt. Empty text is an error. |
| `Link.Back(§x)` | No | Lists every paragraph and heading whose text refers to `§x`, with an excerpt. An address that does not exist is an error. |
| `Help.Show(Module.Action)` | No | Describes one command: what it does, its argument, whether it changes the tree, and an example. With no argument, lists every command by module. |
| `Tool.Check` | No | Web only. Checks every line of System.Tool. Each token and `->` pipeline must parse and name a known command. Gives the line number of each problem, and for each line what it reads and whether it changes the tree. |
| `System.History` | No | Web only. Lists the core commands that ran this session. The browser also appends them to System.Tool under `# HISTORY`, where each line runs again on a click. Only the pad changes. |
| `AI.Config(key)` | No | Web only. Turns on the advisory AI review for this session. `AI.Config()` turns it off. |
| `AI.Nli` | No | Web only. Opt-in. Scores candidate contradiction pairs with a local NLI model. The first run downloads the model from Hugging Face. The log lists likely contradictions as advisory only. Flags, text, and history never change. |
| `Audio.On` / `Audio.Off` | No | Web only. Turns the soundscape on or off. |
| `System.Veil` | No | Web only. Brings back the entry page. |
| `Exhume.Workbench` | No | Web only. Closes the entry page and opens the workbench. |
| `Edit.Source` | No | Web only. Opens the Markdown source for editing. The tree does not change until Done. |
| `Edit.Done` | Yes | Web only. Re-parses the edited Markdown and replaces the document tree. |

#### Audit rules and scoring

`Spec.Audit` runs the checks below. They are deterministic text rules, so on real specs they can produce false positives. Treat each flag as a prompt to read the text again.

- **Contradictions.** Flags `All` against `No` on the same subject, modal, and verb. Flags numeric conflicts too: two sentences with the same subject, modal, and verb that give different values for the same bound, such as `at most 3 times` against `at most 5 times`, after unit normalisation. Sentences that differ in a condition phrase, such as `under peak load` or `at p99`, are not compared. Lists up to 500 per document, then one notice.
- **Broken references.** A `§` reference that names no node.
- **Unverified claims.** A number or comparative in prose with no citation. A number inside a requirement sentence, such as "SHALL answer within 100 ms", is a target and is not flagged.
- **Vague terms and smells.** These read only requirement sentences, which are sentences with a modal keyword. Placeholders and the BCP 14 check are the exceptions. A vague term in ordinary prose, such as "simple abstractions", gets no flag.
- **Requirement smells.**
  - Placeholders (TBD).
  - Open-ended clauses (etc.).
  - `and/or`.
  - Compound SHALL or MUST: two keywords, or one keyword over three comma-separated actions such as `SHALL validate, persist, and emit`.
  - Absolutes: `always`, `never`, `every time`, `at all times`, `100%`.
  - Escape clauses: `where applicable`, `as necessary`, `if practicable`, `except where`.
  - Duplicate requirements (INCOSE R30). Lists up to 500 per document, then one notice.
  - A modal sentence that opens with `It`, `They`, `This`, `That`, `These`, or `Those` (INCOSE R24).
  - A bound such as `at most 5000` with no unit after it (INCOSE R40).
  - An all-caps acronym in a modal sentence that no visible text defines (INCOSE R37). A definition is `Full Name (ACR)`, `ACR (Full Name)`, or `ACR:` in a heading or table row. Common acronyms such as API and HTTPS are exempt. Lists up to 500 per document, then one notice.
  - Passive voice with no actor (INCOSE R2): SHALL, SHALL NOT, MUST, or MUST NOT, then `be` and a past participle. Lowercase `shall` and `must` are flagged too. A `by` phrase that names an actor clears the flag. `by default`, `by design`, `by convention`, `by contract`, `by policy`, and `by hand` name no actor, so the sentence is still flagged. This is a heuristic with lower precision (Femmer et al. 2017), because some passive requirements are valid. `Spec.Tighten` does not change these sentences.
  - Mixed-case keywords such as `Must` or `MUST not` when the document quotes BCP 14, RFC 2119, or RFC 8174.
- **Hiding a smell.** `<!-- augeron-disable-next REQUIREMENT_SMELL -->` above a paragraph hides every requirement smell on it, not only the R2 flag.
- **Scope.** With a selection, flags only the selected nodes. A selected heading covers its subtree. Contradictions still name partners outside the selection.
- **Not read as prose.** HTML comments, code, headings, URLs, and Markdown table rows. A requirement written in a table cell gets no smell, vague-term, claim, or contradiction check.
- **Limits.** The contradiction check reads at most 1,000 sentences per paragraph and compares at most 200,000 sentence pairs per subject, in document order. It adds no notice when it stops early.
- **Quality score.** For each requirement node and flagged node in scope, the score starts at 100 and loses 40 per CONTRADICTION, 25 per BROKEN_REF, 15 per REQUIREMENT_SMELL, 15 per AMBIGUOUS_TERM, and 10 per UNVERIFIED_CLAIM. The document score is the rounded mean of those node scores.

Undo history lives in memory only. A reload keeps the saved document but starts the history fresh, and System.Log says so once per page load.

</details>

<details>
<summary><b>Using commands, slash commands, and suppressing findings</b></summary>


- **Middle-click** or **Ctrl/Cmd-click** a token to run it. The target is the current selection. With no selection, every command acts on the full document. `Spec.Audit`, `Cite.Verify`, `Spec.Tighten`, and `Outline.ExtractTasks` narrow to the selection when one exists.
- **Ctrl/Cmd+Enter** in System.Tool runs the command line at the cursor. A line with `->` runs as one pipeline, and a bad stage stops the whole line before anything runs. A line with several tokens runs the token under the cursor, or the nearest token before it.
- **Plain clicks.** A plain click on a token shows a hint and does not run it, except on these surfaces: the status line's view and theme chips, `System.Undo`, `System.Redo`, and `System.Veil`; the document header's `Doc.Open`, `Edit.Source`, and `Edit.Done`; the empty-state links in the document; the review marks on paragraphs; the entry page's `Doc.Load` buttons; the `Spec.Audit` hint in an empty System.Log; and, on a touch screen, a tap in System.Tool. The Scriptorium pad buttons, the Pinned rail, the header controls, and rendered command tokens in System.Tool also run on a plain click. `.kiro/steering/product.md` section 1a has the full list. Ctrl/Cmd-click on a redline callout runs `Link.Back` on its paragraph.
- **Keys.** Outside a text field, `a`, `h`, `f`, `u`, and `r` run `View.Spec` with that code. `/` focuses the command line. Escape closes an open drawer first, and otherwise clears the selection.
- **Command line.** Press `/` to focus it, then type a slash command or a `Module.Action` token and press Enter. A name that does not exist gets suggestions. The slash commands are:

| Slash command | Runs |
| --- | --- |
| `/audit` | `Spec.Audit` |
| `/brief [n]` | `View.Brief(n)`, default 2 sentences |
| `/view a\|h\|f\|u\|r` | `View.Spec(code)` |
| `/find text` | `Find.Look(text)` |
| `/backlinks §x` | `Link.Back(§x)` |
| `/ledger` | `Spec.Ledger` |
| `/tighten` | `Spec.Tighten` |
| `/undo` and `/redo` | `System.Undo` and `System.Redo` |
| `/help [Module.Action]` | `Help.Show` |

- Click a `§` coordinate to open that node in the split pane.
- The workbench opens behind an entry page, shown once per browser session. Press Enter or Escape, or click its button, to close it. `System.Veil` brings it back.

#### Suppressing findings

To hide a finding you have reviewed, put an HTML comment on its own line, with a blank line above and below it. The comment must be a block by itself. A comment sharing a paragraph with text does nothing.

- `<!-- augeron-disable-next -->` hides every flag on the next paragraph or heading.
- `<!-- augeron-disable-next AMBIGUOUS_TERM, REQUIREMENT_SMELL -->` hides only the listed flag types. Separate names with commas or spaces. Unknown names are ignored, so a list of only unknown names hides nothing.
- `<!-- augeron-disable AMBIGUOUS_TERM -->` starts a range that hides the listed types, or every type with no list, on each node after it, across headings. `<!-- augeron-enable -->` ends the range. It takes no list. A range with no matching enable runs to the end of the document.

Comments inside a fenced code block or inside a sentence do nothing. A suppressed flag disappears everywhere flags show: `Spec.Audit`, `Cite.Verify`, and the document view. Spec.Audit's log ends with a count of the flags it hid. The text itself never changes. With a CONTRADICTION pair, suppressing one paragraph leaves the other paragraph's flag, which still names the hidden coordinate.

</details>

<details>
<summary><b>Kiro integrations: spec-check hook, MCP server, MCPB bundle, and Power</b></summary>


This repo ships two Kiro integrations for Augeron. Both need a build first:

```sh
npm ci
npm run build
```

#### The spec-check hook

`.kiro/hooks/augeron-spec-check.json` runs when you save a Markdown file under `.kiro/specs/`. It runs:

```sh
node packages/cli/dist/index.js check --fail-on CONTRADICTION,BROKEN_REF .kiro/specs
```

The check is deterministic and needs no network or API key. It prints every finding, and it fails only for contradictions and broken `§` references. Other findings, such as unverified numeric claims, are listed but do not fail the run.

To run the same check by hand, use the same command. Add `--format json` or `--format sarif` for a machine-readable report.

#### Connecting Kiro to the MCP server

The MCP server exposes Augeron's analyzers to Kiro as tools. This repo already has a server entry in `.kiro/settings/mcp.json`, and it uses a path relative to the repo root.

To set up the server yourself, add this under `mcpServers` in your Kiro MCP config. Replace the path with the absolute path to your checkout. You can get it by running `realpath packages/mcp-server/dist/index.js` from the repo root.

```json
{
  "mcpServers": {
    "augeron": {
      "command": "node",
      "args": ["/absolute/path/to/augeron/packages/mcp-server/dist/index.js"]
    }
  }
}
```

The server needs `npm run build` to have created `packages/mcp-server/dist/index.js`.

#### Install as an MCPB bundle

Download `augeron-mcp-<version>.mcpb` from the [Releases page](https://github.com/R-Hruthvik/kiroween/releases). Open it in a client that supports MCPB, such as Claude Desktop. The bundle runs the same five tools with its own Node.js entry point, so you need Node.js 20 or later and no clone of this repo. Check the file's SHA-256 against the value in the release notes.

The server is also listed in the [MCP Registry](https://registry.modelcontextprotocol.io) as `io.github.R-Hruthvik/augeron`. Releases are cut by pushing a `v*` tag. The `.github/workflows/release-mcp.yml` workflow builds the bundle, checks that every versioned manifest matches the package version, validates `server.json` against the registry, and only then creates the GitHub Release. It then publishes `server.json` to the registry.

#### Two passes: Augeron and Analyze Requirements

Augeron is the fast, deterministic pre-check. It finds mechanical problems: broken `§` references, paragraphs that contradict each other, and numeric claims with no citation. It gives the same output on every run.

Kiro's Analyze Requirements is the slower pass that uses an LLM. Use it for the reading that needs judgment after the pre-check is clean. Run Augeron first, so the LLM pass does not spend time on problems a script can find.

#### Kiro Power

`power-augeron/` is a Kiro Power. It bundles two skills: `review-spec`, which runs the audit and fixes flags through the MCP tools, and `kiro-specs`, which runs the CLI gate on `.kiro/specs` before Analyze Requirements. The power's `mcp.json` starts the same stdio server as the entry above.

The power runs the built code from your Augeron checkout. Install it like this:

1. Clone the repo and build it:

   ```sh
   git clone https://github.com/R-Hruthvik/kiroween
   cd kiroween
   npm ci
   npm run build
   ```

2. Set `AUGERON_HOME` to the absolute path of that checkout, in the shell you start Kiro from:

   ```sh
   export AUGERON_HOME=/absolute/path/to/kiroween
   ```

3. In Kiro, open the Powers panel and choose **Add Custom Power**. Then either:
   - choose **Import power from GitHub**, and point it at `https://github.com/R-Hruthvik/kiroween` with the folder `power-augeron`, or
   - choose to add a power from a folder, and select `power-augeron` inside your checkout.

4. Start Kiro from the same shell, so it inherits `AUGERON_HOME`. Then ask for a spec review, for example "review this spec with Augeron".

The power does not install the `augeron-spec-check` hook into your project. Copy `.kiro/hooks/augeron-spec-check.json` yourself if you want it. The `kiro-specs` skill explains what the hook runs.

The power uses `node` and a path under `AUGERON_HOME`, not `npx`. The root `package.json` has no `bin`, the `augeron-mcp` bin is declared only in `packages/mcp-server`, and `dist/` is not committed. A GitHub install would not produce a runnable `augeron-mcp` command.

</details>

<details>
<summary><b>Kiro Crew</b></summary>


Kiro Crew is a separate Gateway that runs agents, apps, and hooks. Build the checkout first, as in the Kiro section above. The details below come from the Kiro Crew docs at https://kiro.dev/docs/crew.

#### MCP server

Add the server under **Customize → MCP Servers** in the Crew dashboard. Earlier Crew versions call this panel **Agent Capabilities → Integrations (MCP)**. Use the absolute path to the built server:

```sh
node /absolute/path/to/augeron/packages/mcp-server/dist/index.js
```

Crew runs this server through the Kiro CLI harness, so that harness must be set up. A Shared Crew also needs the **MCP tools** control turned on.

#### Skills

Copy the two skills into Crew's skills folder:

```sh
mkdir -p ~/.kiro/crew/skills
cp -R power-augeron/skills/* ~/.kiro/crew/skills/
```

Crew reads the files on the next agent invocation.

#### Why the save hook does not run

`.kiro/hooks/augeron-spec-check.json` runs on `PostFileSave`. Crew's file events never fire, so that hook does nothing in Crew. The Stop hook and the PreToolUse gate below replace it.

#### Stop hook and PreToolUse gate

`scripts/crew/augeron-gate.sh` serves both hooks. Create each hook under **Agent Capabilities → Hooks** in the dashboard, or in `~/.kiro/crew/hooks.json`. A hook needs a trigger, an optional matcher, and a command.

- **Stop hook.** Trigger: `Stop`. Command: `sh /absolute/path/to/augeron/scripts/crew/augeron-gate.sh --report`. The script prints the spec check report and exits 0. The Crew docs say a Stop hook continues the agent only when its stdout has a specific form. The copy of the docs used here does not show that form, so check what this report does on a real install.
- **PreToolUse gate.** Trigger: `PreToolUse`. Matcher: `*`, which sends every tool call through the script. Command: `sh /absolute/path/to/augeron/scripts/crew/augeron-gate.sh`. The script reads the tool event from stdin. Any call that is not a `git commit` exits 0. A `git commit` runs the spec check with `--fail-on CONTRADICTION,BROKEN_REF`. A failing check exits 2, which denies the call and sends the findings to the model.

Keep these limits in mind:

- Crew hooks do not inherit the Gateway environment. Use absolute paths, and set `AUGERON_SPECS` or `AUGERON_HOME` inside the command if you need them.
- The gate can deny a call only when the Gateway controls approval. If Kiro CLI already approved the call, the hook can report it but cannot stop it.
- The gate matches `git`, whitespace, and `commit`. It does not catch forms such as `git -C dir commit`.
- Without a build, the gate blocks `git commit` calls with a message to run `npm run build`. Other calls still pass. A PreToolUse hook that crashes or times out blocks the call.

#### Crew App

`crew-augeron/` is a Crew App. It bundles the two skills, an MCP server entry for Augeron, and a `spec-reviewer` agent. The agent reviews specs with the Augeron tools and does not edit files unless you ask it to.

Install it from a local path in the App Store, or send `POST /api/apps/install` with `{"source": "/absolute/path/to/augeron/crew-augeron"}`. Then enable it with `POST /api/apps/augeron/enable`. The app runs `node` against your built checkout, so build it first.

The skills in `crew-augeron/skills/` are a copy of `power-augeron/skills/`. After you change the power's skills, run `node scripts/crew/sync-skills.mjs`. CI runs the same script with `--check` and fails when the copies differ.

These parts are unverified on a real Crew install:

- The `${AUGERON_HOME}` value in the MCP entry. The docs do not say whether Crew expands environment variables there. If it does not, replace the value with the absolute path.
- Whether `spec-reviewer` gets the Augeron MCP tools. Its `tools` list names `@augeron`, the Kiro CLI form for all tools of one MCP server. The Crew agent docs do not show an MCP entry, so check the agent's tool list after install.
- Whether `kirocrew` accepts this manifest. The CLI was not available when this was written.

#### Task Runner

To run the deterministic check from a Task Runner spec, put `node /absolute/path/to/augeron/packages/cli/dist/index.js check --fail-on CONTRADICTION,BROKEN_REF .kiro/specs` in the spec's acceptance criteria. The Task Runner docs do not say how to set the test command, so this is unverified. On a real install, confirm that a failing check stops the step. Do not pass `--no-test`, which skips test verification.

</details>

<details>
<summary><b>CLI</b></summary>


`node packages/cli/dist/index.js check` runs the same deterministic audit as the workbench over Markdown files, and prints the findings. It makes no network calls and needs no API key. Run `npm ci` and `npm run build` first. The examples below run from the repo root.

```bash
node packages/cli/dist/index.js check docs/                              # every .md and .markdown file under docs/
node packages/cli/dist/index.js check --format sarif --output augeron.sarif docs/spec.md
node packages/cli/dist/index.js check --fail-on BROKEN_REF,CONTRADICTION specs/
```

- `--format text|json|sarif` picks the report format. The default is `text`.
- `--output <file>` writes the report to a file instead of stdout.
- `--fail-on <list>` takes comma-separated flag types, or `any` (the default). Only findings of those types set exit code 1. The report still lists every finding.
- `-q`, `--quiet` prints nothing in text format when there are no findings.
- `--config <file>` reads rule settings from a JSON file. Without it, `.augeron.json` in the working directory is used when it exists. See [Configuration](#configuration).

A directory is searched recursively for `*.md` and `*.markdown` files. `node_modules` and directories whose names start with `.` are skipped. A directory with no such file is a usage error, so a wrong path in a script fails and does not pass. Each file must be UTF-8 and at most 204,800 bytes.

Text format prints one line per finding, `path:line:col  TYPE  coordinate  message`, sorted by file, line, column, and type. Then it prints one `path  score S/100` line for each file that has findings, and a summary such as `5 findings in 1 file`. The file count is the files that have at least one finding. Each file's score uses the same weights as the Spec.Audit score (CONTRADICTION 40, BROKEN_REF 25, REQUIREMENT_SMELL 15, AMBIGUOUS_TERM 15, UNVERIFIED_CLAIM 10): each requirement or flagged node starts at 100 and loses those points per flag, and the file score is the rounded mean of those nodes, or 100 when there are none.

JSON format prints `{ version: 1, files: [{ path, score, findings: [...] }] }`, where `score` is the file's quality score from 0 to 100. Each finding has `type`, `coordinate`, `message`, `relatedCoordinate` (when the flag names another paragraph), and `startLine`, `startColumn`, `endLine`, `endColumn`. Every checked file is listed, including files with no findings.

SARIF format prints a SARIF 2.1.0 log with one run. `CONTRADICTION` and `BROKEN_REF` are `error` results, and the other flag types are `warning`. Each result carries `partialFingerprints` (`augeron/v1`), so GitHub code scanning can match a finding across runs.

| Exit code | Meaning |
| --- | --- |
| `0` | No failing findings. |
| `1` | At least one finding has a type named by `--fail-on`. |
| `2` | Usage error, an invalid config file, a directory with no Markdown files, or a file that cannot be read, is not UTF-8, or is over 204,800 bytes. |

A file that fails with exit code 2 does not stop the run, so the other files are still checked and reported. Exit code 2 takes priority over exit code 1.

#### Configuration

`node packages/cli/dist/index.js check` reads rule settings from a JSON file named by `--config`, or from `.augeron.json` in the working directory. Without either, every rule runs with its default settings and the output does not change. The VS Code extension reads the same keys from `.augeron.json` at the root of each workspace folder.

```json
{
  "disable": ["UNVERIFIED_CLAIM"],
  "disableRules": ["INCOSE R24", "RFC 8174"],
  "glossary": ["PSIRT", "as needed"],
  "severity": { "AMBIGUOUS_TERM": "info", "BROKEN_REF": "error" }
}
```

| Key | Meaning |
| --- | --- |
| `disable` | Flag types to drop from every document. Names: `UNVERIFIED_CLAIM`, `CONTRADICTION`, `AMBIGUOUS_TERM`, `REQUIREMENT_SMELL`, `BROKEN_REF`. |
| `disableRules` | Rule prefixes of `REQUIREMENT_SMELL` findings to drop. A prefix matches only up to a word boundary, so `INCOSE R4` does not match `INCOSE R40`. See the table below. |
| `glossary` | Terms that count as defined. Matching ignores case and runs on whole words. A glossary term gets no `INCOSE R37` flag (undefined acronym) and no `AMBIGUOUS_TERM` flag. |
| `severity` | Level for each flag type: `error`, `warning`, or `info`. It sets the text report label and the SARIF `level`, where `info` becomes `note`. |

Unknown keys, a value of the wrong type, and an unknown flag type or severity name are errors. Each error prints to stderr as `<file>: <message>`, and the run exits with code 2. Settings are checked before any input file is read.

Disabled findings are left out of the report, the file score, and the `--fail-on` count. Without a `severity` entry, contradictions and broken references are `error` and every other type is `warning`.

| `disableRules` prefix | Rule |
| --- | --- |
| `Placeholder` | Placeholder words: TBD, TBC, TBR, TBS. |
| `INCOSE R2` | Passive voice with no actor: SHALL or MUST, then `be` and a past participle. |
| `INCOSE R8` | Escape clauses: where applicable, as necessary, if practicable. |
| `INCOSE R9` | Open-ended clauses: etc., and so on, including but not limited to. |
| `INCOSE R17/R19` | The "and/or" combinator. |
| `INCOSE R18` | Compound requirement: two SHALL or MUST in one sentence. |
| `INCOSE R24` | Pronoun as subject: It, They, This, and so on. |
| `INCOSE R26` | Absolutes: always, never, every time, at all times, 100%. |
| `INCOSE R30` | Duplicate requirement. |
| `INCOSE R37` | Undefined acronym. |
| `INCOSE R40` | Bound number with no unit. |
| `RFC 8174` | Requirement keyword in the wrong case, when the document cites BCP 14. |

#### Comparing two versions

`node packages/cli/dist/index.js diff <before.md> <after.md>` compares an earlier and a later version of one spec. It reads both files with the same rules as `check`. Each run prints a summary line, `N new flags, M resolved, A added, R removed, C changed paragraphs. Score B -> A.`, then a section for each non-empty list: new flags, resolved flags, and changed paragraphs.

```bash
node packages/cli/dist/index.js diff docs/spec-v1.md docs/spec-v2.md
node packages/cli/dist/index.js diff --format json docs/spec-v1.md docs/spec-v2.md > diff.json
```

Paragraphs are matched by their text first, so inserting a paragraph does not mark every later paragraph as changed. The rest are matched by coordinate and role. A flag is the same flag in both versions when its type and message match. The message quotes the text it flags, so rewording a flagged phrase counts as one new flag and one resolved flag.

- `--format text|json` picks the output. `text` is the summary and sections. `json` prints the comparison object, with `added`, `removed`, `changed`, `newFlags`, `resolvedFlags`, `beforeScore`, and `afterScore`.
- `--config <path>` applies a rule config to both versions. Without it, `.augeron.json` in the working directory is loaded when it exists.
- Exit code `0` means no flag is new. `1` means at least one flag is new. `2` means a usage error, or a file that cannot be read.

</details>

<details>
<summary><b>VS Code extension</b></summary>


`packages/vscode` is a VS Code extension that runs the same audit in-process through `@augeron/core`. It has no language server. Each Markdown file is checked on open, on save, and 300 ms after an edit. Contradictions and broken `§` references show as errors. Other findings show as warnings. Set `augeron.enable` to `false` to turn it off.

To build and install the extension:

```bash
npm ci
npm run build                       # also bundles packages/vscode/dist/extension.cjs
cd packages/vscode
npx --yes @vscode/vsce@latest package --no-dependencies --allow-missing-repository
code --install-extension augeron-vscode-0.1.0.vsix
```

The first `npx` run downloads `@vscode/vsce` from npm. The `.vsix` is gitignored.

</details>

<details>
<summary><b>Architecture and MCP server details</b></summary>


| Path | Purpose |
| --- | --- |
| `packages/core` | Domain engine: parser, view projections, level clip, analyzers, tokenizer, command registry, history. No DOM, React, `fs`, or network calls. |
| `packages/cli` | `augeron` command-line checker over `@augeron/core`: text, JSON, and SARIF reports. See the CLI section above. |
| `packages/web` | React and Vite workbench. Owns DOM events, hotkeys, localStorage, and the optional LLM adapter. |
| `packages/mcp-server` | Stdio MCP server with five tools over `@augeron/core`: `augeron_parse_document`, `augeron_project_viewspec`, `augeron_run_pipeline`, `augeron_verify_audit`, and `augeron_patch_node`. |
| `packages/vscode` | VS Code extension that runs the audit in-process over `@augeron/core` and shows its findings as diagnostics. See the VS Code section above. |

#### MCP server

- The server uses the MCP TypeScript SDK v2. It imports `McpServer` from `@modelcontextprotocol/server` 2.4.0 and serves stdio with `serveStdio` from the same package. Schemas use zod 4. `@modelcontextprotocol/client` 2.4.0 is a dev dependency, used by the tests. The server supports protocol revisions 2025-11-25 and 2026-07-28. A client that sends no version probe, or uses the default handshake, gets 2025-11-25. A client that probes with `server/discover` or pins 2026-07-28 gets 2026-07-28.
- `augeron_run_pipeline` returns `logTitle`, `logBody`, `affectedCoordinates`, `mutated`, `totalFlags`, `returnedFlags`, and `truncated`. `response_format` defaults to `detailed`, which adds `flags`: every flag in the resulting document, in document order. `concise` adds `flagCounts` (the count per flag type), `topFindings` (at most 25 flags, CONTRADICTION first), `topFindingsLimit` (25), and `limitedToTopFindings`, and it has no `flags` array. `totalFlags` counts every flag in both formats. `limitedToTopFindings` is true when `totalFlags` is above 25, so `topFindings` leaves some findings out. That limit is not a truncation. `truncated` is true only when the 1 MiB cap cut the flags or the log. `returnedFlags` counts the entries sent in `flags` (detailed) or `topFindings` (concise). `updatedMarkdown` appears only when `mutated` is true. The full `updatedTree` is left out unless the caller passes `includeTree: true`. With `includeTree`, `updatedTree.rawText` is LF even when the input was CRLF, while `updatedMarkdown` is CRLF. A failed stage returns `isError: true` and only `error`, with no flags and no updated text.
- `augeron_parse_document` breaks compatibility with earlier builds. `source` is now a six-number array, `[startLine, startColumn, endLine, endColumn, startOffset, endOffset]`, instead of an object. `firstSentence` and the top-level `indexByCoord` map are no longer sent. Each node carries its own `coordinate` and `id`, so a client can rebuild the map by walking the tree. A headings-heavy document under 200 KB can still exceed the 1 MiB cap. Its response is then truncated to the nodes that fit, with `truncated` set.
- Each tool returns its result twice: as JSON text, and as `structuredContent` that matches the tool's `outputSchema`. A failed call returns `isError: true` with the error text and no `structuredContent`. All five tools declare `readOnlyHint`, `idempotentHint`, and no destructive or open-world effects.
- `augeron_patch_node` replaces the text of one `§` paragraph or heading and returns `updatedMarkdown`, `affectedCoordinates`, and `flags`. The replacement must be one block of the same kind. The result is re-audited. It has no tree output, so the LF note for `updatedTree` does not apply to it.
- `augeron_verify_audit`, `augeron_run_pipeline`, and `augeron_patch_node` accept an optional `config`, the parsed contents of the client's `.augeron.json`. The server never reads that file from disk. The config is validated with the same rules as the CLI and is at most 64 KiB serialized. An invalid or oversized config returns `isError` and no result.
- `targetCoord` selects a `§` coordinate before the pipeline runs. Commands whose catalog scope includes the selection honor it, and a selected heading covers its subtree for `Spec.Audit` and `Cite.Verify`.
- Limits: Markdown is at most 200 KB (204,800 UTF-8 bytes). A replacement is at most 20 KB. A config is at most 64 KiB. A pipeline has at most 10 stages. A response larger than 1 MiB is replaced by an error, so the server never sends an oversized payload. The payload is counted once, although a successful response carries it both as text and as `structuredContent`.
- `System.Undo`, `System.Redo`, `System.ClearLog`, `System.History`, `Tool.Check`, `Review.Mark`, `Review.Clear`, `Review.Comment`, `Review.Resolve`, `Review.Reopen`, `Review.List`, and `Review.Export` are rejected, because they need browser state. The browser-only tokens are rejected too. `Find.Look`, `Link.Back`, and `Help.Show` run here.
- `View.Level` is accepted and logs the clip. Within one `augeron_run_pipeline` call, stages share the full state, including the clip. Each call starts without a clip, so the clip does not carry into later calls.

</details>

<details>
<summary><b>Invariants</b></summary>


`packages/core/tests/invariants.prop.test.ts` checks eight properties with fast-check. Most run 600 generated cases, and the outline-command property runs 200. Five cover INV-1 to INV-5, listed below. Two more cover `View.Brief` and `Spec.Ledger`: brief and ledger leave `rawText`, node ids, and `indexByCoord` unchanged, every ledger row is either in the brief or listed as omitted, and every keyword sentence in the brief has a ledger row. The last checks that undo and redo restore exact trees after `Outline.Promote`, `Outline.Demote`, and `Outline.Move`.

- **INV-1:** View-Spec projections leave the tree unchanged. The `a` view shows every node, and `rawText` is never altered.
- **INV-2:** Every node has a unique `§` coordinate that resolves back to its id.
- **INV-3:** Undoing a mutating command restores the earlier tree, and redo restores the result.
- **INV-4:** `parseCommand(formatCommand(c))` equals `c`.
- **INV-5:** Auditing a document after `Doc.InjectFlaw` gives strictly more flags than auditing it before.

`View.Level` has unit tests in `packages/core/tests/view-level.test.ts`. It is not part of the property suite.

</details>

<details>
<summary><b>Continuous integration</b></summary>


`.github/workflows/ci.yml` runs on every push and pull request. It uses Node.js 22 and runs `npm ci`, `node scripts/crew/sync-skills.mjs --check`, `npm run build`, `npm run typecheck --workspaces --if-present`, and `npm test`. The build runs first because the web and mcp-server typechecks resolve `@augeron/core` from its `dist` output.

</details>

<details>
<summary><b>npm scripts</b></summary>


```bash
npm ci
npm run build      # core, cli, web, mcp-server, and the VS Code extension bundle, in that order
npm test           # builds core first (pretest), then runs every workspace's tests
npm run test:pbt   # the 8 fast-check properties in core (INV-1 to INV-5, plus View.Brief and Spec.Ledger)
npm run dev        # builds core, then starts the workbench at http://127.0.0.1:5173. It fails if that port is busy.
npm run start:mcp  # stdio MCP server (run npm run build first)
```

`npm test` runs `pretest` first, which builds `packages/core` so the other workspaces can resolve `@augeron/core`, then runs each workspace's vitest suite. Use `npm ci` on a clone to install the exact versions in `package-lock.json`, and `npm install` only after you change a dependency. Node.js 22 is the CI version.

</details>

## Third-party assets and models

The three self-hosted fonts (Cormorant Garamond, DM Sans, IBM Plex Mono) are licensed under the SIL Open Font License 1.1. The runtime libraries are MIT, Apache-2.0, or ISC. The optional NLI model (`Xenova/nli-deberta-v3-xsmall`) downloads from Hugging Face at run time and is not stored in this repository. Its license needs verifying on the model card. The origin of the raven artwork and brand images is to be confirmed by the owner. The full list, with license sources and copyright holders, is in [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md).

## License

MIT. See [LICENSE](./LICENSE).

---

## Hackathon context

Built for Kiroween 2026 (Kiro × Devpost). Category: Resurrection.
