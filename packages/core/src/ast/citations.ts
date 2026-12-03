import type { DocNode, NodeFlag } from "../types.js";
import { visibleText, withoutCodeAndLinkText } from "./markdown.js";

// Bracketed citation keys: [1], [7], [RFC2616], [RFC 2616], [KEP-3157].
export const BRACKET_KEY = /\[(\d+|[A-Za-z][A-Za-z]*[- ]?\d[\w.-]*)\]/g;

// GFM footnote references: [^1], [^note]. The captured key keeps the caret, so it never equals a numeric key.
const FOOTNOTE_REF = /\[(\^[^\]\s]+)\]/g;

// Named reference links: [bench report][b], and the collapsed form [bench report][]. Found by referenceLinks.

// The character before a digits-only bracket that makes it an array index, such as the "[0]" in "x[0]" or "a[1][0]".
const INDEX_PREFIX = /[A-Za-z0-9_)\]]/;

// A CommonMark link reference definition "[label]: destination", or a GFM footnote definition "[^label]: text".
// Found by definitionLabel, which is anchored at the start of the line.
const NON_SPACE = /\S/;

// Heading titles such as "References", "9. References", "14.1 Normative References", or "Sources".
const REFERENCES_HEADING =
  /^(?:\d+(?:\.\d+)*\.?[ \t]+)?(?:(?:normative|informative)[ \t]+)?(?:references?|sources?|bibliography|works cited|citations?)$/i;
// A definition is "[key] Title" on one line, or "[key]" alone with the title on the following lines.
const DEFINITION_LINE = /^[ \t]*\[([^\]\n]+)\](?:[ \t]+\S|[ \t]*$)/gm;

/** Normalizes a citation key so "RFC 2616", "RFC-2616", and "rfc2616" match. */
export function normalizeKey(raw: string): string {
  return raw.replace(/[\s-]+/g, "").toLowerCase();
}

/**
 * Splits off the definitions that open a paragraph. A definition cannot interrupt a paragraph, so only the
 * leading lines that match count. Returns their labels, and the text with those lines blanked. The line count
 * does not change. Lines are read through visibleText, so a definition-like line in a comment or code fence is not
 * a definition.
 */
export function splitDefinitions(text: string): { labels: string[]; rest: string } {
  const visible = visibleText(text).split("\n");
  const labels: string[] = [];
  const rest: string[] = [];
  let leading = true;
  const lines = text.split("\n");
  for (let index = 0; index < lines.length; index += 1) {
    const label = leading ? definitionLabel(visible[index] ?? "") : null;
    if (label !== null) {
      labels.push(label);
      rest.push("");
    } else {
      leading = false;
      rest.push(lines[index] ?? "");
    }
  }
  return { labels, rest: rest.join("\n") };
}

/**
 * Collects the keys that a document defines. A CommonMark or footnote definition counts anywhere in the document.
 * A bracketed "[key] Title" line counts only inside a references section. A section starts at a heading whose
 * title is References, Sources, Bibliography, and so on, and ends at the next heading of the same or a higher
 * level.
 */
