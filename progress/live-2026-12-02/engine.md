# Augeron engine live test (real-world specs)

## Setup
- Skill load (`skill::caveman`, `skill::ponytail`) FAILED: permission request failed. Style followed by hand: terse, fragments ok, numbers kept.
- CLI: `augeron check <file|dir>... --format json|text|sarif`, `--config`, `--fail-on`, `-q`. Max file 204800 bytes (exit 2 if over). Dirs searched recursively.

## Step 1 corpus (11 specs, all from public URLs, saved in specs/)
| file | bytes | words | source |
|---|---|---|---|
| k8s-753-sidecar.md | 90893 | 12951 | kubernetes/enhancements keps/sig-node/753 README |
| k8s-1412-immutable-secrets.md | 14658 | 2059 | enhancements keps/sig-storage/1412 README |
| k8s-2485-rwop.md | 59235 | 8194 | enhancements keps/sig-storage/2485 README |
| rfc-2000-const-generics.md | 14087 | 2285 | rust-lang/rfcs text/2000 |
| rfc-2094-nll.md | 83822 | 13457 | rust-lang/rfcs text/2094 |
| rfc-1210-impl-specialization.md | 71258 | 11646 | rust-lang/rfcs text/1210 |
| ietf-no-vary-search.md | 32800 | 4231 | httpwg/http-extensions draft-ietf-httpbis-no-vary-search |
| ietf-resumable-upload.md | 90074 | 12245 | httpwg/http-extensions draft-ietf-httpbis-resumable-upload |
| kiro-wispr-cli-tool.md | 10369 | 1556 | sebsto/wispr @db89715 .kiro/specs/cli-tool/requirements.md |
| kiro-viewgraph-hmac-auth.md | 2773 | 407 | sourjya/viewgraph @063dfc8 .kiro/specs/hmac-auth/requirements.md |
| kiro-specmem-specdiff.md | 6697 | 1050 | SuperagenticAI/specmem @7879b89 .kiro/specs/specdiff/requirements.md |

## Step 2 per-file results (`check --format json`, default config, no .augeron.json present)
Exit code is 1 on every file because default `--fail-on any` and each has findings. Not a crash.
    ietf-no-vary-search              bytes= 32800 words=  4231 score= 85 flags=  14 t=0.07s per1kw=   3.3 AMBIGUOUS_TERM=5 BROKEN_REF=6 REQUIREMENT_SMELL=3
    ietf-resumable-upload            bytes= 90074 words= 12245 score= 91 flags=  47 t=0.09s per1kw=   3.8 AMBIGUOUS_TERM=17 REQUIREMENT_SMELL=28 UNVERIFIED_CLAIM=2
    k8s-1412-immutable-secrets       bytes= 14658 words=  2059 score= 79 flags=  22 t=0.06s per1kw=  10.7 AMBIGUOUS_TERM=6 REQUIREMENT_SMELL=10 UNVERIFIED_CLAIM=6
    k8s-2485-rwop                    bytes= 59235 words=  8194 score= 87 flags=   7 t=0.08s per1kw=   0.9 AMBIGUOUS_TERM=3 REQUIREMENT_SMELL=1 UNVERIFIED_CLAIM=3
    k8s-753-sidecar                  bytes= 90893 words= 12951 score= 85 flags=  21 t=0.09s per1kw=   1.6 AMBIGUOUS_TERM=11 REQUIREMENT_SMELL=2 UNVERIFIED_CLAIM=8
    kiro-specmem-specdiff            bytes=  6697 words=  1050 score= 98 flags=   1 t=0.06s per1kw=   1.0 AMBIGUOUS_TERM=1
    kiro-viewgraph-hmac-auth         bytes=  2773 words=   407 score= 85 flags=   3 t=0.05s per1kw=   7.4 UNVERIFIED_CLAIM=3
    kiro-wispr-cli-tool              bytes= 10369 words=  1556 score= 77 flags=  17 t=0.06s per1kw=  10.9 AMBIGUOUS_TERM=3 REQUIREMENT_SMELL=14
    rfc-1210-impl-specialization     bytes= 71258 words= 11646 score= 84 flags=  52 t=0.07s per1kw=   4.5 AMBIGUOUS_TERM=43 REQUIREMENT_SMELL=2 UNVERIFIED_CLAIM=7
    rfc-2000-const-generics          bytes= 14087 words=  2285 score= 84 flags=   7 t=0.08s per1kw=   3.1 AMBIGUOUS_TERM=5 BROKEN_REF=1 REQUIREMENT_SMELL=1
    rfc-2094-nll                     bytes= 83822 words= 13457 score= 84 flags=  37 t=0.09s per1kw=   2.7 AMBIGUOUS_TERM=32 REQUIREMENT_SMELL=1 UNVERIFIED_CLAIM=4
    TOTAL {'AMBIGUOUS_TERM': 126, 'REQUIREMENT_SMELL': 62, 'BROKEN_REF': 7, 'UNVERIFIED_CLAIM': 33} 228

