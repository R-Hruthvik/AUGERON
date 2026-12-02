# Augeron live integration test
started 15:06:21

## Skill load note
- load_resource skill::caveman and skill::ponytail failed (permission request failed, twice). Following caveman full / ponytail full style by hand: terse, smallest honest output.

## Step 1: fresh clone onboarding (README Quickstart, literal)
- clone --depth 1: 4s, ok. HEAD of main.
- `npm install`: rc=0, 54s. Ends with "1 critical severity vulnerability" (npm audit). README does not mention it. Not checked further.
- `npm run build`: rc=0, 2s. Builds core, cli, web (vite, 26 MB wasm chunk), mcp-server, vscode.
- `npm test`: rc=0, 8s. Actual counts: core 626 tests / 45 files; cli 77 / 4; mcp-server 107 / 4; vscode 26 / 2.
  - README says core "212 core tests in 21 files" and mcp-server "35 mcp-server tests in one file" (at commit 7ab8210). Counts drifted. Doc is stale. Medium-low.
- `npm run dev`: started, "ready in 107 ms", http://127.0.0.1:5173/ returned HTTP 200 in 0.03s, HTML served. Killed; port closed (verified 000).
- Note: README step `npm run dev` description is accurate. Kiro section says `npm ci`, quickstart says `npm install`. Both work; minor inconsistency.
- Kill tip: `pkill -f vite` matched my own shell string and killed it. Test harness artifact, not a repo bug.

## Step 1 extra: README quickstart lines not yet run
- `npm run start:mcp`: "augeron MCP server ready on stdio" (stdin closed, exited rc=0). OK.
- `npm run test:pbt` was not run. It is a subset of npm test. Skipped to save time.

