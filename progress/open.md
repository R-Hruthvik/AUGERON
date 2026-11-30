# Open work

## Unmerged branches

Both branches are pushed to `origin`. Their worktrees are under `/home/hruthvik9487/work/kiroween-wt/`.

### `wt/s-passive` at `229bb39`: issue #28, INCOSE R2 passive voice with no actor

- **Status:** finished by the agent, but not yet reviewed by me.
- **Agent's checks:** build, typecheck, core 582 tests and the property tests all pass.
- **Fixtures:** 4 new flags, all true positives:
  - payments §1.3a, §1.3b and §1.3c
  - PRD §1.4b
- **Decide before merging:**
  - Lowercase `shall` and `must` are flagged, because the existing modal gate counts them. Making the check uppercase-only is a one-line change.
  - "by default" counts as an actor, so a sentence containing it is not flagged. That is a false negative.
  - Any `be <word ending in -ed or -en>` counts, so "be limited to" is flagged too.
- **To resume:** check out the branch, review the diff, rerun the four checks, then merge.

### `wt/r-config` at `96d47ba`: issue #12, `.augeron.json` rule config

- **Status:** work in progress. The agent was cancelled partway through.
- **What the branch has:**
  - Core: `auditConfig.ts`, and changes to `audit.ts`, `smells.ts`, `types.ts` and `index.ts`.
  - CLI: `config.ts`, and changes to `check.ts` and `format.ts`.
  - VS Code: changes to `diagnostics.ts` and `extension.ts`.
  - Tests for all three packages.
- **Not done:**
  - It has never been built or tested as a whole.
  - The README section is missing.
- **Design brief:**
  - The config has four fields: `disable` (flag types to drop), `disableRules` (rule prefixes to drop, such as `INCOSE R24`), `glossary` (terms treated as defined), and `severity` (per flag type, used by front ends).
  - `parseAuditConfig` must never throw.
  - Without a config, output must be unchanged.
  - The CLI takes `--config`, or finds `.augeron.json` in the current directory automatically.
- **To resume:** run `npm run build`, `npm run typecheck --workspaces --if-present`, `npm test` and `npm --workspace=packages/core run test:pbt`. Fix what fails, then add the README section.

## Open issues

| Issue | What is needed |
| --- | --- |
| #7 | **Owner decision:** should a plain click run commands in System.Tool? It is easier on trackpads, but it changes product rule 1 and gets in the way of placing the caret. |
| #12 | Finish `wt/r-config`. |
| #18 (part 2) | Publish to the MCP Registry (`server.json`, `mcpName`, `mcp-publisher`) and as an `.mcpb` bundle. This needs the owner's npm and registry accounts. |
| #22 | Optional offline NLI model. `Xenova/nli-deberta-v3-xsmall` runs through transformers.js, loaded only through `optionalLlmAdapter.ts`. It may only suggest contradiction candidates; the deterministic engine makes the decision. Not started. |
| #24 | The roadmap tracking issue. |
| #28 | Review and merge `wt/s-passive`. |

## Unverified on real installs

- Whether Kiro expands `${AUGERON_HOME}` in `args` in `power-augeron/mcp.json`. If it does not, the Power's MCP server will not start.
- The Kiro Power import flow in the Powers panel.
- The VS Code extension inside a real VS Code. It was only tested against a stubbed `vscode` module.
- On a 273 KB file the core audit takes about 750 ms. Measure this on the extension host.
- How the `.kiro/hooks` matcher behaves in Kiro. It follows the style of `verify-invariants.json`.

## Follow-ups noted during review

- Quick fixes in VS Code, for example Spec.Tighten rewrites.
- The R40 unit check flags "at most 5 per user", and does not check numbers written as words.
- The quantifier-conflict check does not compare qualified objects. "All admins MAY delete accounts older than 90 days" is not flagged.
- In BCP 14 documents, MoSCoW labels are skipped only in the "X have" form.
- `README.md`'s test-count paragraph and `.kiro/specs/augeron-workbench/design.md` still name the v1 SDK and old counts.
