# Fix plan: live evaluation 2026-12-02

Source: [live-2026-12-02/EVALUATION.md](live-2026-12-02/EVALUATION.md). Tracking issue: [#49](https://github.com/R-Hruthvik/kiroween/issues/49) (pinned). Each phase issue cites its evidence.

Scores: engineering 4.8/10, hackathon 6.3/10. Submission preflight checks 6-8 fail.

Order: **A → B → C → D**. Re-run the live evaluation after C. E runs alongside.

## Verification commands (every fix)

```sh
npm run build
npm test
npm --workspace=packages/core run test:pbt
```

Hook check: `.kiro/hooks/verify-invariants.json` must still run the property suite on save. Confirm the hook file still points at `npm --workspace=packages/core run test:pbt`.

For web and CLI fixes, add the manual check listed in the issue and record the result in the Fix log.

---

## Phase A: quick fixes (under 1 h each)

**Goal:** stop silent failures and wrong exit codes. No engine change.

| Issue | Title | Files | Acceptance |
| --- | --- | --- | --- |
| [#30](https://github.com/R-Hruthvik/kiroween/issues/30) | Web: unknown commands and plain words fail silently | `packages/web/src/components/CommandLine.tsx`, `SystemToolPane.tsx`, `CommandToken.tsx`; `packages/core/src/oberon/registry.ts`, `commands.ts` | Unknown input logs an error that names the input and suggests `/help`. Off-pane token click scrolls or logs. |
| [#31](https://github.com/R-Hruthvik/kiroween/issues/31) | CLI: a path with no Markdown files exits 0 | `packages/cli/src/check.ts`; `packages/cli/tests/` | No `.md` under path gives exit 2 and `no Markdown files found under <path>`. |
| [#32](https://github.com/R-Hruthvik/kiroween/issues/32) | Crew gate: missing specs path message and `git commit-tree` match | Crew gate script (find with `grep -rn commit .kiro/hooks crew-augeron`); `README.md` | Missing path prints `specs path not found`, still exit 2 and documented. `commit-tree`/`commit-graph` not matched. |
| [#33](https://github.com/R-Hruthvik/kiroween/issues/33) | CLI: crash on closed stdout pipe (EPIPE) | `packages/cli/src/index.ts` | `augeron check ... \| head -c 0` exits with no unhandled error. |
| [#34](https://github.com/R-Hruthvik/kiroween/issues/34) | Docs: stale counts, `disableRules`, install command, H1 note, veil prompt | `README.md`; `packages/web/src/components/ThresholdVeil.tsx` | Counts match `npm test`. INCOSE R2 row. One install command. H1 note. Veil shows `Spec.Audit`, `/help`. |

## Phase B: engine precision

**Goal:** cut false positives so a flag means something. Fixture baselines change only on purpose, and each change is listed in the PR.

| Issue | Title | Files | Acceptance |
| --- | --- | --- | --- |
| [#35](https://github.com/R-Hruthvik/kiroween/issues/35) | AMBIGUOUS_TERM fires on non-normative prose | `packages/core/src/analyzers/smells.ts`, `sentences.ts`; fixture baselines in `packages/core/tests/` | Fires only with SHALL, MUST or SHOULD, or on Requirement nodes. Real-corpus count before/after recorded (baseline 126). |
| [#36](https://github.com/R-Hruthvik/kiroween/issues/36) | BROKEN_REF false positives on pseudocode and reference links | `packages/core/src/ast/citations.ts`; `analyzers/verify.ts` or `audit.ts` | `\[0]` and pure-number indices in algorithm steps skipped. `[text][id]` resolves against `[id]: url`. Tests for both. |
| [#37](https://github.com/R-Hruthvik/kiroween/issues/37) | Spec.Audit and Cite.Verify disagree on unverified claims | `packages/core/src/analyzers/audit.ts`, `verify.ts` | One shared UNVERIFIED function, or documented reason. KEP case test. |
| [#38](https://github.com/R-Hruthvik/kiroween/issues/38) | UNVERIFIED_CLAIM flags every numeric requirement (**decision first**) | `audit.ts`, `verify.ts` | Owner picks keep / lower severity / statistics-only. Then a scoped implementation issue. |

## Phase C: contradiction recall

**Goal:** catch real same-subject conflicts. Start only after B is merged.

| Issue | Title | Files | Acceptance |
| --- | --- | --- | --- |
| [#39](https://github.com/R-Hruthvik/kiroween/issues/39) | Numeric conflicts on the same requirement are missed | `packages/core/src/analyzers/contradiction.ts`; new test file in `packages/core/tests/` | Same subject, modal, verb, different number or unit flagged. Qualified clause noted, not blocking. The four `probe-contra.md` cases pass. |
| [#40](https://github.com/R-Hruthvik/kiroween/issues/40) | MUST NOT vs MAY on the same object is missed | `contradiction.ts`; `packages/core/tests/` | "MUST NOT be modified" vs "MAY modify" flagged. No new fixture false positives. |
| [#41](https://github.com/R-Hruthvik/kiroween/issues/41) | Labelled contradiction regression set | `packages/core/tests/` (labelled pairs and test) | At least 30 labelled pairs. Test prints precision and recall, and fails below thresholds. |

## Phase D: UX and MCP polish

**Goal:** findings in the log, usable mobile layout, clean MCP errors.

| Issue | Title | Files | Acceptance |
| --- | --- | --- | --- |
| [#42](https://github.com/R-Hruthvik/kiroween/issues/42) | Log lines give counts, not findings | `packages/core/src/oberon/commands.ts`; `packages/web/src/components/LogEntry.tsx`, `SystemLogPane.tsx` | Audit and Verify list first N findings with coordinates. Tighten shows before and after. |
| [#43](https://github.com/R-Hruthvik/kiroween/issues/43) | Mobile top bar takes 190 of 844 px | `packages/web/src/components/StatusLine.tsx`, `TrackLayout.tsx`, layout CSS | Top bar at most 60 px at 390×844. No horizontal overflow. Screenshots in PR. |
| [#44](https://github.com/R-Hruthvik/kiroween/issues/44) | MCP error results carry full audit, no `structuredContent` | `packages/mcp-server/src/tools.ts`, `server.ts`; `packages/mcp-server/tests/` | Errors have `structuredContent`. No full audit in error payload. Test. |
| [#45](https://github.com/R-Hruthvik/kiroween/issues/45) | Reload drops undo history (**decision first**) | `packages/web/src/state/useWorkbenchStore.ts`, `idbStore.ts` | Owner picks IndexedDB persistence or in-memory with UI note. |

## Phase E: submission (owner)

**Goal:** pass preflight checks 6-8. E1 is agent work. E2 and E3 need the owner.

| Issue | Title | Files | Acceptance |
| --- | --- | --- | --- |
| [#46](https://github.com/R-Hruthvik/kiroween/issues/46) | KIRO_USAGE.md | `KIRO_USAGE.md` (new) | Each Kiro feature maps to a file or run. Headless run described. Preflight check passes. |
| [#47](https://github.com/R-Hruthvik/kiroween/issues/47) | Public live demo URL | build output; `README.md` | Owner approves deploy. URL loads. No console errors on manual check. |
| [#48](https://github.com/R-Hruthvik/kiroween/issues/48) | Demo video under 3 minutes | `README.md` | Under 3 min. Shows `Spec.Audit`, CLI gate, Kiro headless call. |

---

## Fix log

| Issue | Branch | Commit | Verified | Notes |
| --- | --- | --- | --- | --- |
| #30 | wt/a-web | 403d867 | Headless Chrome: `Spec.Bogus`, `Help`, `spec.audit` each log one error with a hint | Off-screen token click not changed |
| #31 | wt/a-cli | 2372268 | Empty dir exits 2 with "no Markdown files found"; 3 new CLI tests | |
| #32 | wt/a-cli | 667cb63 | 9 gate cases by hand, all expected exit codes | `git -C dir commit` still not matched |
| #33 | wt/a-cli | cc61954 | `check ... \| head -c 0` prints no EPIPE trace | |
| #34 | wt/a-docs | 6155671 | README counts, INCOSE R2 row, `npm ci`, § note, design.md SDK | Veil `/audit` kept: it is a real alias |
| #46 | wt/a-docs | 55ab971 | KIRO_USAGE.md with transcript-backed counts | Demo URL and video still TODO |
| #36 | wt/b-refs | 1396321 | Corpus BROKEN_REF 7 -> 0; 4 new tests | |
| #35 | wt/b-vague | 4ceea58 | Corpus AMBIGUOUS_TERM 126 -> 8; recall case still flagged | Lowercase `must` in prose still passes the gate |
| #37 | wt/b-unverified | fa41d27 | One shared unverified-claim function; agreement test | KEP mismatch did not reproduce at HEAD |
| #38 | wt/b-unverified | f441ae5 | Custom spec UNVERIFIED 4 -> 0; RFC demo 7 -> 2; PRD 6 -> 2 | Decision: requirement targets are not claims |
| #41 | wt/c-numeric | 87fcbd4 | Labelled set 34 pairs: P 0.78 -> 1.00, R 0.41 -> 1.00 | |
| #39 | wt/c-numeric | 3c1d69c, 5df5682 | probe-contra 1/4 -> 3/4; 500-flag cap; 2000-sentence doc 0.49 s | |
