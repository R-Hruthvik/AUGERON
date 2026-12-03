# Open work

## Unmerged branches

None. `wt/s-passive` (#28) and `wt/r-config` (#12) were resumed and merged.

## Open issues

None. #24, the roadmap, is closed as completed.

## Decisions

| Issue | Decision |
| --- | --- |
| #7 | A plain click in System.Tool places the caret and does not run commands. Product rule 1 stays. Middle-click and Ctrl/Cmd-click run commands. Closed as not planned, with no code change. Reasons: System.Tool is an editable pad, Ctrl/Cmd-click works on trackpads, and keyboard users press Enter on a focused token (WCAG 2.1.1). The System.Tool hint names the modifier click (`packages/web/src/components/SystemToolPane.tsx:87`). Reopen #7 if trackpad users still struggle. |

## How to cut the next MCP release

1. Bump the version in `packages/mcp-server/package.json`, `packages/mcp-server/mcpb/manifest.json` and `server.json`. `scripts/mcpb/pack.mjs` checks that they match.
2. Push a `v*` tag. The v0.1.0 dry run (`workflow_dispatch`, run 46804668226) passed before the tag. The bundle ships on GitHub Releases, and the MCP Registry publish uses GitHub OIDC. No npm account is needed.

## Unverified on real installs

- The MCPB bundle in a real MCPB client, for example Claude Desktop. Not yet checked: the install itself, and whether `${__dirname}` expands there. A stdio smoke test of the downloaded bundle passed (`initialize`, `tools/list` with 5 tools, and `augeron_verify_audit`).

- The VS Code `.augeron.json` reload on save. Only `toDiagnostics` with a config is unit-tested.

- Whether Kiro expands `${AUGERON_HOME}` in `args` in `power-augeron/mcp.json`. If it does not, the Power's MCP server will not start.
- On real Kiro Crew (#29), these were checked only by reading the config and by running the gate by hand:
  - Whether Crew expands `${AUGERON_HOME}`.
  - Whether the `@augeron` grant works for `spec-reviewer`.
  - Whether `kirocrew` accepts the manifest in `crew-augeron/app.json`.
  - Whether the Task Runner test step runs.
  - Whether Crew's Stop hook accepts the output format of `augeron-gate.sh --report`.
- The Kiro Power import flow in the Powers panel.
- The VS Code extension inside a real VS Code. It was only tested against a stubbed `vscode` module.
- On a 273 KB file the core audit takes about 750 ms. Measure this on the extension host.
- How the `.kiro/hooks` matcher behaves in Kiro. It follows the style of `verify-invariants.json`.

## Follow-ups noted during review

- Quick fixes in VS Code, for example Spec.Tighten rewrites.
- `AI.Nli` gives one advisory false positive on the RFC default document: §1.1a and §2.1b at 0.92.
- The R40 unit check flags "at most 5 per user", and does not check numbers written as words.
- The quantifier-conflict check does not compare qualified objects. "All admins MAY delete accounts older than 90 days" is not flagged.
- In BCP 14 documents, MoSCoW labels are skipped only in the "X have" form.
- `README.md`'s test-count paragraph and `.kiro/specs/augeron-workbench/design.md` still name the v1 SDK and old counts.

## Open after the P0 hardening pass (commit `27b0c06`)

These came up during the pass. They are not blockers for merge, but each needs a decision.

| Area | Item | Why it matters |
| --- | --- | --- |
| Crew gate | Payload shape is unverified. The gate reads `tool_input.command` when present and checks the whole input otherwise. | Crew's real event format is not in the repo. The field names come from the brief. |
| Crew gate | An `fs_write` event whose text mentions `git commit` is blocked when the spec fails, because it has no `command` field. | Blocks writes, not only commits. Fix by filtering on tool name, once the payload is known. |
| Crew gate | `git log --grep "git commit"` is blocked, because the quoted text matches. | Small false positive. |
| Crew gate | No `.kiro/specs` folder means every `git commit` is blocked. | Intended by the fail-closed rule. Repos without specs cannot commit while the hook is on. |
| `pack.mjs` | On Windows, `shell: true` joins arguments without quoting, so a repo path with a space fails. | Add a space to the rejected characters, or quote the arguments. Not tested on Windows. |
| CLI SARIF | Files outside the working directory now get an absolute `file://` URI. | This puts the local path into the report. The alternative was an invalid `../` URI. Decide which to keep. |
| CLI `--output` | The guard checks, then writes, so a race is not closed. A dangling symlink to a missing input creates that file. | Low risk. Does not overwrite an existing input. |
| Core code spans | Output changes for inputs where the old regex closed a span on a prefix of a longer run. | Affects citation and claim checks on unusual backtick input. Review the change before the next release. |
| Core timing | The 50,000-backtick parse is 18.6 ms, against a 20 ms target. | Little margin on a loaded machine. The tests use a 100 ms budget. |
| Audit items outside this pass | `reports/` lists MCP M-1 to M-9, VS Code V-1 to V-7, README R-1, Kiro K-1 to K-5, and distribution D-1 to D-3. | Not in this prompt. The `reports/` folder is untracked and was not committed. |
