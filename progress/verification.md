# Verification

## Release v0.1.0 (#18 part 2, merge `690d9f3`)

| Check | Result |
| --- | --- |
| Dry run, `workflow_dispatch`, run 46804668226 | success |
| Tag `v0.1.0`, run 46804788932 | success |
| Release asset `augeron-mcp-0.1.0.mcpb` | 2,402,190 bytes, sha256 `87d7c1402f3a349caf56833dd954553ca8926e92829fa8e723b57b06a963f8d7` |
| MCP Registry, `io.github.R-Hruthvik/augeron` 0.1.0 | Same sha256 as the asset |
| Downloaded bundle over stdio | `initialize` works, `tools/list` returns 5 tools, `augeron_verify_audit` returns a result |
| Install through a real MCPB client | Not run. See [open.md](open.md). |

The release asset, both run conclusions and the registry entry were checked with `gh` and the registry API during the close-out. The stdio smoke test was reported by the operator and was not run again.

## Issue #7 check (no code change)

| Check | Result |
| --- | --- |
| System.Tool hint names the modifier click | `packages/web/src/components/SystemToolPane.tsx:87`, using `MOD_KEY` from `packages/web/src/platform.ts:13` |
| System.Tool is an editable pad | `SystemToolPane.tsx:97` is a `textarea` |
| Keyboard runs a focused token | `packages/web/src/components/CommandToken.tsx:61-67` runs on Enter |

Docs only, so no tests were run.

## Master at `b1abd62`

| Check | Result |
| --- | --- |
| `npm run build` | exit 0 |
| `npm run typecheck --workspaces --if-present` | exit 0 |
| `npm test` | core 626, CLI 77, MCP 107, VS Code 26: all pass |
| `npm --workspace=packages/core run test:pbt` | 8/8, covering INV-1 to INV-5 |
| GitHub Actions `CI` | success on `2f07a01` |
| Kiro hook check | exit 0 |

### Crew gate, run by hand

| Case | Exit code |
| --- | --- |
| `git commit` with bad specs | 2 |
| Non-commit command | 0 |
| `git commit` with clean specs | 0 |
| `--report` (Stop hook) | 0 |
| `dist` missing | 2 |

### NLI, Node check

| Case | Score |
| --- | --- |
| Payments fixture, both contradictions | 1.00 and 0.98 |
| "30 days" vs "90 days" | 0.99 |

### NLI, headless Chrome

| Case | Result |
| --- | --- |
| First `AI.Nli` run, including the model download | about 10 s |
| Second run | about 2 s |
| RFC default document | one advisory false positive: §1.1a and §2.1b at 0.92 |

### Build output

| File | Size |
| --- | --- |
| Main chunk, before #22 | 284491 bytes |
| Main chunk, after #22 | 290838 bytes |
| Lazy transformers chunk | 540617 bytes |
| ort wasm, emitted to `dist` | 26.9 MB, loaded lazily |

## Master at `d227430`

| Check | Result |
| --- | --- |
| `npm run build` | exit 0 |
| `npm run typecheck --workspaces --if-present` | exit 0 |
| `npm test` | core 551, CLI 54, MCP 107, VS Code 16: all pass |
| `npm --workspace=packages/core run test:pbt` | 8/8, covering INV-1 to INV-5 |
| GitHub Actions `CI` | success |
| GitHub Actions `Spec lint` | success, including the SARIF upload to code scanning |
| Kiro hook command on `.kiro/specs` | exit 0, 21 findings in 4 files, none of them CONTRADICTION or BROKEN_REF |

## How test counts grew

| Stage | Core | CLI | MCP | VS Code |
| --- | --- | --- | --- | --- |
| Start (`bf2917d`) | 309 | – | 81 | – |
| PR #27 merged | 413 | 43 | 107 | – |
| `d227430` | 551 | 54 | 107 | 16 |
| Now (`b1abd62`) | 626 | 77 | 107 | 26 |

## Analyzer coverage probe

The same 16 one-line defect probes were run against `packages/core/dist`.

