# Verification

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
| Now | 551 | 54 | 107 | 16 |

## Analyzer coverage probe

The same 16 one-line defect probes were run against `packages/core/dist`.

| Version | Caught |
| --- | --- |
| `bf2917d` (start) | 4/16 |
| `d227430` (now) | 15/16. Passive voice is the miss, and it is fixed on `wt/s-passive`. |

## Fixture flag counts

These stayed the same through every merge, except where noted.

| Fixture | Flags |
| --- | --- |
| Payments spec | CONTRADICTION 6, BROKEN_REF 1 |
| KEP template | 0 AMBIGUOUS_TERM and 0 UNVERIFIED_CLAIM. R37 adds one flag, "GA" undefined, which is a true positive under the rule. |
| RFC sample | UNVERIFIED 7, AMBIGUOUS 4, CONTRADICTION 4, BROKEN_REF 1. Score 69/100. |
| PRD sample | UNVERIFIED 6, AMBIGUOUS 1, plus R26 "100 %" (true positive) |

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