export function collectReferenceKeys(nodes: readonly DocNode[]): Set<string> {
  const keys = new Set<string>();
  let sectionDepth: number | null = null;
  for (const node of nodes) {
    if (node.role === "Heading") {
      const title = node.rawText.replace(/^#+[ \t]*/, "").trim();
      if (REFERENCES_HEADING.test(title)) {
        sectionDepth = node.depth;
      } else if (sectionDepth !== null && node.depth <= sectionDepth) {
        sectionDepth = null;
      }
      continue;
    }
    for (const label of splitDefinitions(node.rawText).labels) keys.add(normalizeKey(label));
    if (sectionDepth === null) continue;
    for (const match of node.rawText.matchAll(DEFINITION_LINE)) {
      keys.add(normalizeKey(match[1] ?? ""));
    }
  }
  return keys;
}

/**
 * False for a bracket that is Markdown syntax, not a citation. A bracket right after a backslash is an escape, as in
 * "\[0]". A digits-only bracket right after an identifier character, "_", ")" or "]" is an array index, as in "x[0]".
 */
function isCitationAt(text: string, index: number, raw: string): boolean {
  const before = text.charAt(index - 1);
  if (before === "\\") return false;
  return !(/^\d+$/.test(raw) && INDEX_PREFIX.test(before));
}

/**
 * One BROKEN_REF flag per distinct citation that has no matching definition. Bracketed keys need an entry in the
 * references section, or a definition. Footnote references need a footnote definition. Definition lines themselves
 * are never flagged. A full reference link "[text][id]" leaves only "[id]" to check, so its text is never a citation.
 */
export function citationKeyFlags(text: string, keys: ReadonlySet<string>): NodeFlag[] {
  const scanned = replaceReferenceLinks(withoutCodeAndLinkText(splitDefinitions(text).rest), (link) =>
    link.id ? `[${link.id}]` : " ",
  );
  const refs = [...scanned.matchAll(BRACKET_KEY), ...scanned.matchAll(FOOTNOTE_REF)].sort(
    (a, b) => (a.index ?? 0) - (b.index ?? 0),
  );
  const seen = new Set<string>();
  const flags: NodeFlag[] = [];
  for (const match of refs) {
    const raw = match[1] ?? "";
    const key = normalizeKey(raw);
    if (!isCitationAt(scanned, match.index ?? 0, raw)) continue;
    if (seen.has(key)) continue;
    seen.add(key);
    if (keys.has(key)) continue;
    flags.push(
      raw.startsWith("^")
        ? { type: "BROKEN_REF", message: `Footnote [${raw}] has no matching definition.` }
        : { type: "BROKEN_REF", message: `Citation [${raw}] has no matching entry in the references section.` },
    );
  }
  return flags;
}

/**
 * The citations that clear the unverified-claim check: the markers already on the node, plus each named reference
 * link, such as [bench report][b], whose label has a definition. A label with no definition is not evidence.
 */
export function claimCitations(node: Pick<DocNode, "rawText" | "citations">, keys: ReadonlySet<string>): string[] {
  const scanned = withoutCodeAndLinkText(splitDefinitions(node.rawText).rest);
  const links = referenceLinks(scanned)
    .filter((link) => keys.has(normalizeKey(link.id || link.label)))
    .map((link) => link.text);
  return [...node.citations, ...links];
}

/** One named reference link. `text` is the whole match, `label` is the first bracket, `id` is the second. */
interface ReferenceLink {
  readonly start: number;
  readonly end: number;
  readonly text: string;
  readonly label: string;
  readonly id: string;
}

/**
 * Finds the named reference links in `text`, left to right, without overlap. The rule, tried at each "[":
 * 1. The label runs from the next character to the first "]" or "\n". It must not be empty, and that stop must be "]".
 * 2. The character after that "]" must be "[".
 * 3. The id runs from there to the first "]" or "\n". It may be empty, and that stop must be "]".
 * The match ends after the closing "]" of step 3. A "[" that fails a step does not match, and the scan moves on.
 * Each step has only one possible end, so the match is fixed and there is no backtracking. The first-stop lookup is
 * a table built in one backward pass, so each "[" costs O(1).
 */
function referenceLinks(text: string): ReferenceLink[] {
  if (!text.includes("[")) return [];
  const stops = stopTable(text);
  const links: ReferenceLink[] = [];
  let open = text.indexOf("[");
  while (open !== -1) {
    const link = referenceLinkAt(text, open, stops);
    if (link) {
      links.push(link);
      open = text.indexOf("[", link.end);
    } else {
      open = text.indexOf("[", open + 1);
    }
  }
  return links;
}

/** The rule in referenceLinks, applied at one "[". Returns null when the "[" does not start a link. */
function referenceLinkAt(text: string, open: number, stops: Int32Array): ReferenceLink | null {
  const n = text.length;
  const labelStop = firstStop(stops, open + 1, n);
  if (labelStop >= n || labelStop === open + 1) return null;
  if (text.charAt(labelStop) !== "]" || text.charAt(labelStop + 1) !== "[") return null;
  const idStart = labelStop + 2;
  const idStop = firstStop(stops, idStart, n);
  if (idStop >= n || text.charAt(idStop) !== "]") return null;
  return {
    start: open,
    end: idStop + 1,
    text: text.slice(open, idStop + 1),
    label: text.slice(open + 1, labelStop),
    id: text.slice(idStart, idStop),
  };
}

/** Replaces each named reference link in `text` with the string that `replacement` returns for it. */
function replaceReferenceLinks(text: string, replacement: (link: ReferenceLink) => string): string {
  let out = "";
  let last = 0;
  for (const link of referenceLinks(text)) {
    out += text.slice(last, link.start) + replacement(link);
    last = link.end;
  }
  return out + text.slice(last);
}

/**
 * For each index i in 0..text.length, the index of the first "]" or "\n" at or after i, or text.length when there is
 * none. Entry text.length is always text.length.
 */
function stopTable(text: string): Int32Array {
  const n = text.length;
  const table = new Int32Array(n + 1);
  table[n] = n;
  for (let i = n - 1; i >= 0; i -= 1) {
    const ch = text.charAt(i);
    table[i] = ch === "]" || ch === "\n" ? i : (table[i + 1] ?? n);
  }
  return table;
}

/** The first stop at or after `from`, or `n` when there is none. `from` is at most `n`. */
function firstStop(stops: Int32Array, from: number, n: number): number {
  return stops[from] ?? n;
}

/**
 * The label of a link reference definition line, or null. The regex it replaces is
 * `^ {0,3}\[([^\]\n]*\S[^\]\n]*)\]:[ \t]*\S`. Its label has one \S character, and \S also matches "]", so a label can
 * hold one "]". The rule, anchored at the start of the line:
 * 1. Up to three spaces, then "[". A fourth leading space fails. The label starts after the "[".
 * 2. `first` is the first "]" or "\n" from the label start. It must be "]".
 * 3. Form A: the "]" at `first` is the \S character. The label closes at `second`, the next "]" or "\n" after `first`,
 *    which must be "]". This form comes first, because the regex's greedy part takes the earliest \S slot.
 * 4. Form B: the "]" at `first` closes the label. The label needs a non-whitespace character before `first`.
 * A closing "]" at position c must pass the tail check: a ":" at c+1, then spaces or tabs, then one non-whitespace
 * character. The line is read in linear passes, and each line is checked once because the match is anchored.
 */
function definitionLabel(line: string): string | null {
  let open = 0;
  while (line.charAt(open) === " ") open += 1;
  if (open > 3 || line.charAt(open) !== "[") return null;
  const start = open + 1;
  let first = start;
  let firstNonSpace = -1;
  for (; first < line.length; first += 1) {
    const ch = line.charAt(first);
    if (ch === "]" || ch === "\n") break;
    if (firstNonSpace < 0 && NON_SPACE.test(ch)) firstNonSpace = first;
  }
  if (line.charAt(first) !== "]") return null;
  let second = first + 1;
  for (; second < line.length; second += 1) {
    const ch = line.charAt(second);
    if (ch === "]" || ch === "\n") break;
  }
  if (line.charAt(second) === "]" && closesDefinition(line, second)) return line.slice(start, second);
  if (firstNonSpace >= 0 && closesDefinition(line, first)) return line.slice(start, first);
  return null;
}

/** True when the "]" at `close` is followed by ":", then spaces or tabs, then one non-whitespace character. */
function closesDefinition(line: string, close: number): boolean {
  if (line.charAt(close) !== "]" || line.charAt(close + 1) !== ":") return false;
  let after = close + 2;
  while (line.charAt(after) === " " || line.charAt(after) === "\t") after += 1;
  return NON_SPACE.test(line.charAt(after));
}
