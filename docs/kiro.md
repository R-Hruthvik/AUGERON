# Using Augeron with Kiro

This repo ships two Kiro integrations for Augeron. Both need a build first:

```sh
npm ci
npm run build
```

## The spec-check hook

`.kiro/hooks/augeron-spec-check.json` runs when you save a Markdown file under `.kiro/specs/`. It runs:

```sh
node packages/cli/dist/index.js check --fail-on CONTRADICTION,BROKEN_REF .kiro/specs
```

The check is deterministic and needs no network or API key. It prints every finding, and it fails only for contradictions and broken `§` references. Other findings, such as unverified numeric claims, are listed but do not fail the run.

To run the same check by hand, use the same command. Add `--format json` or `--format sarif` for a machine-readable report.

## Connecting Kiro to the MCP server

The MCP server exposes Augeron's analyzers to Kiro as tools. This repo already has a server entry in `.kiro/settings/mcp.json`, and it uses a path relative to the repo root.

To set up the server yourself, add this under `mcpServers` in your Kiro MCP config. Replace the path with the absolute path to your checkout. You can get it by running `realpath packages/mcp-server/dist/index.js` from the repo root.

```json
{
  "mcpServers": {
    "augeron": {
      "command": "node",
      "args": ["/absolute/path/to/augeron/packages/mcp-server/dist/index.js"]
    }
  }
}
```

The server needs `npm run build` to have created `packages/mcp-server/dist/index.js`.

## Two passes: Augeron and Analyze Requirements

Augeron is the fast, deterministic pre-check. It finds mechanical problems: broken `§` references, paragraphs that contradict each other, and numeric claims with no citation. It gives the same output on every run.

Kiro's Analyze Requirements is the slower pass that uses an LLM. Use it for the reading that needs judgment after the pre-check is clean. Run Augeron first, so the LLM pass does not spend time on problems a script can find.
