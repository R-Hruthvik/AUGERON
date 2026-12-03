# Agent runs

- **Agents:** Kiro CLI 3.7.1 with model `claude-haiku-5.5`, run through agent-session-mcp. Each agent worked in its own worktree under `/home/hruthvik9487/work/kiroween-wt/` and committed to its own branch.
- **What I did with each result:** I reviewed it and merged it myself.
- **Concurrency:** about two runs at once. Other runs waited in the queue.

| Batch | Branch | Issues | Result | What review changed |
| --- | --- | --- | --- | --- |
| 0 | (probe) | – | ok | – |
| 1 | `wt/a-cite` | #8 #9 | ok | none |
| 1 | `wt/b-mcp` | #17 | ok | The 1 MiB cap counted every payload twice, which refused a 200 KB audit. It now counts the payload once. |
| 1 | `wt/c-web` | #23 #25 #26 | ok | localStorage is now kept at any size when IndexedDB fails |
| 2 | `wt/d-offsets` | #13 | ok | The MCP `DocNode` schema now accepts the optional `source` field. Without that, two MCP tests failed. |
| 2 | `wt/e-checks` | #10 part 1 | ok | TBD is now flagged in any sentence, not only in modal sentences |
| 3 | `wt/f-cli` | #14 | ok | Resolved a README merge conflict, and fixed singular wording ("1 finding") |
| 3 | `wt/g-suppress` | #12 part 1 | ok | Singular wording: "1 flag suppressed" |
| 4 | `wt/h-ci` | #15 #16 | ok | The Kiro notes moved out of the gitignored `docs/` into the README. The hook matcher was un-anchored. A failed SARIF upload no longer fails the job. |
| 4 | `wt/i-score` | #11 | ok | none |
| 5 | `wt/k-diff` | #20 | ok | Renumbered `§` references in messages are ignored when matching flags. The file name was added to the log. The summary line comes first in the log entry. |
| 5 | `wt/j-checks` | #10 part 2 | **failed**: network error ("Kiro cannot reach the net…") | Relaunched, and the second run continued from the uncommitted work |
| 5 (retry) | `wt/j-checks` | #10 part 2 | ok | "always-on" and MoSCoW labels such as "Must have" are no longer flagged |
| 6 | `wt/m-sdk` | #18 part 1 | ok | none. The agent ran an official codemod and compared the v1 and v2 servers' wire output. |
| 7 | `wt/n-review` | #21 | ok | Review.Comment's log line now shows what was added. I found this in a live browser check. |
| 7 | `wt/o-vscode` | #19 | ok | none |
| 8 | `wt/p-checks3` | #10 part 3 | ok | none |
| 8 | `wt/q-power` | #16 part 2 | ok | none |
| 9 | `wt/s-passive` | #28 | ok, stopped before merge | not reviewed yet |
| 9 | `wt/r-config` | #12 part 2 | **cancelled** at the owner's request | Saved as WIP commit `96d47ba` |
| 10 | merge `2f07a01` | #29 | ok | Reviewer fixes: `@augeron` added to the `spec-reviewer` tools, and a self-referencing env entry removed |
| 10 | WIP `4b00a04` | #22 | **failed**: hit the 20-minute wall limit | WIP committed as `4b00a04`. Relaunched, and the resume run finished it. |
| 10 (retry) | merge `b1abd62` | #22 | ok | Label match is case-insensitive (`7f3aeb5`). Pairing needs 2 shared topic stems, and stems in more than 10% of requirement sentences are dropped. The model download notice is logged before the download starts. |
| 11 | merge `690d9f3` | #18 part 2 | ok, about 5.5 min | Nothing recorded. The v0.1.0 dry run and tag run both passed. |
| 11 (close-out) | `wt/progress` | #7 #18 #24 | ok | Docs and GitHub only, no code. Closed #7 as not planned, and #18 and #24 as completed. |

## Practices that worked

- Each prompt gave the exact files to read, the commands that must pass, the commit message, and the issue reference.
- Each prompt asked for a fixture probe with a verdict on every new flag. This caught false positives before merge: `[RFC2818]` read as an acronym, the token/signature quantifier pair, and a bracketed actor read as passive voice.
- I re-ran every agent's claims myself after merging: the full test suite, the 16-defect probe, the CLI and MCP smoke tests, and the browser checks.
- Agents reported their doubts at the end. Most of the review fixes came from those reports.

## Resumed sessions

Both prompts asked the agents to activate `/caveman full` and `/ponytail full`. **Both agents reported the skill load failed with an unanswered permission request.** They followed the terse, minimal-change style by hand instead. Batch 10 agents and the batch 11 close-out run hit the same permission prompt.

Operator limits reject a larger `wall_timeout_ms`, so the #22 run needed a resume run to finish.

| Branch | Issue | Result | What review found |
| --- | --- | --- | --- |
| `wt/s-passive` | #28 | ok, `c1a54e8` | none. A CLI check confirmed "by default" is flagged and "by the gateway" is not. |
| `wt/r-config` | #12 part 2 | ok, `81bfd81` | The WIP built cleanly. One test expectation was wrong and was fixed. A CLI check confirmed `disableRules`, `glossary` and exit 2 on a bad config. |

## P0 hardening pass (commit `27b0c06`)

Five subagents ran on this pass. The work split by area: core, CLI, and scripts.

| Run | Area | Result | What happened and what review changed |
| --- | --- | --- | --- |
| Core 1 | suppress.ts, parser.ts | **Stalled** in a shell command, then cancelled | Its edits to `suppress.ts` and `parser.ts` were on disk. A new run verified them. |
| Core 2 | verify and finish core 1's work | ok | Found that `parseDocument` on 50,000 backticks spent its time in `markdown.ts` regexes. |
| Core 3 | `markdown.ts`, shared `codeSpans.ts` | ok, 50,000-backtick target still missed | Found `proseForAudit`, which had the same regex. |
| Core 4 | `proseForAudit` and the link regex | ok | Reported `citations.ts` as the remaining cause. |
| Core 5 | `citations.ts` | **Cancelled** after a partial edit | Its partial edit builds and passes all tests, so it stayed in the commit. |
| CLI | `packages/cli` | ok, 115 tests | Changed two existing assertions in `check.test.ts`, because the empty-run rule removes the `0 findings in 0 files` line. |
| Scripts | `scripts/` | ok | Reported the Windows space issue, and the gate's `fs_write` false positive. Did not fix either. |

Process notes:
- Long runs with many fuzz and timing steps stalled or were cancelled. Splitting the work into smaller milestones helped.
- Before the commit I passed `core.hooksPath=/dev/null`. No hooks were installed, so nothing was skipped.
