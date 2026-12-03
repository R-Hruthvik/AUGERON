// Inline suppression of audit flags, in the style of markdownlint. A directive is an HTML comment that is a body
// block by itself, separated from its neighbors by blank lines:
//
//   <!-- augeron-disable-next -->              every flag on the next node
//   <!-- augeron-disable-next TYPE,TYPE -->    only the listed flag types on the next node
//   <!-- augeron-disable TYPE,TYPE -->         the listed types (every type when there is no list) on each node
//                                             until augeron-enable
//   <!-- augeron-enable -->                    ends every disable range
//
// A comment inside a code fence, or inside a paragraph, is text and does nothing. An unknown type name is ignored.
// A list with only unknown names suppresses nothing, so a typo never hides a finding. A comment node never carries
// flags. Suppression only filters flags. It never changes rawText or the tree's shape.
import type { DocNode, FlagType, NodeFlag } from "../types.js";

/** Every flag type. The Record type makes the compiler reject a missing or misspelled entry. */
const KNOWN_TYPES: Readonly<Record<FlagType, true>> = {
  UNVERIFIED_CLAIM: true,
  CONTRADICTION: true,
  AMBIGUOUS_TERM: true,
  REQUIREMENT_SMELL: true,
  BROKEN_REF: true,
};

function isFlagType(name: string): name is FlagType {
  return Object.hasOwn(KNOWN_TYPES, name);
}

/** The flag types one directive covers. `all` covers every type. */
interface Scope {
  readonly all: boolean;
  readonly types: ReadonlySet<FlagType>;
}

const NO_TYPES: Scope = { all: false, types: new Set<FlagType>() };
const ALL_TYPES: Scope = { all: true, types: new Set<FlagType>() };

type Directive = { kind: "next" | "disable"; scope: Scope } | { kind: "enable" };

type Keyword = "disable-next" | "disable" | "enable";

/** Longest first, so "disable-next" is read before "disable". */
const KEYWORDS: readonly Keyword[] = ["disable-next", "disable", "enable"];

const LINE_BREAK = /[\n\r\u2028\u2029]/;

/**
 * Reads one line directive: "<!--", spaces or tabs, "augeron-", the keyword, an optional list, and "-->". Returns
 * null for anything else. It accepts the same inputs as the pattern
 * /^<!--[ \t]*augeron-(disable-next|disable|enable)(?:[ \t]+(.*?))?[ \t]*-->$/ applied to the trimmed text. That
 * pattern backtracked cubically on a long run of spaces (its "[ \t]+" and the lazy "(.*?)" each retry over the run,
 * and "[ \t]*" retries inside that), so this scan is linear and uses no regex quantifiers.
 */
function parseDirective(text: string): { keyword: Keyword; list: string } | null {
  const trimmed = text.trim();
  // Require 7 characters so the "<!--" and the "-->" never share a character, as in "<!---->".
  if (trimmed.length < 7 || !trimmed.startsWith("<!--") || !trimmed.endsWith("-->")) return null;
  const inner = trimmed.slice(4, -3);
  let at = 0;
  while (inner[at] === " " || inner[at] === "\t") at += 1;
  if (!inner.startsWith("augeron-", at)) return null;
  at += "augeron-".length;
  const keyword = KEYWORDS.find((word) => inner.startsWith(word, at));
  if (keyword === undefined) return null;
  at += keyword.length;
  // The keyword must end the inner text or be followed by a space or tab, so "disablefoo" is not a directive.
  if (at < inner.length && inner[at] !== " " && inner[at] !== "\t") return null;
  // The old "." could not match a line break. Check before trimming, because trim() would remove a leading or
  // trailing break and hide it.
  const rest = inner.slice(at);
  if (LINE_BREAK.test(rest)) return null;
  return { keyword, list: rest.trim() };
}

/** True when the block is an HTML comment and nothing else: it starts with "<!--" and its first "-->" ends the block. */
export function isCommentBlock(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed.startsWith("<!--")) return false;
  const close = trimmed.indexOf("-->");
  return close === -1 || close + 3 === trimmed.length;
}

/** The directive a comment block holds, or null for an ordinary comment. "augeron-enable" takes no list. */
function directiveOf(text: string): Directive | null {
  const parsed = parseDirective(text);
  if (parsed === null) return null;
  const { keyword, list } = parsed;
  if (keyword === "enable") return list === "" ? { kind: "enable" } : null;
  const kind = keyword === "disable-next" ? "next" : "disable";
  if (list === "") return { kind, scope: ALL_TYPES };
  const types = new Set<FlagType>();
  for (const name of list.split(/[\s,]+/)) {
    if (isFlagType(name)) types.add(name);
  }
  return { kind, scope: { all: false, types } };
}

function union(a: Scope, b: Scope): Scope {
  if (a.all || b.all) return ALL_TYPES;
  return { all: false, types: new Set([...a.types, ...b.types]) };
}

function covers(scope: Scope, type: FlagType): boolean {
  return scope.all || scope.types.has(type);
}

/**
 * Filters each node's flags by the directives in `nodes`. `nodes` is the flattened tree in document order, and
 * `flagsById` holds every node's flags before suppression. Returns a new map with one entry per node. Nodes
 * without flags map to an empty array.
 *
 * A disable-next waits for the next node that is not a comment block, so stacked directives all apply to that node.
 * A disable range covers every node after it, and it ends at augeron-enable or at the end of the document.
 *
 * CONTRADICTION is stored on both nodes of a pair. Suppressing one side removes only that side's flag. The other
 * side keeps its flag, and that flag still names the hidden coordinate in relatedCoordinate. A reader can then see
 * which suppressed paragraph disagrees with it.
 */
export function suppressFlags(
  nodes: readonly DocNode[],
  flagsById: ReadonlyMap<string, readonly NodeFlag[]>,
): Map<string, NodeFlag[]> {
  const out = new Map<string, NodeFlag[]>();
  let ranges = NO_TYPES;
  let nextNode = NO_TYPES;
  for (const node of nodes) {
    if (isCommentBlock(node.rawText)) {
      const directive = directiveOf(node.rawText);
      if (directive?.kind === "disable") ranges = union(ranges, directive.scope);
      if (directive?.kind === "enable") ranges = NO_TYPES;
      if (directive?.kind === "next") nextNode = union(nextNode, directive.scope);
      out.set(node.id, []);
      continue;
    }
    const scope = union(ranges, nextNode);
    nextNode = NO_TYPES;
    out.set(
      node.id,
      (flagsById.get(node.id) ?? []).filter((flag) => !covers(scope, flag.type)),
    );
  }
  return out;
}

/**
 * How many flags the directives removed from `nodes`, which should be the nodes a command reports on. Comment
 * blocks are skipped, because they never carry findings.
 */
export function countSuppressed(
  nodes: readonly DocNode[],
  before: ReadonlyMap<string, readonly NodeFlag[]>,
  after: ReadonlyMap<string, readonly NodeFlag[]>,
): number {
  let total = 0;
  for (const node of nodes) {
    if (isCommentBlock(node.rawText)) continue;
    total += (before.get(node.id)?.length ?? 0) - (after.get(node.id)?.length ?? 0);
  }
  return total;
}