CONTRADICTION never emitted on any file. BROKEN_REF fired on ietf-no-vary-search(6) and rfc-2000(1).

## Step 3 precision (every ~5.7th flag, 40 of 228, sorted by file then order; labels from source lines in specs/)
Labels: TP = real defect. debatable = reviewer could go either way. FP = no defect.
Skill-free labels by hand. Key sample items:
- [2] ietf-no-vary-search:372 BROKEN_REF "Citation [1]" -> FP. `_searchParamsA_[_i_][1]` is pseudocode array index, not citation.
- [6] ietf-resumable-upload:480 REQ compound -> TP. One paragraph, two MUSTs ("MUST include Location ... and MUST include ...").
- [8] ietf-resumable-upload:672 REQ duplicate §6.2h -> TP. Same "SHOULD NOT generate 3xx" sentence repeated at lines 488, 607, 672, 734.
- [22] kiro-wispr-cli-tool:68 REQ compound -> TP. One SHALL, four actions (decode, load, transcribe, print).
- [3][4][5][7][10][11][13][14][18][23] REQ passive/pronoun/duplicate -> debatable. Examples: "MUST cause ... to be ignored" (RFC norm); "Other values MUST cause..." repeated verbatim per header (375, deliberate boilerplate); "_This section must be completed..._" is template text for authors (k8s-1412:218).
- [15] k8s-2485-rwop:471 "CSI never defined" -> FP. Defined at line 221 ("The Container Storage Interface, a specification..."). Engine misses expansions not in "(CSI)" form.
- [21] kiro-wispr-cli-tool:41 "WAV never defined" -> FP. Format name in a list.
- [38] rfc-2094-nll:1464 "SOME never defined" -> FP. Code keyword `SOME` in example prose.
- [12] k8s-1412-immutable-secrets:98 UNVERIFIED "improve" -> FP. Goal bullet, not comparative claim.
- [20] kiro-viewgraph-hmac-auth:51 UNVERIFIED "1ms" -> debatable. NFR target (`< 200ms`, `< 1ms per request`) flagged as needing citation. Message quotes "1ms", flagged span covers lines 51-53.
- [28] rfc-1210:1132 UNVERIFIED "better" -> debatable. Argument in RFC rationale ("much better to catch via a lint").
- [0][1][9] AMBIG "typical", "various inputs", "various reasons" -> FP. Informative prose.
- [16][17][24][26][29][32][34] AMBIG "simple", "minimal", "very simple" -> FP. Motivation/rationale prose, no requirement.
- [25][30] AMBIG "reasonable default", "A reasonable desugaring" -> FP. Example text.
- [27][33][35][36][37][39][31] AMBIG "various", "significant", "easily", "intuitive", "flexible" -> FP. Informative prose.
- [19] k8s-753-sidecar:1821 AMBIG "acceptable" -> debatable. Follows an explicit enumeration ("no other values beyond Always").