| Version | Caught |
| --- | --- |
| `bf2917d` (start) | 4/16 |
| `d227430` | 15/16. Passive voice is the miss, and it is fixed on `wt/s-passive`. |

## Fixture flag counts

These stayed the same through every merge, except where noted. #38 changed the UNVERIFIED counts only: a number inside a requirement sentence is no longer flagged.

| Fixture | Flags |
| --- | --- |
| Payments spec | CONTRADICTION 6, BROKEN_REF 1. UNVERIFIED 4 before #38, 0 after (its numbers sit in modal sentences). Score 50 -> 56. |
| KEP template | 0 AMBIGUOUS_TERM and 0 UNVERIFIED_CLAIM. R37 adds one flag, "GA" undefined, which is a true positive under the rule. |
| RFC sample | UNVERIFIED 7 before #38, 2 after. AMBIGUOUS 0, CONTRADICTION 4, BROKEN_REF 1 (unchanged). Score 68 -> 74/100. |
| PRD sample | UNVERIFIED 6 before #38, 2 after. AMBIGUOUS 0, plus R26 "100 %" (true positive). Score 87 -> 92/100. |

## Web, measured on the production build

| Check | Before | After |
| --- | --- | --- |
| Lighthouse Performance | 88 | 98 |
| Lighthouse Accessibility | 100 | 100 |
| Lighthouse Best Practices | 100 | 100 |
| Lighthouse SEO | 82 | 100 |
| CLS | 0.186 | 0 |
| axe-core, workbench after Spec.Audit | 1 serious + 19 moderate | 0 |

## Live checks in an isolated headless Chrome

- `Doc.Open`:
  - Loading works through drag-and-drop and through the file picker.
  - A PNG, a 205 KB file and an empty file are each refused with a log error.
  - Undo restores the previous document.
- A dropped spec shows 2 SMELL flags after Spec.Audit, and the document survives a reload through IndexedDB.
- `Doc.Compare` against an older draft logs `15 new flags, 0 resolved, 28 added, ... Score 90 -> 69`.
- Review comments:
  - Commenting on §1.1a shows a COMMENT note in the margin.
  - The comment survives a reload.
  - `Review.Resolve(c1)` works.
  - axe reports 0 violations.
- The MCP stdio smoke test:
  - Lists 5 tools, all with `readOnlyHint: true`.
  - Returns REQUIREMENT_SMELL and AMBIGUOUS_TERM flags in `structuredContent`.

## Performance

A 195 KB document parses in 31 ms and audits in 123 ms, measured on Node at the start.

## P0 hardening pass (commit `27b0c06`)

Final run, after the commit, on the same tree:

| Check | Result |
| --- | --- |
| `npm run build` (all workspaces, including web) | exit 0 |
| `npm test` (all workspaces) | core 678 in 50 files, CLI 115 in 5, mcp-server 108 in 4, VS Code 26 in 2. Total 927, 0 failed |
| `npm --workspace=packages/core run test:pbt` | 8 of 8 |
| `node scripts/crew/sync-skills.mjs --check` | exit 0 |
| `augeron-gate.sh` with `git -C . commit -m test` and a failing spec | exit 2 |
| `node scripts/mcpb/pack.mjs .` | exit 2, the message says it refused, and `git status` is unchanged |

Core test counts before this change were not recorded at the start. `README.md` listed 626. CLI before was 80 in 4 files.

Timings, median of 5 after a warm-up, from `parseDocument` on the built core:

| Input | Before (HEAD) | After |
| --- | --- | --- |
| `<!-- augeron-disable` + 4,000 spaces + `x` | 9,022 ms (suppression pass alone, measured earlier) | 0.53 ms |
| same with 10,000 spaces | more than 100 s per call (subagent run, timed out) | 0.19 ms |
| `x` + 50,000 backticks + ` text` | 5,897 ms | 18.6 ms (target under 20 ms, small margin) |
| 50,000 backticks, no prefix | 640 ms | 0.6 ms |
| 50,000 `[` | 7,836 ms | 4.6 ms |
| `[a](` x 20,000 | 1,919 ms | 6.9 ms |

Not run: real Windows, a real Crew hook payload, and a real MCPB client.
