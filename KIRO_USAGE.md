# How Augeron uses Kiro

This file maps each Kiro feature in the repo to a tracked file or a recorded run. Counts come from local Kiro transcripts under `~/.kiro/sessions/` on the build machine. Each count has a command a reviewer can run to check it. Where a count cannot be proven from a transcript, this file says so.

<!-- TODO(owner): Demo video: <public link, under 3 minutes>. Owner decides whether this goes in README. -->
<!-- TODO(owner): Live demo: <deployed app URL, not localhost>. Owner decides whether this goes in README. -->

## Kiro artifacts in the repo

List them with `git ls-files .kiro power-augeron crew-augeron`.

| Feature | Files | What it does |
| --- | --- | --- |
| Steering | `.kiro/steering/architecture.md`, `oberon-nls-grammar.md`, `product.md` | Package boundaries and the deterministic-fallback rule, the `§` coordinate and command token grammar, and the zero-menu UX rules. Kiro loads these into every session. |
| Specs | `.kiro/specs/augeron-workbench/requirements.md`, `design.md`, `tasks.md`, `ui-design.md` | The spec the implementation followed. The spec-check hook checks these files. |
| Hook: `augeron-spec-check` | `.kiro/hooks/augeron-spec-check.json` | On save of a Markdown file under `.kiro/specs/`, runs `node packages/cli/dist/index.js check --fail-on CONTRADICTION,BROKEN_REF .kiro/specs`. |
| Hook: `verify-core-invariants` | `.kiro/hooks/verify-invariants.json` | On save of a `packages/core/src/*.ts` file, runs `npm --workspace=packages/core run test:pbt` (the fast-check invariant suite). |
| Skill | `.kiro/skills/kiroween-preflight/SKILL.md` | Eight readiness checks for the submission. |
| MCP server | `.kiro/settings/mcp.json` | Registers the `augeron` stdio server (`node packages/mcp-server/dist/index.js`) and auto-approves four of its tools. |
| Power | `power-augeron/` (`plugin.json`, `mcp.json`, skills `review-spec` and `kiro-specs`) | Packages the same server and two skills for installing into Kiro. |
| Crew App | `crew-augeron/` (`app.json`, `agents/spec-reviewer.json`, skills `kiro-specs` and `review-spec`) | Kiro Crew app with a spec-reviewer agent that uses the Augeron MCP tools. |

## Evidence

### Hook runs

Kiro writes a `ContextualHookInvoked` record to each session's `messages.jsonl` when a hook runs. The record includes the hook file path, the hook name, and a status.

- **`augeron-spec-check`: 1 run in this worktree (`wt/a-docs`).** Transcript: `~/.kiro/sessions/8e2422b100484315/sess_70295eb6-60ae-4cfd-bb03-e24884caf307/messages.jsonl`. The record shows `"name":"augeron-spec-check"`, `"status":"completed"`, and timestamp `2026-12-02T17:15:58Z`. No other transcript on this machine has an `augeron-spec-check` record.
- **`verify-core-invariants`: 130 completed runs in 26 transcript files.** 66 runs point at this repository's `.kiro/hooks/verify-invariants.json` (10 transcript files). The other 64 point at earlier git worktrees of this repository. None of those worktree paths appears in `git worktree list` now, so a reviewer cannot re-run those records from this machine.
- **Count command:** `grep -rho '"type":"ContextualHookInvoked","hookId":"[^"]*"' ~/.kiro/sessions --include=messages.jsonl | sort | uniq -c`
- **Not proven:** the record shows that the hook ran and completed. It does not show the command's exit code or its test result.

### `/kiroween-preflight` runs

- **2 explicit runs in transcripts.**
  - `~/.kiro/sessions/6f1199639a86bf03/sess_0ddf600d-5331-4952-9e11-cd15c16b9df3/messages.jsonl`, user message `/kiroween-preflight` on 2026-11-19. The agent's own report in that transcript says check 1 fails because `mcp.json` is missing, and checks 2 to 5 pass. The MCP config is now tracked, so check 1 would pass on this tree.
  - `~/.kiro/sessions/6f1199639a86bf03/cli_37a58bfa-0172-439a-9de3-4b988756e080_g6wJE3IE/messages.jsonl`, user message "Run the kiroween-preflight skill" on 2026-11-19. Its tool results show three commands that exited 0 and one that exited 1. This transcript has no final pass or fail summary, so this file gives no verdict.
