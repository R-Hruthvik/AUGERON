---
name: review-spec
description: Review a Markdown spec or requirements file with Augeron's deterministic audit. Reports contradictions and broken § references first, then requirement smells and ambiguous terms, recommends a fix for each one, and confirms the recommended fixes with a fresh audit. Read-only: never edits the spec file. Use for "review this spec", "check these requirements", "audit this RFC", or "find contradictions".
---

# Review a spec with Augeron

Augeron's audit is deterministic and offline. It needs no network and no API key. Every run on the same text gives the same flags.

## Limits

- The tools and the CLI refuse a Markdown file over 200 KB (204800 UTF-8 bytes). Split a larger spec before you audit it.
- A single `augeron_patch_node` replacement is limited to 20 KB (20480 bytes).
- Do not add `<!-- augeron-disable -->` comments to hide flags so that the audit passes. A hidden CONTRADICTION is still a contradiction.

## Steps

1. Read the spec file and keep its full text. Call this the working text.

2. Run the audit. Call `augeron_run_pipeline` with:
   - `markdown`: the working text
   - `pipeline`: `"Spec.Audit"`
   - `response_format`: `"detailed"`

   Use `detailed`. Read the `flags` array. Each flag has `coordinate`, `type`, `message`, and `relatedCoordinate` when the flag names another paragraph. `concise` returns only counts and the top findings, with no `flags` array, so it cannot show every finding. If `error` is set or the call returns `isError`, the audit did not run. Fix the input and call again. Do not treat that result as clean.

3. Sort the flags into this order:
   1. `CONTRADICTION`: two paragraphs conflict. `relatedCoordinate` names the other paragraph. Decide which paragraph is wrong from the rest of the spec. If the spec does not settle it, leave both paragraphs as they are and report both coordinates to the user.
   2. `BROKEN_REF`: a `§` reference points to a coordinate that does not exist. Call `augeron_parse_document` with the working text. The result is a tree of `rootNodes`, and each node has a `coordinate`. Read the coordinates from that tree, not from a top-level index, which the tool does not send. Point the reference at the right coordinate, or remove it if no target fits. If `truncated` is true, the tree is cut and may not list every node. Split the document to see the rest.
   3. `REQUIREMENT_SMELL`: the sentence breaks an INCOSE or RFC 2119 rule. The message names the phrase. Common cases: a placeholder such as TBD, an open-ended clause, an "and/or" combinator, more than one SHALL or MUST in one requirement, an absolute such as "100%" or "always", or an escape clause such as "if possible". Rewrite the sentence so it has one requirement, a measurable bound, and an explicit condition.
   4. `AMBIGUOUS_TERM`: a vague word such as "fast", "as appropriate", or "where possible". Replace it with a measurable term, or define the term in the spec.
   5. `UNVERIFIED_CLAIM`: a number or claim with no citation. Add a source, or mark it as an assumption. This is the lowest priority.

4. Recommend a fix for each flag. Do not call `augeron_patch_node`, and do not edit, create, or delete any file. For each fix, write the suggested replacement text, labeled with the flag's `coordinate` taken from the newest flags. Work one node at a time. The replacement must be exactly one paragraph, or one heading if the target is a heading. A paragraph cannot become a heading, and the reverse also fails. Keep each replacement within 20 KB (20480 bytes). Coordinates change when a heading is added or renamed, so read them from the newest flags when you label each suggestion.

5. Check the recommended fixes before you report them. Apply the suggested replacements to an in-memory copy of the working text, then call `augeron_run_pipeline` with `Spec.Audit` and `response_format` `"detailed"` on that copy. Do not save the copy. Do not reuse the flags from step 2 as the final result. If a suggestion leaves a flag in place or adds a new one, revise that suggestion and audit the copy again.

6. Stop when the audit of the proposed text shows zero `CONTRADICTION` and zero `BROKEN_REF`. Only then may you say the proposed text passes the gate, and say that the spec file itself has not changed. If `REQUIREMENT_SMELL`, `AMBIGUOUS_TERM`, or `UNVERIFIED_CLAIM` flags remain, list them with their coordinates. Do not call the proposed text clean while any of those remain without saying so.

7. Do not write the working text to the spec file. Report the final working text, or the suggested replacement for each changed node labeled with its coordinate, so the user can apply the change.

## Alternative: the CLI

The CLI runs the same audit in one shell call, with no MCP server. It needs the Augeron checkout built with `npm run build`.

```sh
node packages/cli/dist/index.js check <file>
node packages/cli/dist/index.js check --fail-on CONTRADICTION,BROKEN_REF <file>
node packages/cli/dist/index.js check --format json <file>
```

From a project other than the Augeron checkout, use `node "$AUGERON_HOME/packages/cli/dist/index.js" check ...` instead.

Exit codes:

- `0`: no failing findings.
- `1`: at least one finding has a type named by `--fail-on`. With no `--fail-on`, every finding fails.
- `2`: a usage error, or a file that cannot be read, is not UTF-8, or is over 200 KB. Exit `2` takes priority over `1`.

The CLI still lists every finding when it fails, so read the text report before you recommend any fix. The review steps above are the same for both routes.
