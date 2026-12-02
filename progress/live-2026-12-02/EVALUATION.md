# Augeron evaluation, 2026-12-02

Two reviewers, one report. Reviewer A is a hackathon examiner (Kiroween 2026). Reviewer B is a requirements-engineering and devtools expert. Neither built the app. Every score cites evidence. File references are to the files in this folder unless marked otherwise. Repo paths are relative to the worktree root.

Style note: `skill::caveman` and `skill::ponytail` failed to load (permission request failed, three attempts). Style was applied by hand: terse, fragments, numbers kept.

Evidence sources:
- `web.md`, `engine.md`, `integrations.md`, `custom-spec.md`, `probe-contra.md`, `recall-injected.md`, `shots/*.png`.
- Maintainer spot-checks (treated as facts): probe-contra 1 of 4 caught; ietf-no-vary-search:346-372 and rfc-2000:178 BROKEN_REF false positives; rfc-1210 43 of 52 flags AMBIGUOUS_TERM; preflight checks 6-8 FAIL, checks 1-5 PASS.
- Repo: `README.md`, `progress/verification.md`, `progress/open.md`, `packages/core/src/analyzers/`.
- Corpus specs (`/tmp/live/specs/`, 11 files) are outside the repo and are not committed.

---

## 1. Summary of live tests

| Area | How it was tested | Result |
|---|---|---|
| Fresh clone, README quickstart | `git clone --depth 1`, then `npm install`, `npm run build`, `npm test`, `npm run dev`, `npm run start:mcp` (integrations.md step 1) | Pass. install 54 s (1 critical dev-only advisory, not in README), build 2 s, test 8 s (core 626, cli 77, mcp 107, vscode 26), dev server HTTP 200, MCP ready on stdio. |
| Released MCPB v0.1.0 | `gh release download`, sha256 compared to release asset and MCP Registry `fileSha256` (integrations.md step 2) | Pass. Both sha256 `87d7c140…f8d7`. `server/tools.js` byte-identical to fresh build. |
| MCP tools over stdio | 14 JSON-RPC calls, good and bad input (integrations.md step 2) | Pass with notes. Limits enforced (2.44 MB rejected in 31-38 ms, 11-stage pipeline rejected). Error payloads carry full audit (about 12 KB). Empty markdown accepted silently. |
| Real Kiro CLI 3.8.1 headless | `kiro-cli chat --no-interactive --trust-tools=@augeron`, payments spec (integrations.md step 3) | Pass. Agent called `augeron_verify_audit`, got the same 3 contradiction pairs and 1 broken ref as a direct call. Model misread the § scheme. |
| `augeron check` CLI | About 20 cases: formats, exit codes, `--fail-on`, `--config`, bad config, invalid UTF-8 (integrations.md step 4) | Mostly pass. A folder with no `.md` exits 0 with "0 findings in 0 files". |
| Crew gate script | 9 cases (integrations.md step 5) | 8 of 9 correct. Missing specs path blocks every commit with the wrong message. `git commit-tree` also blocks. |
| Web first-time user, desktop | Headless Chrome over CDP: veil, command pad, middle-click, Ctrl-click, keyboard, help, undo (web.md steps 1-3) | Core flow works. Silent failures on unknown token and plain `Help`. |
| Web bring-your-own spec | Paste via `Edit.Source`, KEP template (125 nodes), 326 KB (1250 nodes), garbage input (web.md steps 4, 6) | Pass. 326 KB reparse 3.3 s. Garbage input ran no script. Spec.Audit and Cite.Verify disagree on the KEP doc. |
| Web persistence | Reload with a document loaded (web.md step 6) | Document text persists (localStorage). Undo history is lost on reload. |
| Web mobile 390×844 | Device metrics override (web.md step 7, shots/web-05-mobile.png) | No horizontal overflow. Top bar wraps to about 190 px of 844 px. Log and tool pane are below the fold. |
| Web keyboard | Tab order, focus ring, Enter on tokens, view hotkeys (web.md step 5) | Pass. Visible 4 px focus ring. |
| Web accessibility | axe-core 4.10.3, 390 px, brief doc (web.md step 8); verification.md | 0 violations. 61 nodes "incomplete" for color-contrast, 6 for aria-prohibited-attr. Desktop not scanned by testers. |
| Engine precision, real specs | 11 public specs, 228 flags, 40 hand-labeled sample plus 21 in-scope Kiro requirement flags exhaustively (engine.md step 3, 3b) | Strict 3/40 = 7.5% (95% CI about 2-19%). Lenient (with debatable) 16/40 = 40%. In-scope Kiro strict 2/21 = 9.5%. Single rater. |
| Engine recall, injected | 12 defects injected into k8s-1412 copy (engine.md step 4, recall-injected.md) | 6/12 strict. Contradiction pairs 0/2. Missed: escape clause, compound SHALL, verbatim duplicate. |
| Custom spec | 676-byte planted spec, 2 broken refs, 2 latency or retention conflicts (custom-spec.md, web.md step 4) | Both broken refs caught. 0 CONTRADICTION. 4 of 6 flags were "no citation" noise on numbers. |
| Contradiction probe | 4 same-subject conflicts (probe-contra.md) | 1 of 4 (maintainer spot-check). |
| Scale and determinism | 953 KB over 6 files; rfc-2094 run 3× (engine.md step 6-7) | Identical output across runs. 0.39 s wall, 108 MB RSS. Single 953 KB file rejected with exit 2 (200 KB cap). |
| Repo claims | README, verification.md, open.md, preflight (repo docs, maintainer) | Test counts in README stale. Preflight checks 6-8 FAIL (no live demo URL, no demo video, no KIRO_USAGE.md). Checks 1-5 PASS. |

