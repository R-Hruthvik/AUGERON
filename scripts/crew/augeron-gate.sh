#!/bin/sh
# Augeron gate for Kiro Crew hooks.
#
# PreToolUse (no args): reads the event JSON on stdin. A git commit event runs the spec check. The check
# passes with exit 0. A failing check exits 2, which denies the tool call, and the reason goes to stderr.
# Any other event exits 0 without running the check.
#
# Stop (--report): always runs the check, prints the findings to stdout, and exits 0.
#
# Environment (optional):
#   AUGERON_HOME   Augeron checkout that has a built CLI. Default: the checkout this script lives in.
#   AUGERON_SPECS  File or folder to check. Default: <root>/.kiro/specs. A relative path counts from <root>.
#
# Crew hooks do not inherit the Gateway environment, so give this script an absolute path.

set -u

mode=gate
if [ "${1:-}" = "--report" ]; then
  mode=report
fi

die() {
  printf 'augeron-gate: %s\n' "$1" >&2
  if [ "$mode" = report ]; then
    exit 0
  fi
  exit 2
}

input=$(cat)

if [ "$mode" = gate ]; then
  # "git" then whitespace then "commit". The separator may be a JSON escape such as \t, \n or \u0020.
  # "commit" must end there: a space, a quote, the end of the input, or a JSON escape. So git commit-tree and
  # git commit-graph do not match.
  if ! printf '%s' "$input" | grep -Eq '(^|[^A-Za-z0-9_])git([[:space:]]|\\[tnr]|\\u00(09|0[aAdD]|20))+commit([[:space:]"]|$|\\[tnr]|\\u00(09|0[aAdD]|20))'; then
    exit 0
  fi
fi

script_dir=$(cd "$(dirname "$0")" && pwd) || die "cannot resolve the script folder"
root=$(cd "$script_dir/../.." && pwd) || die "cannot resolve the repo root"
root=${AUGERON_HOME:-$root}
cli="$root/packages/cli/dist/index.js"
specs=${AUGERON_SPECS:-$root/.kiro/specs}

if [ ! -f "$cli" ]; then
  die "missing $cli. Build the repo first: run npm run build"
fi

# Run from the root so .augeron.json and relative paths resolve the same way on every run.
cd "$root" || die "cannot enter $root"

if [ ! -e "$specs" ]; then
  die "specs path not found: $specs. Set AUGERON_SPECS or create .kiro/specs."
fi

out=$(node "$cli" check --fail-on CONTRADICTION,BROKEN_REF "$specs" 2>&1)
code=$?

if [ "$mode" = report ]; then
  printf '%s\n' "$out"
  exit 0
fi

if [ "$code" -eq 0 ]; then
  exit 0
fi

if [ "$code" -eq 2 ]; then
  # Exit 2 is a usage or read error, such as an unreadable file or a folder with no Markdown. No findings were checked.
  {
    printf 'augeron-gate: git commit blocked. The spec check could not run (exit 2) on %s.\n' "$specs"
    printf '%s\n' "$out"
  } >&2
  exit 2
fi

{
  printf 'augeron-gate: git commit blocked. The spec check failed (exit %s) on %s.\n' "$code" "$specs"
  printf 'Fix the CONTRADICTION or BROKEN_REF findings, then retry the commit.\n'
  printf '%s\n' "$out"
} >&2
exit 2