### Result (n=40)
| type | n | TP | debatable | FP | strict precision | lenient (TP+deb) |
|---|---|---|---|---|---|---|
| AMBIGUOUS_TERM | 20 | 0 | 1 | 19 | 0% | 5% |
| REQUIREMENT_SMELL | 16 | 3 | 10 | 3 | 19% | 81% |
| UNVERIFIED_CLAIM | 3 | 0 | 2 | 1 | 0% | 67% |
| BROKEN_REF | 1 | 0 | 0 | 1 | 0% | 0% |
| overall | 40 | 3 | 13 | 24 | 7.5% | 40% |
n=40 is a small sample. 95% CI on strict overall roughly 2-19%. No CONTRADICTION, DUPLICATE, or DEFAULT types in sample because engine emits none of those type names except duplicates inside REQUIREMENT_SMELL.

### Step 3 addendum: BROKEN_REF (all 7 flags, not sampled)
- ietf-no-vary-search: 6 flags ("Citation [0]", "[1]") on pseudocode array indices `_searchParamsA_[_i_][0]`. FP x6.
- rfc-2000-const-generics:178 "[RFC 1445]": valid reference-style link `[RFC 1445][1445]` with definition at line 324. FP x1.
- BROKEN_REF precision 0/7. The sample had caught only one of them.

## Step 4 recall (12 injected defects into copy of k8s-1412-immutable-secrets.md)
Injected copy: recall/injected.md (k8s-1412 + 15 sentences = 12 defects, D01/D02 are 2 contradiction pairs). Base flags 22, injected 31.

| # | defect | caught by engine | how |
|---|---|---|---|
| D01 | contradiction MUST NOT vs MAY (sentences 367/371) | NO | 367 got only passive "be modified" flag. Pair not linked. |
| D02 | contradiction cannot vs always (375/379) | NO | no flag at all |
| D03 | numeric conflict 3 vs 5 times across sections | PARTIAL | each number flagged "needs citation". Conflict itself not detected. |
| D04 | broken § ref §9.9z | YES | BROKEN_REF |
| D05 | TBD | YES | REQUIREMENT_SMELL "Placeholder TBD" |
| D06 | "fast" | YES | AMBIGUOUS_TERM |
| D07 | passive "shall be rejected" | YES | REQUIREMENT_SMELL |
| D08 | undefined QZX | YES | REQUIREMENT_SMELL |
| D09 | escape clause "except where ... approved an exception" | NO | none |
| D10 | and/or | YES | REQUIREMENT_SMELL |
| D11 | compound "SHALL validate, persist, and emit" | NO | none. Same rule fired on wispr "IT SHALL decode, load, transcribe, print" (wispr:68) so rule is inconsistent. |
| D12 | verbatim duplicate of line 33 | NO | none. Duplicate check exists only for near-dup in resumable ietf doc. |
Recall strict: 6/12 caught with right type (D04-D08, D10). Numeric (D03) partial. Contradictions 0/2. Missed: escape, compound, duplicate.
Note: recall = 6/12 = 50%, or 7/12 counting D03 partial. Injected defects are easy-to-match surface patterns; contradictions and semantic issues are missed.
- Step 6 determinism: rfc-2094 run x3, json and text byte-identical; also identical to earlier run. dir run x2 identical. (A |head -c 0 test crashed node with EPIPE stack trace. My pipe, but a real robustness gap: stdout closed early = unhandled error.)
- now=290s

## Step 5 noise
- 228 flags / 70,081 words = 3.25 flags per 1000 words across 11 specs.
- Noisiest rule: AMBIGUOUS_TERM, 126 of 228 flags (55%). Top words: "simple" 21, "various" 13, "efficient" 11, "easy" 9, "significant" 8, "appropriate" 7.
- Noisiest files: rfc-1210-impl-specialization (52 flags, 43 AMBIGUOUS_TERM in 11,646 words, 4.5/1k), rfc-2094-nll (32 AMBIG). Per 1k words, the highest are k8s-1412 (10.7) and kiro-wispr-cli-tool (10.9). The 1412 and wispr flags are mostly INCOSE passive/acronym hits on template text and format names.
- Reviewer verdict: yes, a reviewer would drown on RFC-style prose docs. Those docs have no SHALL/MUST requirement role, so AMBIGUOUS_TERM fires on rationale text.
- Score (core/src/analyzers/score.ts): mean of node scores over nodes with Requirement role or any flag. Weights: CONTRADICTION 40, BROKEN_REF 25, REQUIREMENT_SMELL 15, AMBIGUOUS_TERM 15, UNVERIFIED_CLAIM 10. Score is diluted by node count. kiro-specmem-specdiff (1 flag) scores 98, kiro-viewgraph (3 flags) 85, and k8s-753 (21 flags, 12.9k words) 85. Scores are not comparable across docs of different size. FP BROKEN_REF (weight 25) also depresses ietf-no-vary-search.

