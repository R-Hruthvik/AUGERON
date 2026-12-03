#!/bin/sh
# Augeron gate for Kiro Crew hooks.
#
# PreToolUse (no args): reads the event JSON on stdin. If the event runs git commit, the spec check runs. The check
# passes with exit 0. A failing check exits 2, which denies the tool call, and the reason goes to stderr. Any other
# event exits 0 without running the check.
#
# A git commit is "git", then zero or more global options, then "commit" as a whole word. The options are -C and -c
# (each with a value), -p, -P, --git-dir, --work-tree and --namespace (each with a value), and any other --name or
# --name=value flag. Words may be quoted with ' or ". When the event has "command" string fields, only those values
# are checked. Otherwise the whole input is checked, so an unknown payload fails closed.
#
# Stop (--report): always runs the check, prints the findings to stdout, and exits 0.
#
# Environment (optional):
#   AUGERON_HOME   Augeron checkout that has a built CLI. Default: the checkout this script lives in.
#   AUGERON_SPECS  File or folder to check. Default: $PWD/.kiro/specs, where $PWD is the directory the hook runs
#                  in. A relative path counts from that directory. A path that does not exist fails closed.
#
# The CLI runs from the caller's directory, so that project's .augeron.json applies.
# Crew hooks do not inherit the Gateway environment, so give this script an absolute path.

set -u

# Capture the caller's directory before anything changes the working directory.
start_dir=$PWD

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
  # POSIX ERE pieces for grep -E. A quote is a raw ' or ", or \" as written inside a JSON string.
  sq="'"
  dq='"'
  # One separator: a space, tab, newline or CR, the JSON escape of one, or the "," between items of a JSON array.
  sep="([[:space:]]|\\\\[tnr]|\\\\u00(09|0[aAdD]|20)|${dq}[[:space:]]*,[[:space:]]*${dq})"
  # An optional quote around a word.
  quote="(\\\\\"|[${sq}${dq}])"
  # A word argument: bare text and quoted parts, such as user.name=\"a b\". The quoted parts are '...' or \"...\".
  val="((${sq}[^${sq}]*${sq}|\\\\${dq}[^${dq}]*\\\\${dq}|[^[:space:]${sq}${dq}\\\\])+)"
  # One global option. -C, -c, --git-dir, --work-tree and --namespace take a separate value.
  opt="(-[cC]${sep}+${val}|--(git-dir|work-tree|namespace)${sep}+${val}|--[A-Za-z0-9][A-Za-z0-9-]*(=${val})?|-[pP])"
  # The word must start at a line start, after a non-word character, or after a JSON escape such as \n.
  before='(^|[^A-Za-z0-9_]|\\[tnr]|\\u00(09|0[aAdD]|20))'
  # "commit" must end at a character that cannot continue a word. So commit-tree and commit-graph do not match.
  commit_re="${before}git${quote}?(${sep}+${opt})*${sep}+${quote}?commit([^A-Za-z0-9_-]|\$)"

  # Check only the "command" string values when the event has them. Otherwise check the whole input.
  commands=$(printf '%s\n' "$input" | grep -o -E '"command"[[:space:]]*:[[:space:]]*"([^"\\]|\\.)*"')
  if [ -n "$commands" ]; then
    subject=$(printf '%s\n' "$commands" | sed -e 's/^"command"[[:space:]]*:[[:space:]]*"//' -e 's/"$//')
  else
    subject=$input
  fi

  if ! printf '%s\n' "$subject" | grep -Eq -e "$commit_re"; then
    exit 0
  fi
fi

script_dir=$(cd "$(dirname "$0")" && pwd) || die "cannot resolve the script folder"
root=$(cd "$script_dir/../.." && pwd) || die "cannot resolve the repo root"
root=${AUGERON_HOME:-$root}
case "$root" in
  /*) ;;
  *) root="$start_dir/$root" ;;
esac
cli="$root/packages/cli/dist/index.js"
specs=${AUGERON_SPECS:-$start_dir/.kiro/specs}
case "$specs" in
  /*) ;;
  *) specs="$start_dir/$specs" ;;
esac

if [ ! -f "$cli" ]; then
  die "missing $cli. Build the repo first: run npm run build"
fi

if [ ! -e "$specs" ]; then
  die "specs path not found: $specs. Set AUGERON_SPECS or create .kiro/specs."
fi

# Run from the caller's directory, so that project's .augeron.json and relative paths resolve.
cd "$start_dir" || die "cannot enter $start_dir"

out=$(node "$cli" check --fail-on CONTRADICTION,BROKEN_REF "$specs" 2>&1)
code=$?

if [ "$code" -eq 127 ]; then
  die "node was not found in PATH, so the spec check could not run. Install Node.js or add it to the hook's PATH."
fi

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
