# Live test: Augeron web workbench (first-time user)
Setup: vite preview :4190 (pid 61374), headless Chrome CDP :9340 (pid 61377), profile /tmp/live/chrome-web.
Skill note: load of skill::caveman and skill::ponytail failed (permission request failed). Style applied by hand: terse, fragments, facts kept.

## Step 1: First impression (entry veil)
- Veil text: "AUGERON / Read long specs by address. Check them by typing." Sample finding "§1.1a ... UNVERIFIED".
- Clear: it is a spec reader/checker. Unclear: what "by address" means, what "typing" does. Footnote "After Engelbart's NLS (1968)..." is jargon to a new user.
- Start paths: button "Open the workbench", Enter, or three sample links Doc.Load(rfc/brief/prd).
- Mismatch: the prompt box reads "> /audit" but the real syntax shown in samples is `Doc.Load(rfc)`. A new user cannot tell which syntax to type.
- Screenshot: shots/web-01-entry.png. Veil is readable, no obvious layout breakage at 1440x813.
- Note: the veil prompt "/audit" is not a visible command in the examples; first-time user would likely type it and see what happens (tested next).

## Step 1b: Workbench after closing veil
- Close via `.veil__exhume` button: veil gone in ~1.2 s, no errors in the call.
- Screenshot shots/web-02-workbench.png. Top bar: View (a/h/f/u/r + brief), Focus, Scope, Theme, undo 0. Left: NLS doc track. Right: System.Tool (Type / for commands. "Enter runs it. /help lists every command."), System.Log.
- Hint text is good: "Middle-click or Ctrl-click a command". 
- Friction: `document.hidden` is true in the headless tab. Screenshot timed out once (60 s) before a second try succeeded after another call. Likely a harness/headless artifact, note as environment issue, not app bug.
- Friction: System.Log first line is "Augeron reads a spec by § address..." which is a generic log entry; the "Start here" list mixes `Spec.Audit` with `/help` syntax.

## Step 2: Discoverability
- Tool pad lists ~25 commands as buttons. Labels are real tokens (Spec.Audit, View.Spec(u), ...).
- A: plain left-click on Spec.Audit did NOT run it. Log shows "Middle-click or Ctrl-click to run Spec.Audit". Good: explains itself.
- B: Ctrl-click (synthetic ctrlKey click, harness has no modifier click) on Spec.Audit ran it: log "20:38:29 Spec.Audit | 16 flags on 10 nodes". Works.
- C: middle-click View.Spec(u). First try did nothing: the token was scrolled out of the tool pane, so the click hit nothing and failed silently (no log line, no hint). Retry after scrollIntoView worked: "View.Spec(u) | Visible nodes: 7. Hidden nodes: 25." Friction: off-pane click fails silently.
- Command line `input[aria-label^="Command line"]` (placeholder "Type / for commands"). Native-setter + input + Enter works.
- `/help` -> log "Help.Show | Core commands, grouped by module. Help.Show(Module.Action) describes one." Works.
- `Help` (no slash): nothing logged, silent. Friction: plain word gives no feedback.
- `Help.Show(Spec.Audit)` -> log shows only "Spec.Audit" as the description line. Terse; needs expanding to see detail (checked next).
- `Spec.Bogus` (unknown token): nothing logged, silent. Friction, major for a first-timer typo.
- `View.Spec()` (empty arg): clear error "error: View.Spec expects one of a, h, f, u, r. Got \"\"." Good.
- Help.Show(Spec.Audit) expanded log: red hint "To run Help.Show(Spec.Audit), middle-click it or Ctrl-click it". Log hint is clear. Help text itself is one word; weak.
- Screenshot shots/web-03-help.png: after Spec.Audit, u view active, doc shows CONTRADICTION flag on §1.1 vs §4.3a ("edge tier SHALL keep p99 read latency under 50 ms" vs "P99 cache read latency is 200 ms"). Good: real contradiction caught.

## Step 3: Core flow on default doc (RFC sample)
- Spec.Audit (20:39:53): "16 flags on 10 nodes". Count only; no breakdown in the log line. Need expand to see types.
- View.Spec(u): "Visible nodes: 7. Hidden nodes: 25." Good.
- View.Spec(a): "Visible nodes: 32. Hidden nodes: 0." Good. Non-destructive: node count stays 32, undo stays 0.
- Spec.Tighten (20:40:04): "Tightened 2 node(s): §1.1b, §3.1b." undo 0->1. Does not show before/after text. Hard to judge without diff.
- System.Undo: "Restored the previous snapshot." undo 1->0. Works.
- Cite.Verify: "Broken references: 1. Unverified claims: 7." Which ref is broken is not in the log line. Must expand/find in doc.
- Outline.ExtractTasks: one checklist line "- [ ] **P0** §2.1b ... (UNVERIFIED_CLAIM, CONTRADICTION)". Understandable, copyable format.
- Doc.InjectFlaw: "Appended a latency conflict pair and a broken reference to §99.99z." undo 0->1, nodes 32->35. Clear message.
- Spec.Audit after injection: "26 flags on 13 nodes" (was 16 on 10). Flags grew as expected.
- System.Export: "Downloaded augeron-audited-spec.md". Clear. (File location checked later.)
- System.Export file: written to ~/Downloads/augeron-audited-spec (4).md (my test artifact, 20:40). Deleting it before finish.