## Step 3b exhaustive label of in-scope Kiro requirements (all 21 flags, not sampled)
- TP 2: specmem:124 "minimal diffs" in SHALL requirement (real vague term); wispr:68 compound SHALL (4 actions).
- debatable 10: viewgraph:21 "30 seconds" and viewgraph:51 "200ms"/"1ms" (numeric NFR flagged as needing citation); wispr:27 "be signed"/"be included" (passive, actor = build process); wispr:117 "be implemented"/"be added"; wispr:80 "quickly", wispr:91 "easy" (user stories); wispr:41 "PCM" undefined.
- FP 9: wispr:41 "MP3","WAV","FLAC","AAC","MP4","MOV" (format names flagged as undefined acronyms, 6); wispr:107 "FOR" (EARS keyword as acronym); wispr:68 "IT" (pronoun as acronym); wispr:11 "suitable" (glossary definition).
- In-scope strict precision 2/21 = 9.5%. Lenient 12/21 = 57%.

## Step 7 scale
- Corpus x2 concatenated = 953,376 bytes, split into 6 parts (each <190 KB, the engine cap is 204,800 bytes).
- `check scale/` (dir, 6 files): wall 0.39 s, max RSS 108 MB, 458 flags (= 2 x 228, consistent).
- Single 953 KB file: exit 2 in 0.04 s, "file is 953376 bytes, over the 204800-byte limit". The cap is a documented hard limit, not a crash.

## Expert verdict
**Not trustworthy yet for real reviewers as a gate or a flag list.** Usable only as a narrow lint on normative sentences, with the AMBIGUOUS_TERM and acronym rules turned off or scoped.

Numbers (evidence only):
- Precision, sampled n=40 of 228 (every ~5.7th flag), hand-labeled once by me, no second rater:
  - overall strict 3/40 = 7.5% TP; lenient (TP + debatable) 16/40 = 40%. Rough 95% CI on strict: 2–19%.
  - AMBIGUOUS_TERM 0/20 strict, 1/20 lenient.
  - REQUIREMENT_SMELL 3/16 strict, 13/16 lenient.
  - UNVERIFIED_CLAIM 0/3 strict, 2/3 lenient.
  - BROKEN_REF 0/1 sampled; 0/7 across all (6 are pseudocode indices, 1 is a valid markdown link).
  - In-scope Kiro requirements (exhaustive, n=21): strict 2/21 = 9.5%.
- Recall, 12 injected defects into a copy of k8s-1412: 6/12 caught with the right type (broken §, TBD, "fast", passive, undefined acronym, and/or). Numeric conflict only partially (each number flagged as "needs citation"). Missed: 2 contradiction pairs (0/2), escape clause, compound SHALL, verbatim duplicate.
- CONTRADICTION type fired 0 times across 228 real-spec flags. Its detector does not work on this corpus.
- Noise: 3.25 flags per 1000 words. AMBIGUOUS_TERM is 55% of all flags.
- Determinism: pass. rfc-2094-nll JSON and text identical over 3 runs. Directory run identical over 2 runs.
- Scale: 953 KB across 6 files in 0.39 s. Single file over 204,800 bytes returns exit 2.