- **Maintainer result in `progress/live-2026-12-02/EVALUATION.md`.** This file was removed from the tree in the hygiene pass. Read it at commit `f237790` with `git show f237790:progress/live-2026-12-02/EVALUATION.md`. Lines 9, 36, and 47 say checks 1 to 5 pass and checks 6 to 8 fail (no live demo URL, no demo video, no `KIRO_USAGE.md`). That is 5 of 8 passing, not 4 of 8.
- **Count command:** `grep -rl -E '"type":"user","content":"(/kiroween-preflight|Run the kiroween-preflight skill)' ~/.kiro/sessions --include=messages.jsonl`

### MCP tool calls from kiro-cli

- **Headless run, 2026-12-02.** Command shape: `kiro-cli chat --no-interactive --trust-tools=@augeron`. It loaded the `augeron_verify_audit` tool and called it on a payments spec at `/tmp/live/kirotest/.kiro/specs/payments.md`. The transcript is `~/.kiro/sessions/2f6c6d37e2663b73/sess_b07f9aac-7021-4516-b730-31a6b933ecd7/messages.jsonl`. The same session ID appears in the run log `/tmp/live/kiro_run1.jsonl`, which is outside the repo.
  - Tool load: `"title":"Tool Load"` with `"rawInput":{"id":"tool::augeron::augeron_verify_audit"}`.
  - Tool call: `"title":"@augeron/augeron_verify_audit"`.
  - Result: `"ok": false`, `"nodeCount": 16`, and a bijection check with no errors.
  - Findings that the run reported: 3 CONTRADICTION pairs (§1.2a, §1.3a and §1.3b, §1.3c and §1.3d) and 1 BROKEN_REF (§1.2b). `augeron check` on the same file prints the same findings.
  - Final status: `"status":"success"`, `"stopReason":"end_turn"`.
- **Other MCP call records.** Two more calls, `augeron_verify_audit` (`sess_d8a83f88-…`, 2026-11-19) and `augeron_run_pipeline` (`sess_6602d0fd-…`, 2026-11-19), sit in `~/.kiro/sessions/6f1199639a86bf03/`. That directory mixes clients, and this file does not confirm that those two calls came from kiro-cli.
- **Count command:** `grep -rl '"title":"@augeron/augeron_' ~/.kiro/sessions --include=messages.jsonl`

### Kiro CLI agent runs that built the repo

`progress/agent-runs.md` records the implementation work. It was removed from the tree in the hygiene pass, so read it at commit `f237790`. Kiro CLI 3.7.1 ran the agents with model `claude-haiku-5.5`, through the agent-session MCP server. Each agent worked in its own worktree and committed to its own branch.

- The batch table has 25 rows (`git show f237790:progress/agent-runs.md | grep -cE '^\| [0-9]'`). The rows name 19 distinct `wt/` branches. Some rows are merges, retries, or a close-out, so the row count is not the same as the number of agent sessions.
- Two runs failed and were relaunched: `wt/j-checks` (network error) and the #22 WIP run (20-minute wall limit).
- Transcripts for these runs are not in this repo, so the row count is the only evidence here.

### Bug found by a Kiro-driven check and fixed

- **What the check found.** The headless run above had the model state that the tool "counts from the first `##` heading as §1". That is wrong. The spec has `# Payments Service Specification` as the top-level heading, and `## 2. Performance` is `§1.2`. The tool's findings for `§1.2a` under "2. Performance" match the H1 scheme. The model's final text is on the last line of `/tmp/live/kiro_run1.jsonl`, in the `"finalText"` field of `runFinished`.
- **Fix.** Commit `6155671` (`docs: fix README test counts, add INCOSE R2 disable row, use npm ci, note § numbering (#34)`) adds a note to the README View codes section. The note gives the H1 to `§1` example and the `§1.2a` paragraph coordinate.
- **Scope.** This is a documentation gap, not an analyzer defect. The analyzer output was correct.

## How to check this file

```sh
git ls-files .kiro power-augeron crew-augeron
node packages/cli/dist/index.js check --fail-on CONTRADICTION,BROKEN_REF .kiro/specs
grep -rho '"type":"ContextualHookInvoked","hookId":"[^"]*"' ~/.kiro/sessions --include=messages.jsonl | sort | uniq -c
git show f237790:progress/agent-runs.md | grep -cE '^\| [0-9]'
```
