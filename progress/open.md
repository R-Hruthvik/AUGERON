# Open work

## Unmerged branches

None. `wt/s-passive` (#28) and `wt/r-config` (#12) were resumed and merged.

## Open issues

| Issue | What is needed |
| --- | --- |
| #7 | **Owner decision:** should a plain click run commands in System.Tool? It is easier on trackpads, but it changes product rule 1 and gets in the way of placing the caret. |
| #18 (part 2) | Publish to the MCP Registry (`server.json`, `mcpName`, `mcp-publisher`) and as an `.mcpb` bundle. This needs the owner's npm and registry accounts. |
| #24 | The roadmap tracking issue. |

## Unverified on real installs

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