---

## 2. Good for users today?

| User | Verdict | Why |
|---|---|---|
| Spec reviewer in the web UI | **Conditional, leaning no.** Usable as a first-pass navigator, not as a review sign-off. | Navigation, views, and undo work (web.md step 3). Contradiction recall is poor (1/4 probe, 0/2 injected pair, 0 firings on 228 real flags). 55% of flags are AMBIGUOUS_TERM, and 19 of 20 sampled were false positives (engine.md step 3). Reviewer must read the whole spec anyway. README:60 says "treat each flag as a prompt to look", which is honest, but the product promise is "check them by typing" (web.md, veil). |
| CI user of `augeron check` | **No as a blocking gate. Conditional as an advisory report.** | The repo's own hook uses `--fail-on CONTRADICTION,BROKEN_REF` (README:126). BROKEN_REF is 0/7 precise (ietf-no-vary-search:346-372, rfc-2000:178), so a spec that is correct can fail the build. CONTRADICTION misses most real conflicts, so a green gate means little. A folder with no `.md` passes silently (integrations.md step 4). |
| Kiro / MCP user | **Conditional yes.** Good for read-only checks you can verify by eye. | MCP tools work, are read-only, and the released bundle matches the build (integrations.md step 2). Headless Kiro CLI ran the tool and returned the right result (step 3). Same noise and miss rates as the web UI apply. |
| Hackathon judge | **Not yet.** Submission fails preflight checks 6-8. | No live demo URL, no demo video, no KIRO_USAGE.md (maintainer spot-check). The Kiro integration itself is broad (section 4). |

---

## 3. Requirements-engineering and devtools expert scorecard

Weights sum to 100. Overall = sum of (score × weight) / 100.