## Step 4: Bring your own spec
- Discovered: `Edit.Source` opens `textarea` ("Document source (Markdown)") with `Edit.Done` button. Paste, Done -> "Re-parsed 14 node(s)." Works. Edit.Source is only a hidden-ish path; no visible "paste here" hint on the doc pane. Doc.Open (file picker / drop) also exists.
- Custom spec (/tmp/live/custom-spec.md, 676 bytes). Planted: (a) retention 7 years vs 30 days (b) read p99 100 ms vs 250 ms under peak; (c) broken refs. Note: I wrote TWO broken refs (§2.4b, §7.9b), not one as asked.
- Spec.Audit result: "6 flags on 6 nodes" = 4 UNVERIFIED (numeric REQ lines) + 2 BROKEN REF (§2.4b, §7.9b; message "References §2.4b, which does not exist in this document.").
- Caught: both broken refs. 
- Missed: both contradictions. Doc has 0 CONTRADICTION flags. (The only CONTRADICTION text is a stale log line from the RFC run.) Latency 100 ms vs 250 ms is a real miss. Retention 7y vs 30d is arguable (hot storage vs archive), still should be surfaced.
- False-positive-ish: every numeric requirement gets UNVERIFIED ("no citation"), including the "7 years" retention rule. Noise for a draft; a reviewer may call it fine.
- Heading numbering: "## 1 Scope" -> §1.1 with title text "1 Scope" (double number). Cosmetic.
- KEP template (curl 200, 32,582 bytes) pasted via Edit.Source: "Re-parsed 125 node(s)." Paste + Done ~2-3 s wall.
- Spec.Audit on KEP: "1 flag on 1 node" (UNVERIFIED on the one claim found). Template is mostly placeholders; Audit gave very little. Empty HTML-comment blocks become empty nodes §0a, §1a, §1b (visible blank rows). Checklist "[ ] (R)" lines render as bullets/links, checkbox state lost in view.
- Undo count went 0->3 after two source pastes plus audit steps. Edit.Source writes add undo entries; what each entry reverts is not shown in the log.
- Screenshot shots/web-04-kep-audit.png: 125 nodes, clean layout.
- Bug candidate: Edit.Source attempt when editor closed silently does nothing (my own script error, not app). Ignore.

## Step 5: Keyboard only
- Tab from body: focus order top bar (view chips, theme, undo, Doc.Open, Edit.Source) then pad. Focus ring: solid 4px outline on every stop. Visible.
- View hotkeys a/h/f/u/r work with body focused; active chip updates (verified via .view-chip--active).
- Tab to a command token (Cite.Verify) + Enter: runs the command (log "Cite.Verify | Broken references: 0. Unverified claims: 0."). Good, keyboard path exists. Log also appends hint "Middle-click or Ctrl-click to run Cite.Verify", slightly confusing after a keyboard run.
- Command line keyboard: type Outline.ExtractTasks + Enter: runs.
- Inconsistency: on the KEP doc, Spec.Audit said "1 flag" (UNVERIFIED), but Cite.Verify said "Unverified claims: 0". Two analyzers disagree.

## Step 6: Robustness
- 300 KB: direct js() of 326 KB string failed in harness ("chunk exceed the limit"). Test-harness limit, not app. Used 20 KB chunks instead.
- 300 KB (326 KB, KEP x10) pasted via Edit.Source + Edit.Done: reparse wall 3.3 s, "1250 nodes".
- Reparse 1250 nodes. Spec.Audit log timestamp 20:44:44 (wall timing from my script unreliable; log shows "10 flags on 10 nodes").
- 6 rapid commands typed back-to-back (View.Spec(u), View.Spec(h), Cite.Verify, Spec.Audit, View.Spec(a), Outline.ExtractTasks): 6 log entries in 7.4 s. No freeze, page still responds (1+1 eval ok).
- Garbage input (NUL, RTL override, emoji, script tag, javascript: link, 20k-char line, bad § coords): reparse 3.1 s, "5 nodes". No script ran (window.__pwned undefined). Spec.Audit "2 flags on 2 nodes". Cite.Verify "Broken references: 2".
- Note: the Edit.Done closes the editor, so each new paste needs Edit.Source again (minor friction).
- Empty doc: Edit.Done with empty text -> "Re-parsed 0 node(s)", "0 nodes". Empty-state text: "This document is empty. Open a file or drop one here, write Markdown with Edit.Source, or ..." Clear. Spec.Audit "No flags." View.Spec(a) "Visible nodes: 0." Outline.ExtractTasks "No requirements or flagged nodes found." All clean, no errors.
- Reload (Page.reload): tab went to chrome-error "127.0.0.1 refused to connect". Cause: vite preview process (pid 61374) had exited silently; log showed only the startup line. Restarted it with setsid as pid-check above. This is an environment failure, not an app bug. Persistence after reload is untested until server is back.
- Server restarted (pids: npm exec 68422, see ps). Reopen: no veil (session flag augeron.veil.seen set), 0 nodes, localStorage key augeron.workbench.v1 (1.9 KB) holds markdown + toolText.
- Persistence: Doc.Load(brief) -> 16 nodes, undo 1; reload -> 16 nodes, undo 0. Document text persists; undo history does not.

