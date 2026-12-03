# Done: merged to master

## Phase 1: web fixes

These were committed directly to master.

| Issue | Change | Commit |
| --- | --- | --- |
| #1 | The status line names every command that acts on the selection | `1155d77` |
| #2 | The log-entry toggle is its own button, which fixes axe `nested-interactive` (serious) | `1f2e10a` |
| #3 | System.Log has an accessible name, and flag callouts are notes instead of nested `<aside>` landmarks | `9abdb03` |
| #4 | `Doc.Open` and file drag-and-drop. Files over 200 KB, empty files and non-text files are refused. Undoable. | `6f41b07` |
| #5 | Hints say Cmd-click on Apple systems and Ctrl-click elsewhere | `a92e383` |
| #6 | Critical fonts are preloaded, and a meta description and robots.txt were added. CLS went from 0.186 to 0. | `ba9f572` |

## Phases 2–3: core, MCP, CLI, CI and Kiro

These were merged in PR #27 as `16775e4`.

| Issue | Change |
| --- | --- |
| #8 | Link reference definitions, footnotes and named reference links now count as citations |
| #9 | The contradiction summary counts pairs: `CONTRADICTION: 2 pairs (4 flags)` |
| #10 (part 1) | `REQUIREMENT_SMELL`: TBD placeholders, R9 open-ended lists, R17/R19 and/or, R18 compound requirements |
| #11 | Deterministic quality score in Spec.Audit and the CLI. The RFC sample scores 69/100. |
| #12 (part 1) | Suppression comments `<!-- augeron-disable-next [TYPES] -->` and `augeron-disable` … `augeron-enable` |
| #13 | `DocNode.source` records each node's line, column and offset, and `positionAt` is exported |
| #14 | `packages/cli`: `augeron check` with text, JSON and SARIF 2.1.0 output, exit codes 0/1/2, and `--fail-on` |
| #15 | `.github/workflows/spec-lint.yml` uploads SARIF to code scanning and fails only on CONTRADICTION and BROKEN_REF |
| #16 (part 1) | `.kiro/hooks/augeron-spec-check.json`, and a Kiro section in the README |
| #17 | MCP tool annotations, `outputSchema` with `structuredContent`, and `response_format` |
| #23 | The workbench is saved in IndexedDB, with localStorage as a fallback |
| #25 | `Doc.Open` is listed in Tool.Check and the default pad |
| #26 | The tooltip is mounted inside `<main>` |

## Later batches

These were merged directly to master.

| Issue | Change | Commits |
| --- | --- | --- |
| #20 | `compareDocuments`, the web command `Doc.Compare`, and `augeron diff` | `ee9b7c1`, `7391baf` |
| #10 (part 2) | R26 absolutes, R30 duplicates, RFC 8174 mixed-case keywords, R8 escape clauses | `5992b64`, `1bbe096` |
| #18 (part 1) | The MCP server moved to `@modelcontextprotocol/server` 2.4.0 with zod 4. It negotiates protocol 2026-07-28 or 2025-11-25. | `06d525c` |
| #21 | `Review.Comment`, `Review.Resolve`, `Review.Reopen`, `Review.List` and `Review.Export` | `65f6b66`, `d0a3115` |
| #19 | `packages/vscode`: Markdown diagnostics computed inside the extension. It packs into a 33 KB .vsix. | `fc62e5e` |
| #10 (part 3) | R24 pronouns, R40 numbers without units, R37 undefined acronyms, and All-vs-No quantifier contradictions | `ef96c41` |
| #16 (part 2) | `power-augeron/` Kiro Power: `plugin.json`, `mcp.json`, and the review-spec and kiro-specs skills | `d227430` |

## Kiro Crew and opt-in NLI

| Issue | Change | Commit |
| --- | --- | --- |
| #29 | Kiro Crew: a `## Kiro Crew` README section, `scripts/crew/augeron-gate.sh` as the PreToolUse and Stop hook, the `crew-augeron/` Crew App with a `spec-reviewer` agent, and `scripts/crew/sync-skills.mjs`. A CI `--check` step fails when the Crew skills drift from `power-augeron/`. | merge `2f07a01` |
| #22 | `AI.Nli`: an opt-in in-browser NLI pass that suggests contradiction candidates. The deterministic engine still makes the decision. | merge `b1abd62` |

Details for #22:

