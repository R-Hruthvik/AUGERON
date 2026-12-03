# Progress record

Recorded 2026-11-30, updated after #29, #22, #18 part 2, the #7 decision, and the P0 hardening pass (`27b0c06`).

| File | Contents |
| --- | --- |
| [done.md](done.md) | Issues merged to master, with commits |
| [open.md](open.md) | Open issues, unmerged branches, decisions, and how to resume |
| [verification.md](verification.md) | Test counts, CI, probes, and measurements |
| [agent-runs.md](agent-runs.md) | Agent runs, and what review changed in each |
| [fixes.md](fixes.md) | Fix plan for the 2026-12-02 live evaluation (issues #30-#49), by phase, with a fix log |

## State at a glance

- `master` includes #12, #18, #22, #28 and #29, and the P0 hardening pass `27b0c06`. CI passes on `2f07a01`. The MCP release workflow passed on tag `v0.1.0` (run 46804788932).
- **Tests:** core 678, CLI 115, MCP 108, VS Code 26 (927 in total, all passing). The property tests pass 8 of 8.
- **Issues:** all 28 are closed. #7 is closed as not planned, and #18 and #24 are closed as completed.
- **Unmerged branches:** none.
- **Roadmap and issues:** GitHub issue #24, https://github.com/R-Hruthvik/kiroween/issues/24

## Method

1. Research and live testing used browser-harness, Lighthouse 12, axe-core 4.10.3, and probes against core.
2. Each issue was published to GitHub with labels for its phase, priority and area.
3. Kiro CLI agents on `claude-haiku-5.5` (prompted to use `/caveman full` and `/ponytail full`), run through agent-session-mcp, implemented the issues. Each agent worked in its own git worktree.
4. I reviewed every diff, fixed what was wrong, and re-ran build, typecheck, tests, the property tests, and the fixture probes.
5. I then merged with `--no-ff` and pushed.
