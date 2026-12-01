---
name: kiro-specs
description: Check Kiro spec files under .kiro/specs with Augeron's CLI before running Kiro's Analyze Requirements. Fails on contradictions and broken § references, and explains the augeron-spec-check hook. Use when a spec under .kiro/specs changes, before Analyze Requirements, or when the spec-check hook reports a failure.
---

# Check Kiro specs before Analyze Requirements

Kiro's Analyze Requirements uses an LLM. Run Augeron first. It is fast, deterministic, and offline, so the LLM pass does not spend time on problems a script can find.

## Gate command

The gate fails only on contradictions and broken `§` references. Run it on one spec file:

```sh
node "$AUGERON_HOME/packages/cli/dist/index.js" check --fail-on CONTRADICTION,BROKEN_REF .kiro/specs/<feature>/requirements.md
```

From the Augeron checkout itself, the path is `node packages/cli/dist/index.js`. The CLI needs `npm run build` to have produced `packages/cli/dist/index.js`.

To check every spec at once, pass the folder instead: `.kiro/specs`.

Exit codes:

- `0`: no contradictions or broken references. Run Analyze Requirements.
- `1`: a contradiction or a broken reference was found. Fix it, then run the gate again.
- `2`: a usage error, a file that is not UTF-8, or a file over 200 KB. Fix the command or the file. Exit `2` takes priority over exit `1`.

The report lists every finding, including the ones that do not fail the gate. Each line has the file, the line and column, the flag type, the `§` coordinate, and the message.

## Fix a failure

1. Read the `CONTRADICTION` and `BROKEN_REF` lines. Each contradiction is reported on both paragraphs, and its message names the other one, for example `contradicts "..." in §1b`. The JSON report (`--format json`) gives the same pair as `relatedCoordinate`. A broken reference names the `§` coordinate that is missing.
2. Fix the requirement text in `requirements.md`. Use the `review-spec` skill for the rewrite steps, which include the MCP tools `augeron_patch_node` and `augeron_run_pipeline`.
3. Run the gate again. Repeat until it exits `0`.

Other finding types, such as `REQUIREMENT_SMELL`, `AMBIGUOUS_TERM`, and `UNVERIFIED_CLAIM`, do not fail the gate. Fix them when you have time, because a vague requirement gives Analyze Requirements less to check.

## The augeron-spec-check hook

The Augeron repository ships `.kiro/hooks/augeron-spec-check.json`:

- Name: `augeron-spec-check`
- Trigger: `PostFileSave`
- Matcher: `\.kiro/specs/.*\.md$`
- Command: `node packages/cli/dist/index.js check --fail-on CONTRADICTION,BROKEN_REF .kiro/specs`

After you save any Markdown file under `.kiro/specs`, the hook runs the gate over the whole `.kiro/specs` folder, not just the file you saved. It fails only on contradictions and broken references.

The hook runs from the workspace root and uses the `packages/cli/dist` path. It works in the Augeron repository after `npm run build`. A power cannot install a hook into another project, so copy the hook file into your project's `.kiro/hooks` and change the command path to the absolute path of your Augeron checkout if you want the same behavior there.