- Core: `nliCandidatePairs` and `renderNliReport` in `packages/core/src/analyzers/nli.ts`. A pair needs two shared topic stems. The list is capped at 200 pairs, and the score threshold is 0.8. `subjectStems` and `auditScope` are exported from `contradiction.ts`.
- Web: the model is `Xenova/nli-deberta-v3-xsmall` (q8). It loads lazily through `@huggingface/transformers` ^4.3.2 inside `optionalLlmAdapter.ts`. The scorer can be injected with `setNliScorer`. The timeout is 180 s.

## Release

| Issue | Change | Commit |
| --- | --- | --- |
| #18 (part 2) | MCPB bundle (`packages/mcp-server/mcpb/manifest.json`, `scripts/mcpb/pack.mjs`), `server.json`, the release workflow `.github/workflows/release-mcp.yml`, and a README install section. `v0.1.0` is on GitHub Releases and in the MCP Registry. | merge `690d9f3` |

#7 is not in this list because it was closed without code. See the Decisions section of [open.md](open.md).

## Behavior changes to know about

- **Spec.Audit output** now shows contradiction pair counts, a quality score line, and `REQUIREMENT_SMELL` flags.
- **HTML comments:** a comment block never carries flags. This also fixed the old gap where `§` references inside comments were flagged.
- **MCP:**
  - An unknown tool name now returns a JSON-RPC -32602 error, as the spec requires. It used to return an `isError` result.
  - Validation messages now use zod 4 wording.
  - Advertised schemas now use JSON Schema 2020-12.
- **R30 duplicates** are capped at 500 flags per document, and **R37 acronyms** at 500, so a 200 KB audit stays under the MCP 1 MiB response cap.
- **Crew gate:** `augeron-gate.sh` exits 2 on `git commit` when the check finds CONTRADICTION or BROKEN_REF. Other commands exit 0. The Stop hook runs with `--report` and exits 0.
- **AI.Nli** is opt-in. The model downloads only when it runs. The main web chunk grew from 284491 to 290838 bytes. The transformers chunk (540617 bytes) loads lazily.

## Resumed sessions

| Issue | Change | Notes |
| --- | --- | --- |
| #28 | INCOSE R2 passive voice with no actor | "by default", "by design", "by convention", "by contract", "by policy" and "by hand" do not count as actors. Lowercase shall/must follow the existing modal gate. Fixtures: 4 true positives. |
| #12 (part 2) | `.augeron.json` rule config: `disable`, `disableRules`, `glossary`, `severity`, in core, the CLI (`--config` or auto-discovery, exit 2 on a bad config) and VS Code | Without a config, output is unchanged. |

## P0 hardening pass: ReDoS, OOM, and script safety

Not tracked as an issue number. The scope came from the audits in `reports/` (core engine, delivery surfaces).

| Area | Change | Commit |
| --- | --- | --- |
| Core: suppression | `DIRECTIVE` regex (cubic on runs of spaces) replaced by a linear parser with the same accepted inputs | `27b0c06` |
| Core: code spans | Backtick and link regexes in `parser.ts`, `markdown.ts`, and `citations.ts` replaced by one linear scanner, `ast/codeSpans.ts` | `27b0c06` |
| CLI: reads | `readRegularFile` refuses FIFOs, devices, and sockets, and streams at most limit+1 bytes. Used by `check`, `diff`, and `.augeron.json` (64 KiB cap) | `27b0c06` |
| CLI: run behaviour | Per-file audit in try/catch. No report on stdout when no file was checked and the run exits 2. `--output` refuses input files and is not written on exit 2. `--fail-on any,bogus` is a usage error. SARIF uses `file://` for files outside the working directory. Stdout errors other than EPIPE exit 2 | `27b0c06` |
| Scripts | `pack.mjs` refuses any output directory except `packages/mcp-server/mcpb-*`, and uses `npm.cmd`/`npx.cmd` on Windows. `augeron-gate.sh` matches `git` with global options, defaults to `$PWD/.kiro/specs`, and reports a missing `node`. `sync-skills.mjs` copies to a temp directory and swaps, and `--check` exits 2 on filesystem errors | `27b0c06` |

Behaviour changes to know about:
- **Code spans follow the CommonMark length rule.** A span closes only at a backtick run of the same length. The old regex could close on a prefix of a longer run. Output changes for some inputs, for example `` Run ``npm test` now `` no longer hides the text between the runs. See [open.md](open.md).
- **Crew gate** now blocks a commit when the specs folder is missing (fail closed).