## Step 7: Narrow viewport 390x844 (Emulation.setDeviceMetricsOverride)
- No horizontal overflow (scrollWidth 390 = innerWidth). Shot shots/web-05-mobile.png.
- Doc first, command input pinned bottom with "Enter runs it" hint. Usable.
- Top bar wraps into 4 rows (View chips, Focus/Scope, Theme/undo) using about 190 px of 844 px height. The doc starts at y≈190. Chips are small tap targets (~30 px tall).
- System.Tool and System.Log are not visible in the first screen; reachable only by scrolling the page. Not verified in depth.

## Step 8: axe-core 4.10.3 (injected in 20 KB chunks; direct 553 KB eval hit a harness IPC limit)
- On 390x844 view, brief doc (16 nodes): violations 0. Passes 37. Incomplete (need manual check): color-contrast serious, 61 nodes; aria-prohibited-attr serious, 6 nodes.
- Desktop 1440 not scanned. Time limit.

## User verdict
Would a spec reviewer use it today? Not for real review. It works as a fast navigator and a clear-result tool for the easy checks (broken § refs, unverified numbers). It missed the one contradiction class I planted (100 ms vs 250 ms p99), and its warnings are mostly "no citation" noise. Use only as a first pass, with manual reading.

### Top 5 frictions (ranked)
1. BLOCKER. Contradiction detection missed a real contradiction. Custom spec §1.2a "within 100 ms at p99" vs §1.4a "within 250 ms at p99 under peak load". Spec.Audit returned "6 flags on 6 nodes": 4 UNVERIFIED, 2 BROKEN REF, 0 CONTRADICTION. The veil promises "Check them by typing", so this is the core promise.
2. MAJOR. Silent failure on bad input. `Spec.Bogus` and plain `Help` (no slash) log nothing and show no error. Only `View.Spec()` gets a message. A first-timer typo looks like a dead button.
3. MAJOR. Noise. Every numeric requirement gets "UNVERIFIED: no citation". On my custom spec 4 of 6 flags were this. On the KEP template Spec.Audit gave "1 flag on 1 node" while Cite.Verify said "Unverified claims: 0". Two analyzers disagree.
4. MAJOR. Log lines are counts, not findings. "16 flags on 10 nodes", "Broken references: 1", "Tightened 2 node(s): §1.1b, §3.1b" with no before/after text and no node list. You must expand or hunt in the doc to act. Undo covers reversal but a reviewer cannot see what Spec.Tighten changed.
5. MAJOR/MINOR. Two input syntaxes, unexplained. The veil prompt shows "/audit", samples show `Doc.Load(rfc)`, the pad shows bare `Spec.Audit`. Both `/help` and `Module.Action` work, and the veil does not say so. Also: off-pane middle-click silently did nothing (first try on View.Spec(u)). Reload drops undo history (undo 1 -> 0) while text persists.

### Top 3 strengths (with evidence)
1. Caught both broken references and said why: "References §2.4b, which does not exist in this document." and "§7.9b". Also caught the planted contradiction on the RFC sample (CONTRADICTION on §2.1b vs §4.3a).
2. Views are non-destructive and undo works. View.Spec(a) "Visible nodes: 32. Hidden nodes: 0." leaves undo at 0. Spec.Tighten -> System.Undo returned undo 1 -> 0 with "Restored the previous snapshot."
3. Robust on abuse. 326 KB (1250 nodes) reparsed in ~3.3 s. Six rapid commands logged in 7.4 s with no freeze. Garbage with a script tag and javascript: link: no script ran (window.__pwned undefined).

### Console errors
Not captured. I enabled Runtime and Log CDP domains but never read the event stream, so this run gives no evidence either way. Do not read this as zero errors.

### Environment issues (not app bugs)
- Both skills (caveman, ponytail) failed to load. Style applied by hand.
- Vite preview (pid 61374) exited silently mid-session. Restarted as pid 68422 (npm exec) and its vite child. Reload test was affected until restart.
- Harness: 326 KB direct eval and 553 KB axe injection hit IPC limits; chunked instead. First screenshot after veil close timed out once (headless tab hidden).
- Test artifact: System.Export wrote ~/Downloads/augeron-audited-spec (4).md. Removed in cleanup.