## Step 2: released MCPB bundle
- `gh release download v0.1.0 -p '*.mcpb'`: ok. File augeron-mcp-0.1.0.mcpb, 2,402,190 bytes. Release asset digest also sha256:87d7c140...f8d7.
- sha256 local: 87d7c1402f3a349caf56833dd954553ca8926e92829fa8e723b57b06a963f8d7
- registry (https://registry.modelcontextprotocol.io/v0.1/servers?search=augeron via curl; web_fetch timed out twice): entry io.github.R-Hruthvik/augeron, version 0.1.0, fileSha256 87d7c140...f8d7. MATCH.
- Unzip ok: manifest.json, server/{index,server,tools}.js, node_modules. Manifest: 5 tools, "read-only", Node >=20.
- server/tools.js is byte-identical to fresh build packages/mcp-server/dist/tools.js. Bundle = repo build.
- Driver: /tmp/live/mcp_client.mjs, stdio, newline JSON-RPC. Raw results /tmp/live/mcp_results.json.

| call | latency | result |
|---|---|---|
| initialize | 106 ms | ok, serverInfo augeron 0.1.0, protocol 2025-11-25 |
| tools/list | 9 ms | 5 tools: parse_document, project_viewspec, run_pipeline, patch_node, verify_audit. All annotated readOnly/idempotent |
| parse_document (payments spec, 842 B) | 9 ms | ok, 16 nodes, coords §1, §1.1 ..., 11.9 KB text |
| parse_document (empty "") | 1 ms | ok, rootNodes [], title "Untitled". Silent success on empty input, no warning |
| project_viewspec r | 3 ms | ok, 16 total, 6 visible (§1.2a Requirement etc.) |
| project_viewspec viewSpec "z" | 1 ms | isError, zod "expected one of a|h|f|u|r". Good |
| run_pipeline "Spec.Audit -> Cite.Verify" | 11 ms | ok. Score 50/100. CONTRADICTION 3 pairs, BROKEN_REF 1 (§1.2b -> §2.4), UNVERIFIED 4, SMELL 3 |
| run_pipeline "Spec.Nope -> Cite.Verify" | 2 ms | isError, error "Unknown command: Spec.Nope". mutated false. BUT payload still carries full audit flags for the doc. Noisy |
| run_pipeline "!!!" | 2 ms | isError, error "Not a command token". Same noisy flags payload |
| run_pipeline 11 stages | 2 ms | isError, "Pipeline has 11 stages. The limit is 10". Same noisy flags payload |
| verify_audit payments | 10 ms | ok:false, bijection ok, 6 contradiction entries (3 pairs), 1 brokenRef §1.2b |
| verify_audit clean | 1 ms | ok:true, 0 contra, 0 broken |
| patch_node §1.2a, "at least 200 ms" | 5 ms | ok, updatedMarkdown returned, §1.2a 200/500 pair gone; 4 CONTRADICTION flags remain (§1.3a/b, §1.3c/d) = correct |
| patch_node coord "1.2a" (no §) | 1 ms | isError, zod "must be a § address" |
| patch_node two blocks | 1 ms | isError, "Replacement must be one paragraph or one heading. It has 2 blocks." |
| unknown tool augeron_does_not_exist | 1 ms | JSON-RPC error -32602 "Tool ... not found". Correct |
| 2.44 MB markdown -> verify_audit | 38 ms | isError, "markdown is 2440008 bytes. The limit is 204800" |
| 2.44 MB markdown -> parse_document | 31 ms | isError, same limit message |

Verdict on step 2: protocol and tools work. Bad input rejected. Findings:
- Error results carry the full document audit in `flags` (about 12 KB for the payments spec). Error path not minimal. Low.
- Error results have no structuredContent; error text is JSON in content. Clients that read structuredContent get nothing on errors. Low.
- Empty markdown succeeds silently. Low.
- Note: `augeron_project_viewspec` and others are fine.

## Step 3: real Kiro CLI (kiro-cli 3.8.1, logged in with Google)
- `kiro-cli chat --help` offers `--no-interactive`, `--trust-tools`, `--trust-workspace`, `--output-format stream-json`. Headless mode exists.
- Setup: /tmp/live/kirotest/.kiro/settings/mcp.json -> node /tmp/live/mcpb/x/server/index.js (the released bundle). Spec at .kiro/specs/payments.md.
- Command: `kiro-cli chat --no-interactive --trust-workspace --trust-tools=@augeron --output-format stream-json "<audit prompt>"`. Run ok, rc=0, status success, stopReason end_turn. Raw: /tmp/live/kiro_run1.jsonl
- Trust: only @augeron listed. Tool calls seen: Read File (builtin, not in trust list, ran anyway: read tool likely default-allowed, not verified), `tool::augeron::augeron_verify_audit` loaded, then `@augeron/augeron_verify_audit` called with the full markdown, completed.
- Tools listed: agent said 5 augeron tools (parse_document, patch_node, project_viewspec, run_pipeline, verify_audit). Only verify_audit run.
- Result: bijection ok, 16 nodes, 3 contradiction pairs (§1.2a, §1.3a/b, §1.3c/d), 1 BROKEN_REF (§1.2b -> §2.4). Matches step 2 exactly.
- Model error: said the tool counts coordinates "from the first ## heading as §1". Wrong. Tool's §1 is the H1 title; §1.2 is the "## 2. Performance" heading in the file. Model misreads the coordinate scheme. Coordinate scheme is an onboarding-clarity issue, not an integration bug.
- Model judgment: called the §1.2a pair "may be a false positive" (refund vs authorization). The spec sentences are both about the checkout API. Weak reasoning, but the flag itself is correct.
- Fails: README says nothing about headless Kiro, and no README step shows `--trust-tools`. Tool-call needs the model to pass whole markdown; the augeron tools take text, not a path. Fine, but worth documenting.

## Step 4: CLI ergonomics (node packages/cli/dist/index.js, fresh build)
Usage text matches README. `augeron check --help` prints usage, options, and exit codes 0/1/2.

| case | output (trimmed) | rc |
|---|---|---|
| text, bad spec | 14 findings, score 50/100, one line per finding with file:line:col, kind, coord, message | 1 |
| text, clean spec | 2 findings (REQUIREMENT_SMELL, UNVERIFIED_CLAIM), score 88 | 1 (default --fail-on any) |
| json, bad spec | valid JSON, top keys version, files[] with score and findings | 0 (no --fail-on, see note) |
| sarif, bad spec | valid SARIF 2.1.0 header, rules listed | 0 |
| missing path | "augeron: cli/does-not-exist.md: cannot read: ENOENT" then "0 findings in 0 files" | 2 |
| dir with no .md (only notes.txt) | "0 findings in 0 files" | **0** (silent pass) |
| dir recursive (a.md, sub/b.markdown, node_modules/bad.md) | node_modules skipped, both .md read | 1 |
| --fail-on CONTRADICTION, bad | | 1 |
| --fail-on BROKEN_REF, bad | | 1 |
| --fail-on AMBIGUOUS_TERM, bad | no AMBIGUOUS in bad spec, so no failure | 0 |
| --fail-on CONTRADICTION,BROKEN_REF, clean | | 0 |
| --fail-on any, clean | | 1 |
| --fail-on NOPE | "names an unknown flag type" + usage | 2 |
| no args | "no files or directories given" + usage | 2 |
| invalid UTF-8 file (ff fe bytes) | "cannot read: file is not valid UTF-8" | 2 (but "0 findings in 0 files" still printed) |
| -q clean | prints findings anyway for clean (2 findings) | 1 |
| --output file, json | file written, 4,922 bytes, stdout empty | 1 |
| .augeron.json {"disable":["CONTRADICTION"]} in cwd | 0 CONTRADICTION lines; --fail-on CONTRADICTION then 0 | 1 (other findings) / 0 |
| --config {"disable":["UNVERIFIED_CLAIM"],"disableRules":["INCOSE R2"]} on clean | "0 findings in 0 files" | 0 |
| unknown key {"disabled":...} | "unknown key \"disabled\". The keys are disable, disableRules, glossary, and severity." | 2 |
| typo flag "CONTRADICTON" | "is not a flag type. Use one of ..." | 2 |
| missing --config file | ENOENT | 2 |
| malformed JSON config | "not valid JSON ..." | 2 |
| glossary ["checkout"] | no effect on REQUIREMENT_SMELL (expected, glossary is for acronyms/terms) | 1 |

Notes:
- Silent empty-dir pass (rc 0) can hide a wrong path in CI. Medium.
- Invalid UTF-8 output still prints "0 findings in 0 files" after the error. Cosmetic. Low.
- `--config` path disable works. Both `disable` and `disableRules` verified.
- README table for `disableRules` lacks `INCOSE R2`, but R2 works as a prefix (verified above, 0 findings). Doc gap. Low-medium.
- README "Exit code 2 ... does not stop the run" is consistent with output (missing path + valid files still checked by design).

## Step 5: Crew gate script (/tmp/live/fresh/scripts/crew/augeron-gate.sh)
| case | rc | note |
|---|---|---|
| A: commit event, bad spec (payments.md) | **2** | stderr: "git commit blocked. The spec check failed (exit 1)", then the findings. Correct |
| B: commit event, clean spec | **0** | correct |
| C: non-commit event (git status), bad spec | **0** | correct, check not run |
| D: commit with JSON-escaped space (\u0020), bad spec | **2** | escape handling works |
| E: commit event, default specs (repo .kiro/specs, augeron-workbench/ 4 files) | **0** | 21 findings, none CONTRADICTION/BROKEN_REF, so pass. Correct |
| F: --report, bad spec | **0** | prints findings to stdout. Correct |
| G: commit event, missing specs path | **2** | "blocked ... (exit 2)" then "cannot read: ENOENT". Message wrongly says "Fix the CONTRADICTION or BROKEN_REF findings" |
| H: "git commit-tree abc", bad spec | **2** | false positive: plumbing command treated as commit. Blocks |
| I: empty stdin, bad spec | **0** | no event = no gate. Correct |

Also: `git commit` regex matches inside any command string, e.g. `git log --grep "git commit"` or `echo "git commit"`. Not tested beyond H. Low.
Missing .kiro/specs in a repo will block every commit (case G behaviour). Medium for crew users.

Also checked:
- Repo Kiro hook command (.kiro/hooks/augeron-spec-check.json) run from fresh clone: rc 0.
- Repo .kiro/settings/mcp.json uses relative path packages/mcp-server/dist/index.js. Not tested in Kiro. autoApprove lists 4 tools (not patch_node), intentional or not, not documented.

## Extra: npm audit
- `npm audit`: 1 critical, dev-only, cross-spawn 7.0.0-7.0.6 (command injection on Windows, batch files). Prod deps: 0. README silent on it. Low.

## Elapsed: ~8 min at end of step 5.

## Integration verdict

Severity ranked. Evidence is in the sections above and in /tmp/live/*.

### Works out of the box for a new developer
- README Quickstart from a fresh `--depth 1` clone: `npm install` (54 s), `npm run build` (2 s), `npm test` (8 s, all pass), `npm run dev` (serves HTTP 200 on 127.0.0.1:5173), `npm run start:mcp` (prints ready on stdio). No failures.
- Released MCPB v0.1.0: sha256 87d7c140...f8d7 matches the release asset digest and the MCP registry `fileSha256`. The bundle's server/tools.js is byte-identical to the fresh build.
- All 5 MCP tools answer over stdio with correct results. Limits hold (2.44 MB input rejected in 31-38 ms, 11-stage pipeline rejected, bad view code and bad coord rejected by zod, unknown tool gives -32602).
- `augeron check`: text, json, sarif, `--output`, missing path (rc 2), invalid UTF-8 (rc 2), config keys (`disable`, `disableRules`) and config errors (rc 2) all behave as documented.
- Headless Kiro CLI 3.8.1 with `--trust-tools=@augeron`: the agent loaded and ran `augeron_verify_audit` and returned the same 3 contradiction pairs and 1 broken ref as the direct MCP call.
- Crew gate: blocks a `git commit` event on the bad spec (rc 2), passes the clean spec (rc 0), ignores non-commit events (rc 0), handles JSON-escaped spaces.

### What breaks or misleads, ranked
1. **Medium-high. Crew gate blocks every commit when the specs path is missing.** `augeron-gate.sh` runs the check on `<root>/.kiro/specs` with no existence test. A missing path gives CLI rc 2 and the gate exits 2 (test G, reproduced with `AUGERON_SPECS` set to a missing path; the default path takes the same code). The stderr says "Fix the CONTRADICTION or BROKEN_REF findings", which is wrong for a missing folder. A new repo without specs cannot commit through the gate.
2. **Medium. `augeron check` passes silently on a folder with no Markdown.** `check cli/nomd` (only notes.txt) prints "0 findings in 0 files" and exits 0. A typo in a CI path turns the gate green.
3. **Medium-low. Crew gate false positives.** Any command containing `git commit` text blocks, including `git commit-tree abc` (test H, rc 2) and, by the same regex, `git log --grep "git commit"` or `echo "git commit"` (not run, code-read only).
4. **Medium-low. README accuracy.**
   - Test counts are stale. README says "212 core tests in 21 files" and "35 mcp-server tests in one file". Measured: core 626 in 45 files, mcp-server 107 in 4 files. The README ties the numbers to commit 7ab8210, so drift is expected, but the numbers still mislead.
   - Quickstart says `npm install`; the Kiro section says `npm ci`. Both work.
   - The `disableRules` table omits `INCOSE R2` (passive voice), which the body documents as a flag. The prefix works (0 findings with it set).
   - The § scheme is undocumented for the H1 title. The title is §1, so `## 1. Scope` is §1.1. The Kiro model in step 3 got this wrong ("counts from the first ## heading") and called the §1.2a conflict a probable false positive.
5. **Low-medium. MCP error payloads are heavy and carry no structuredContent.** A bad pipeline token (`Spec.Nope`), an invalid token (`!!!`), and an 11-stage pipeline each return `isError: true`, with the full document audit in `flags` (about 12 KB for the 842-byte payments spec) and the error text only as JSON in `content`. Clients that read structuredContent get nothing on error.
6. **Low. Empty markdown is accepted.** `augeron_parse_document` with `""` returns rootNodes [] and title "Untitled", with no warning.
7. **Low. Kiro trust list not strictly enforced for builtins.** With `--trust-tools=@augeron`, the builtin Read File tool ran without a trust entry. Likely a default read-only allowance. Not verified.
8. **Low. Dev-only critical audit finding.** `npm install` reports 1 critical in cross-spawn 7.0.0-7.0.6 (dev dependency, Windows batch files). Production deps have 0 vulnerabilities. The README is silent.
9. **Low. `invalid UTF-8` path** prints the error and then "0 findings in 0 files", which reads like success.

### Not tested
- Real Crew runtime (only the gate script). Kiro IDE loading of the repo's relative MCP path. VS Code extension. `npm run test:pbt` (subset of npm test). Kiro login-free headless path (Kiro was logged in with Google, so this run used the logged-in account).
- web_fetch on the registry timed out twice. The registry was read with curl.
- Skill loading: `caveman` and `ponytail` failed to load (permission request failed). Style followed by hand.
- Cleanup: scratch removed (gate/, cli/, driver script, registry.json, spec copies). Kept: fresh/, mcpb/, kirotest/, mcp_results.json, kiro_run1.*, s1_*.log, this file. Left untouched: pre-existing /tmp/live items (chrome-web, shots, web.md etc.) and a running node packages/mcp-server process (pid 13430) that is not mine.
