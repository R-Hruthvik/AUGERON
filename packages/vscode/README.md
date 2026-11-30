# Augeron for VS Code

Augeron runs its audit on Markdown specs inside the extension. It does not start a language server, and it makes no network calls.

Each open Markdown file is checked on open, on save, and 300 ms after you stop typing. Findings appear in the Problems panel and as squiggles:

| Finding | Severity |
| --- | --- |
| Contradiction between two sentences | Error |
| Broken `§` reference | Error |
| Unverified claim, vague term, requirement smell | Warning |
| File over 200 KB, not checked | Info |

## Commands and settings

- **Augeron: Audit this file** re-checks the active Markdown file and shows the finding count in the status bar for 3 seconds.
- **`augeron.enable`** (default `true`) turns the audit on or off. When it is off, Augeron clears its diagnostics.

Quick fixes are not included yet.

## Build and install

From the repository root:

```sh
npm install
npm --workspace=packages/vscode run build
cd packages/vscode
npx --yes @vscode/vsce@latest package --no-dependencies --allow-missing-repository
code --install-extension augeron-vscode-0.1.0.vsix
```

The audit is the same one the `augeron` CLI and the MCP server run, from `@augeron/core`.