| # | Area | Weight | Score /10 | Evidence |
|---|---|---|---|---|
| 1 | Engine correctness (precision) | 15 | 3 | Strict 3/40 sampled (7.5%); in-scope Kiro strict 2/21 (9.5%). engine.md step 3. BROKEN_REF 0/7. |
| 2 | Engine recall | 10 | 4 | 6/12 injected defects strict. Defects are surface patterns (TBD, "fast", "shall be rejected", "and/or"). engine.md step 4. |
| 3 | Contradiction detection | 15 | 3 | 1/4 probe (maintainer). 0/2 injected pairs. 0 CONTRADICTION firings on 228 real flags. custom-spec.md gets 0 strict. The RFC default doc does get 4 (verification.md). Detector works on some same-subject quantifier pairs only (contradiction.ts scope). |
| 4 | Noise / signal | 10 | 2 | 3.25 flags per 1000 words. AMBIGUOUS_TERM 126/228 (55%). rfc-1210: 43 of 52 flags AMBIGUOUS_TERM (non-normative prose). 19/20 sampled AMBIGUOUS_TERM were FP. |
| 5 | Determinism and performance | 5 | 8 | Identical JSON/text over 3 runs (engine.md step 6). 953 KB over 6 files in 0.39 s. 326 KB, 1250 nodes in 3.3 s. Minus: stdout EPIPE crashed node with unhandled error (engine.md step 6, tester's own `| head`, a real but minor gap). |
| 6 | Integrations (MCP, CLI, Kiro, Crew) | 10 | 7 | MCP 5 tools correct, bundle sha matches registry (integrations step 2). Headless Kiro run correct (step 3). Crew 8/9 correct, but missing specs path blocks every commit (step 5, case G). CLI empty-dir silent pass (step 4). |
| 7 | Web UX, first-time user | 10 | 5 | Clear entry copy, good empty-state text, hint on how to run commands (web.md). Silent failures on `Spec.Bogus` and plain `Help` (web.md step 2). Veil prompt shows `/audit`, samples use `Doc.Load(rfc)` (web-01-entry.png). Counts-only log lines (web.md). |
| 8 | Accessibility | 5 | 6 | Keyboard path works, focus ring visible (web.md step 5). axe 0 violations at 390 px (web.md step 8). Minus: 61 color-contrast "incomplete", 6 aria-prohibited-attr, desktop not scanned, console errors not captured (web.md). |
| 9 | Docs accuracy | 5 | 5 | README:26 says 212 core tests in 21 files and 35 mcp tests; measured 626 in 45 and 107 in 4 (integrations step 1). `disableRules` table omits INCOSE R2, but it works (integrations step 4). Quickstart `npm install` vs Kiro `npm ci`. § scheme for H1 undocumented. |
| 10 | Engineering quality (tests, invariants, purity) | 10 | 8 | 626 core tests, 8/8 property tests (verification.md). Core has no DOM or node:fs imports (grep clean; hits were comments). No `any` in core code. Determinism rule kept (no Math.random or Date.now in core/src). Minus: web package has no test script (README). 1 critical dev-only npm advisory, not mentioned in README. |
| 11 | Security and robustness | 5 | 7 | Garbage input (script tag, javascript: link, RTL) ran no script (web.md step 6). 200 KB cap enforced across CLI and MCP (integrations step 2, 4). zod validation on MCP inputs. Minus: MCP error payloads carry about 12 KB of audit, no structuredContent on errors, Crew gate regex matches `git commit-tree` (integrations step 5, case H). |

Weighted overall:
(3×15 + 4×10 + 3×15 + 2×10 + 8×5 + 7×10 + 5×10 + 6×5 + 5×5 + 8×10 + 7×5) / 100
= (45 + 40 + 45 + 20 + 40 + 70 + 50 + 30 + 25 + 80 + 35) / 100
= **480 / 100 = 4.8 / 10**

Read: the Kiro and devtools plumbing is solid. The core analysis is not yet good enough for users to trust its flags or its silence.

---

## 4. Hackathon examiner scorecard (Kiroween 2026)

Criteria and weights are typical hackathon criteria. The actual Kiroween rubric was not in the repo, so weights are assumed and stated here.

| Criterion | Weight | Score /10 | Evidence |
|---|---|---|---|
| Potential value | 20 | 7 | Clear problem statement (README:3). Spec review is a real need. Value is capped by precision (section 3, row 1). |
| Implementation and technical quality | 25 | 7 | 626 core tests, pure deterministic core, three surfaces share one engine (README, verification.md). Analyzer quality is the weak part. |
| Use of Kiro | 20 | 8 | Hooks: `.kiro/hooks/augeron-spec-check.json`, `verify-invariants.json`. Steering: `architecture.md`, `oberon-nls-grammar.md`, `product.md`. Skill: `.kiro/skills/kiroween-preflight`. MCP config: `.kiro/settings/mcp.json`. Kiro Power (`power-augeron/`, README:164), Crew App and gate (README:195-244). Headless CLI verified (integrations step 3). Uses Kiro in many surfaces, not a token gesture. |
| Design and UX | 15 | 6 | Clean two-track layout (shots/web-02 and web-03). Good hint text. Mobile top bar wraps to about 190 px (web-05). Veil prompt copy mismatch (web-01). Silent failures (web.md). |
| Presentation and submission completeness | 20 | 3 | Preflight checks 6-8 FAIL: no live demo URL, no demo video, no KIRO_USAGE.md (maintainer). Checks 1-5 PASS. |

Overall (weighted): 0.20×7 + 0.25×7 + 0.20×8 + 0.15×6 + 0.20×3 = 1.40 + 1.75 + 1.60 + 0.90 + 0.60 = **6.25 / 10 → 6.3 / 10**.

**Pass/fail on submission blockers: FAIL.** Three blockers (demo URL, demo video, KIRO_USAGE.md) are open. Each is a deliverable, not a code bug. Fixable in a day, except the recording.

---

## 5. Top 10 issues by user impact

Severity: Critical (core promise broken), High (wrong output a user acts on), Medium (friction or misleading), Low.

**1. Critical. Contradiction detection misses real conflicts.**
- Evidence: probe-contra 1/4 (maintainer). Injected pair D01 and D02 missed (recall-injected.md). 0 CONTRADICTION across 228 real-spec flags (engine.md step 2). Custom spec: 100 ms vs 250 ms (qualified, see section 7) and 3 vs 5 retries, 15 vs 60 minutes, MUST NOT vs MAY (probe-contra) missed.
- Fix: widen `packages/core/src/analyzers/contradiction.ts` to compare numeric values on the same subject across sections, including `at most N` vs `N` and time units. Add a MUST NOT vs MAY rule on the same object. Add a labeled contradiction test set in `packages/core/tests/` and gate on it.
- Quick (<1h): No. Days.

**2. High. AMBIGUOUS_TERM fires on non-normative prose.**
- Evidence: 126 of 228 flags (engine.md). rfc-1210 has 43 of 52 flags here (maintainer). 19/20 sampled FP, e.g. rfc-1210:67 "simple abstractions", rfc-2094:685 "intuitive". README:60 says requirement smells need a modal keyword, but AMBIGUOUS_TERM is not scoped that way, so the docs and behavior disagree.
- Fix: run AMBIGUOUS_TERM only on sentences with SHALL, MUST, or SHOULD, or on Requirement-role nodes. Skip informative and example sections. Expect most of 126 flags to vanish.
- Quick (<1h): No. Half a day, with tests.

**3. High. BROKEN_REF false positives.**
- Evidence: 6 flags on pseudocode indices ietf-no-vary-search:346, 348, 352, 354, 370, 372 (maintainer confirmed 346-372). rfc-2000:178 flags `[RFC 1445][1445]`, a valid reference link defined at line 324 (engine.md). 0/7 precise. Fails the repo's own CI gate.
- Fix: skip brackets in code and pseudocode. Resolve reference-style links against definitions before flagging. Limit BROKEN_REF to § coordinates.
- Quick (<1h): Partly. The pseudocode skip is under an hour. Reference-link resolution is 1-2h.

**4. High. Silent failures in the web command line.**
- Evidence: `Spec.Bogus` logs nothing. Plain `Help` (no slash) logs nothing. Middle-click on an off-pane token does nothing (web.md step 2). Only `View.Spec()` gets an error line.
- Fix: log "Unknown command: X" and "Type /help or a Module.Action token" for every unrecognized input. Scroll the token into view, or log "token is off screen" on a failed click.
- Quick (<1h): Yes.

**5. High. Submission blockers open.**
- Evidence: preflight checks 6-8 FAIL. No live demo URL, no demo video, no KIRO_USAGE.md in repo (checked: `ls KIRO_USAGE.md` missing, README has no demo link).
- Fix: write `KIRO_USAGE.md` from the hooks, steering, MCP, Power, Crew, and headless-run evidence. Host the workbench at a public URL (`npm run build` plus a static host). Record a 2-3 minute demo that runs `Spec.Audit`, the CLI gate, and the Kiro headless call.
- Quick (<1h): KIRO_USAGE.md, yes. Live URL and video: No.

**6. High. `augeron check` passes silently on a folder with no Markdown.**
- Evidence: `check cli/nomd` (only `notes.txt`) printed "0 findings in 0 files", rc 0 (integrations step 4). Same in CI, a typo in the path turns the gate green.
- Fix: exit 2 with "no Markdown files under <path>" when a path yields zero `.md` files. Keep 0 only when files were read and none had findings.
- Quick (<1h): Yes.

**7. Medium-high. Crew gate blocks every commit when the specs folder is missing, and its regex is too loose.**
- Evidence: case G rc 2 with message "Fix the CONTRADICTION or BROKEN_REF findings", which is wrong for a missing folder (integrations step 5). Case H: `git commit-tree abc` blocked (rc 2). Regex matches `git commit` in any command text.
- Fix: test that the specs path exists before running. Print "specs folder not found: <path>". Anchor the regex to `git commit` followed by a space or end of string, not `-tree`.
- Quick (<1h): Yes.

**8. Medium. Spec.Audit and Cite.Verify disagree.**
- Evidence: KEP template, Spec.Audit "1 flag on 1 node" (UNVERIFIED), Cite.Verify "Unverified claims: 0" (web.md step 5).
- Fix: have Cite.Verify and Spec.Audit call the same UNVERIFIED function, or document why the counts differ. Add a test with the KEP case.
- Quick (<1h): Probably not. 1-2h, including the cause.

**9. Medium. Log lines report counts, not findings.**
- Evidence: "16 flags on 10 nodes", "Broken references: 1", "Tightened 2 node(s): §1.1b, §3.1b" with no before or after text and no coordinate list (web.md step 3). The user must hunt in the document.
- Fix: list the first N findings in the log, each with coordinate and one-line message, and make the coordinate a clickable focus link. Show before and after for Spec.Tighten.
- Quick (<1h): No. 1-3h.

**10. Medium. Entry and layout friction, plus stale docs.**
- Evidence: veil prompt reads `/audit` (web-01-entry.png), but the sample links are `Doc.Load(rfc)` and the pad uses bare `Spec.Audit`. Mobile top bar takes about 190 px of 844 (web-05). README:26 test counts stale. `disableRules` table omits INCOSE R2 (integrations step 4).
- Fix: change veil copy to the real syntax (`Spec.Audit`, `/help`). Collapse top bar into one row under 600 px. Update README counts from `npm test` output and add the INCOSE R2 row.
- Quick (<1h): Copy and README, yes. Mobile layout, No.

Also open, below top 10: stdout EPIPE crash (engine.md step 6), MCP error payloads carry full audit with no structuredContent (integrations step 2), and the npm critical advisory in a dev dependency (integrations step 1).

---

## 6. What is genuinely strong

1. **Deterministic, offline core.** rfc-2094 gave byte-identical JSON and text over 3 runs (engine.md step 6). No `Math.random` or `Date.now` in `packages/core/src`. 953 KB over 6 files in 0.39 s (engine.md step 7).
2. **Released bundle verified end to end.** Release asset sha256 `87d7c140…f8d7` matches the MCP Registry `fileSha256`. `server/tools.js` is byte-identical to a fresh build (integrations.md step 2).
3. **Headless Kiro run works.** `kiro-cli chat --no-interactive --trust-tools=@augeron` called `augeron_verify_audit` and got the same 3 pairs and 1 broken ref as a direct MCP call (integrations step 3).
4. **Fresh-clone quickstart works.** Build 2 s, 626 core tests in 8 s, dev server HTTP 200, MCP ready on stdio (integrations step 1).
5. **Views are non-destructive and undo works.** `View.Spec(a)` reported "Visible nodes: 32. Hidden nodes: 0." with undo count unchanged. `Spec.Tighten` then `System.Undo` restored the previous snapshot (web.md step 3). Garbage input ran no script (web.md step 6).

---

## 7. Where the testers may be wrong or unfair

Fair in both directions:

- **Single rater.** Engine labels were made by one tester with no second rater (engine.md caveats). Strict and lenient numbers bracket the uncertainty. Some "debatable" calls, such as viewgraph "200ms" as an unsupported claim, could go either way. Treat 7.5% as a range, not a point estimate.
- **Corpus is mostly non-requirement docs.** 3 KEPs, 3 RFCs, 2 IETF drafts, plus 3 Kiro requirement files (407-1,556 words). Augeron targets requirement specs. Its precision on RFC rationale prose is a fair problem, but the in-scope Kiro sample is only 21 flags.
- **README is more careful than the testers allowed.** README:60 says checks are heuristic, "treat each flag as a prompt to look". Some FP complaints are about expected heuristic noise. Still, AMBIGUOUS_TERM is not scoped to modal sentences as the docs suggest for smells.
- **Custom-spec contradictions are not all strict.** "within 100 ms at p99" vs "within 250 ms at p99 under peak load" is a qualified second clause, so it is a possible conflict, not a strict contradiction. The 7 years vs 30 days pair is not a contradiction at all: hot storage versus archive is a plausible reading of the spec (the spec itself says "archive service"). The honest count is 0 of 1 strict, not 0 of 2. The probe-contra cases (3 vs 5 retries, 15 vs 60 minutes, MUST NOT vs MAY) are clean, unqualified conflicts, and they are the stronger evidence.
- **Custom-spec planted a second broken ref by mistake.** The tester wrote two (§2.4b, §7.9b) where one was asked. The two-ref result is still valid, but the test is not exactly as specified.
- **Injected recall uses easy surface patterns.** 6/12 is measured on defects the tester chose and placed in one doc. It may overstate real-world recall for surface rules and understate it for semantic rules.
- **Kiro model error was the model's, not the tool's.** The model misread the § scheme and guessed a false positive on §1.2a. The tool flag was correct. Do not score the tool on the model's reasoning (integrations step 3).
- **EPIPE crash is the tester's pipe.** `| head -c 0` closed the stdout early. It is still a real unhandled error, but it is minor and rare.
- **Harness limits.** Some web steps hit CDP IPC limits (326 KB and 553 KB) and a headless tab timeout (web.md). Console errors were not captured, so there is no evidence either way on console errors. Do not read that as zero errors.
- **Skill load failure.** `caveman` and `ponytail` did not load, so the terse style was applied by hand. This does not change any finding.
- **Repo-internal preflight.** Checks 6-8 are the repo's own preflight list. The actual Kiroween rules were not in the repo, so this examiner scorecard uses assumed weights.