### Worst false-positive patterns
1. Vague-word rule on non-normative prose. rfc-1210-impl-specialization.md:67 ("simple abstractions"), :1452 ("very simple"), :1605 ("A reasonable 'desugaring' would be"), and rfc-2094-nll.md:685 ("intuitive") are rationale or example text, not requirements. The rule ignores whether a sentence is normative. 19 of 20 sampled AMBIGUOUS_TERM flags are FP.
2. BROKEN_REF reads citations and indices from non-reference text. ietf-no-vary-search.md:346, :348, :352, :354, :370, :372 flag pseudocode indices such as `_searchParamsA_\[_i_]\[0]` as "Citation [0]". rfc-2000-const-generics.md:178 flags `[RFC 1445][1445]`, a valid reference-style link defined at line 324. This fails 7 of 7 times.
3. Undefined-acronym check ignores expansions in prose and format names. k8s-2485-rwop.md:471 flags "CSI" but line 221 defines it ("The Container Storage Interface"). kiro-wispr-cli-tool.md:41 flags MP3, WAV, FLAC, AAC, MP4, MOV, which are format names. kiro-wispr-cli-tool.md:107 flags "FOR" and :68 flags "IT" (EARS keywords). rfc-2094-nll.md:1464 flags "SOME" in example code.
   Plus a related UNVERIFIED_CLAIM issue: numeric NFR targets (kiro-viewgraph-hmac-auth.md:21 "30 seconds", :51 "< 200ms") are treated as unsupported claims, and "improve" in a goal bullet (k8s-1412-immutable-secrets.md:98) is labeled "comparative".

### Most valuable true positives
- ietf-resumable-upload.md:480: one paragraph holds two MUSTs ("MUST include the Location ... and MUST include ..."). Real compound.
- ietf-resumable-upload.md:672: "SHOULD NOT generate a response with a 3xx" repeats at lines 488, 607, 672, 734. Real duplicate.
- kiro-wispr-cli-tool.md:68: one SHALL covers decode, load, transcribe, print. Real compound.
- kiro-specmem-specdiff.md:124: "store minimal diffs" in a SHALL requirement. Real vague term.
- Injected: TBD, broken §9.9z, "fast", "shall be rejected", QZX, "and/or" all caught.

### What an expert would demand before relying on it
1. Normative scoping. Run AMBIGUOUS_TERM and UNVERIFIED_CLAIM only on sentences with SHALL/MUST/SHOULD or on requirement-role nodes. Skip rationale, example, and informative sections. Expect most of the 126 AMBIGUOUS_TERM flags to disappear.
2. Fix BROKEN_REF: resolve reference-style links, skip pseudocode brackets, and check only § coordinates or real bibliography entries.
3. Acronym check: accept definitions in prose and glossaries, allow-list standard format and protocol names, and skip EARS keywords and all-caps code.
4. A working CONTRADICTION detector, with a labeled contradiction set. Zero firings on 11 specs, plus 0/2 on injected pairs, means that coverage claim is unsupported.
5. Cross-section numeric conflict detection (3 vs 5 in the injected copy).
6. Labeled ground truth: at least 200 flags labeled by two or more independent reviewers, with agreement reported. Publish precision and recall per type with confidence intervals. My numbers are single-rater, n=40 sampled plus n=21 exhaustive in-scope.
7. Per-rule and per-line suppression, and tested config keys. I did not test `--config` or `.augeron.json`. All runs used defaults.
8. Score recalibration. Mean-over-nodes makes small or large docs incomparable, and it inherits FP weights.
9. Robustness: lift or document the 200 KB cap in a way reviewers can see (it blocks specs over 200 KB), and handle stdout EPIPE. An early-closed pipe crashed node with an unhandled 'error' (my `| head -c 0` test).

### Caveats
- Corpus is mostly non-requirement docs (3 KEPs, 3 RFCs, 2 IETF drafts). Only 3 Kiro requirements files are in scope, 407 to 1,556 words each. The Kiro subset is small.
- Skill loading (caveman, ponytail) failed on permission. Style followed by hand.
- Labels are mine, one rater, no tie-break. Some debatable calls could go either way.

## Cleanup
- First download call ran background curls from the workspace root. Three stray RFC copies landed in the repo root. They were byte-identical to specs/ copies. Removed. `git status` clean afterward.
- Scratch removed: scale dirs, det*.json, agg.py, allf.pkl. Kept: specs/, out/ (per-file JSON and timings), recall/ (injected copy and inj.json), engine.md.
