import type { DocNode, NodeFlag } from "../types.js";
import { visibleText, withoutCodeAndLinkText } from "./markdown.js";

// Bracketed citation keys: [1], [7], [RFC2616], [RFC 2616], [KEP-3157].
export const BRACKET_KEY = /\[(\d+|[A-Za-z][A-Za-z]*[- ]?\d[\w.-]*)\]/g;

// GFM footnote references: [^1], [^note]. The captured key keeps the caret, so it never equals a numeric key.
const FOOTNOTE_REF = /\[(\^[^\]\s]+)\]/g;

// Named reference links: [bench report][b], and the collapsed form [bench report][].
const REFERENCE_LINK = /\[([^\]\n]+)\]\[([^\]\n]*)\]/g;

// The character before a digits-only bracket that makes it an array index, such as the "[0]" in "x[0]" or "a[1][0]".
const INDEX_PREFIX = /[A-Za-z0-9_)\]]/;

// A CommonMark link reference definition "[label]: destination", or a GFM footnote definition "[^label]: text".
// Up to three spaces of indent are allowed. The label must contain a non-space character.
const DEFINITION_START = /^ {0,3}\[([^\]\n]*\S[^\]\n]*)\]:[ \t]*\S/;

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
    const match = leading ? DEFINITION_START.exec(visible[index] ?? "") : null;
    if (match) {
      labels.push(match[1] ?? "");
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
  const scanned = withoutCodeAndLinkText(splitDefinitions(text).rest).replace(
    REFERENCE_LINK,
    (_whole: string, _label: string, id: string) => (id ? `[${id}]` : " "),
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
  const links = [...scanned.matchAll(REFERENCE_LINK)]
    .filter((match) => keys.has(normalizeKey(match[2] || (match[1] ?? ""))))
    .map((match) => match[0]);
  return [...node.citations, ...links];
}
