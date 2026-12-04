# How Augeron uses Kiro

This file maps each Kiro feature in the repo to a tracked file or a recorded run. Counts come from local Kiro transcripts under `~/.kiro/sessions/` on the build machine. Each count has a command a reviewer can run to check it. Where a count cannot be proven from a transcript, this file says so.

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

- **`augeron-spec-check`: 1 run.** Transcript: `~/.kiro/sessions/8e2422b100484315/sess_70295eb6-60ae-4cfd-bb03-e24884caf307/messages.jsonl`. The record shows `"name":"augeron-spec-check"`, `"status":"completed"`, and timestamp `2026-12-02T17:15:58.550Z`. Its hook path is `kiroween-wt/a-docs/.kiro/hooks/augeron-spec-check.json`, a worktree that `git worktree list` does not show now. No other transcript on this machine has an `augeron-spec-check` record.
- **`verify-core-invariants` (`.kiro/hooks/verify-invariants.json`): 145 completed runs.** 69 records name this repository's hook path. The other 76 name 16 paths under `kiroween-wt/`. Those worktrees are not in `git worktree list` now, so a reviewer cannot re-run those 76 records from this machine.
- **Totals:** 146 completed `ContextualHookInvoked` records in 32 transcript files. That is the 145 invariant runs plus the one spec-check run.
- **Count command:** `grep -rho '"type":"ContextualHookInvoked","hookId":"[^"]*"' ~/.kiro/sessions --include=messages.jsonl | sort | uniq -c`
- **Not proven:** the record shows that the hook ran and completed. It does not show the command's exit code or its test result.

### `/kiroween-preflight` runs

- **2 transcripts contain an explicit run.** Their user messages are `/kiroween-preflight` and "Run the kiroween-preflight skill":
  - `~/.kiro/sessions/6f1199639a86bf03/sess_0ddf600d-5331-4952-9e11-cd15c16b9df3/messages.jsonl`
  - `~/.kiro/sessions/6f1199639a86bf03/cli_37a58bfa-0172-439a-9de3-4b988756e080_g6wJE3IE/messages.jsonl`
- **Maintainer result at commit `f237790`.** `progress/live-2026-12-02/EVALUATION.md` is not on master. It was removed in `3cb1faa`. Read it with `git show f237790:progress/live-2026-12-02/EVALUATION.md`. Lines 9, 36, and 47 record checks 1 to 5 passing and checks 6 to 8 failing. The failures listed there were: no live demo URL, no demo video, and no `KIRO_USAGE.md`. The `KIRO_USAGE.md` failure no longer applies, because this file is now tracked. On master, `README.md` line 9 still holds placeholder text (`[Live Demo URL]` and `[YouTube Demo Video]`) in place of the two links that checks 6 and 7 read.
- **Count command:** `grep -rl -E '"type":"user","content":"(/kiroween-preflight|Run the kiroween-preflight skill)' ~/.kiro/sessions --include=messages.jsonl`

### MCP tool calls from kiro-cli

- **Headless run, 2026-12-02, kiro-cli 3.5.0** (the version recorded in `.kiro/specs/augeron-workbench/tasks.md`). The evaluation file at `f237790` gives 3.8.1 for the same command. Command shape: `kiro-cli chat --no-interactive --trust-tools=@augeron`. The run loaded the `augeron_verify_audit` tool and called it on a payments spec kept outside this repo. The transcript is `~/.kiro/sessions/2f6c6d37e2663b73/sess_b07f9aac-7021-4516-b730-31a6b933ecd7/messages.jsonl`.
  - Tool load: `"title":"Tool Load"` with `"rawInput":{"id":"tool::augeron::augeron_verify_audit"}`.
  - Tool call: `"title":"@augeron/augeron_verify_audit"`.
  - Result: `"nodeCount": 16`. Findings: 3 CONTRADICTION pairs and 1 BROKEN_REF (`§1.2b`). The evaluation file records the same 3 pairs and 1 broken reference from a direct tool call.
  - Final status: `"status":"success"`, stop reason `end_turn`.
- **Other MCP call records.** Two more calls, `augeron_verify_audit` (`sess_d8a83f88-9744-4b16-8453-e143789d8dc5`) and `augeron_run_pipeline` (`sess_6602d0fd-114d-40ca-af50-f964b9beadb8`), sit in `~/.kiro/sessions/6f1199639a86bf03/`. That directory mixes clients, and this file does not confirm that those two calls came from kiro-cli.
- **Count command:** `grep -rl '"title":"@augeron/augeron_' ~/.kiro/sessions --include=messages.jsonl`

### Kiro CLI agent runs that built the repo

`progress/agent-runs.md` records the implementation work. It was removed from master in `3cb1faa`, so read it at commit `f237790`. Kiro CLI 3.7.1 ran the agents with model `claude-haiku-5.5`, through the agent-session MCP server. Each agent worked in its own worktree and committed to its own branch.

- The batch table has 25 rows (`git show f237790:progress/agent-runs.md | grep -cE '^\| [0-9]'`). The rows name 19 distinct `wt/` branches. Some rows are merges, retries, or a close-out, so the row count is not the same as the number of agent sessions.
- Two runs failed and were relaunched: `wt/j-checks` (network error) and the #22 WIP run (20-minute wall limit).
- Transcripts for these runs are not in this repo, so the row count is the only evidence here.

### Bug found by a Kiro-driven check and fixed

- **What the check found.** The headless run above had the model misread the § numbering. At commit `f237790`, `progress/live-2026-12-02/EVALUATION.md` line 174 says: "The model misread the § scheme and guessed a false positive on §1.2a. The tool flag was correct." The analyzer output was correct. The model's reading was wrong.
- **Fix.** Commit `6155671` (`docs: fix README test counts, add INCOSE R2 disable row, use npm ci, note § numbering (#34)`) adds a note to `README.md`. The note shows that `# Title` is `§1`, `## 2. Performance` under it is `§1.2`, and the first paragraph under Performance is `§1.2a`.
- **Scope.** This is a documentation gap, not an analyzer defect.

## How to check this file

```sh
git ls-files .kiro power-augeron crew-augeron
node packages/cli/dist/index.js check --fail-on CONTRADICTION,BROKEN_REF .kiro/specs
grep -rho '"type":"ContextualHookInvoked","hookId":"[^"]*"' ~/.kiro/sessions --include=messages.jsonl | sort | uniq -c
git show f237790:progress/agent-runs.md | grep -cE '^\| [0-9]'
```
