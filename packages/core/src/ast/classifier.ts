import type { DocNode, NodeFlag, SemanticRole } from "../types.js";
import { CITATION_PATTERN, REF_PATTERN } from "./coordinate.js";
import { BRACKET_KEY, claimCitations } from "./citations.js";
import { citableText, proseForAudit, visibleText, withoutCodeAndLinkText, withoutTableRows } from "./markdown.js";

/**
 * A quantity is a number with a unit or a currency sign. Bare numbers are not quantities, so
 * "Section 7", "port 443", "428 status code", "2024", "HTTP/1.1", and "1." never count as claims.
 * A decade written with "s", such as "1980s", "2020s", or "'80s", is not a number of seconds. Only 1900s to 2090s
 * count as decades, so "1200s" and "1800s" stay seconds.
 */
export const QUANTITY_PATTERN =
  /(?<![\w./])(\d[\d,]*(?:\.\d+)?)[ \t]*(%|percent\b|milliseconds?\b|ms\b|seconds?\b|secs?\b|(?<!\b(?:19|20)\d0|['\u2019]\d0)s\b|minutes?\b|mins?\b|hours?\b|hrs?\b|h\b|days?\b|weeks?\b|months?\b|years?\b|[KMGT]?B\b|times\b|requests?\b|users?\b|customers?\b|errors?\b|transactions?\b|queries\b|rps\b|qps\b)/gi;

/**
 * Quantity matches in `text`, in order. "/" before a number keeps versions such as "HTTP/1.1" out.
 * A three-digit number before a capitalized "Request" name, such as "431 Request Header Fields Too Large",
 * is a status code, not a quantity.
 */
export function quantityMatches(text: string): RegExpMatchArray[] {
  const out: RegExpMatchArray[] = [];
  for (const match of text.matchAll(new RegExp(QUANTITY_PATTERN.source, "gi"))) {
    const end = (match.index ?? 0) + match[0].length;
    const isStatusName =
      (match[1] ?? "").length === 3 && /^Request$/.test(match[2] ?? "") && /^[ \t]+[A-Z]/.test(text.slice(end));
    if (!isStatusName) out.push(match);
  }
  return out;
}

export const CURRENCY_PATTERN = /([$€£])[ \t]?(\d[\d,]*(?:\.\d+)?)/g;

const COMPARATIVE_PATTERN =
  /\b(faster|slower|better|worse|reduces?|reduced|reducing|improves?|improved|outperforms?|cuts?|doubles?|halves?|twice|lower than|higher than)\b/gi;

/** Comparative adjectives that describe a thing after a determiner, as in "the slower pass", when no "than" follows. */
const DESCRIPTIVE_COMPARATIVES: ReadonlySet<string> = new Set(["faster", "slower", "better", "worse"]);
const DETERMINER_BEFORE = /\b(?:the|a|an|this|that|its|their|our)\s+$/i;

/**
 * The first comparative that makes a claim. "the slower pass that uses an LLM" names a thing, so a comparative
 * adjective right after a determiner is skipped unless "than" follows it.
 */
function comparativeClaim(text: string): string | null {
  for (const match of text.matchAll(COMPARATIVE_PATTERN)) {
    const word = match[1] ?? match[0];
    const index = match.index ?? 0;
    const descriptive =
      DESCRIPTIVE_COMPARATIVES.has(word.toLowerCase()) &&
      DETERMINER_BEFORE.test(text.slice(Math.max(0, index - 16), index)) &&
      !/^\s+than\b/i.test(text.slice(index + match[0].length));
    if (!descriptive) return word;
  }
  return null;
}

const DEONTIC_PATTERN = /\b(?:SHALL|MUST|REQUIRED|SHOULD|NEVER|PROHIBITED)\b/;
const EVIDENCE_PATTERN = new RegExp(String.raw`\[\d+\]|https?:\/\/|\(Source:|\[\^[^\]\s]+\]|${BRACKET_KEY.source}`);
const CODE_FENCE_PATTERN = /^[ \t]{0,3}(`{3,}|~{3,})/;

/** True when the node text starts a fenced code block. Fenced code is never a claim or a requirement. */
export function isCodeFence(text: string): boolean {
  return CODE_FENCE_PATTERN.test(text);
}

export interface ClaimMatch {
  kind: "numeric" | "comparative";
  trigger: string;
}

/** Numeric claims take precedence. Comparative claims are words such as "faster" or "reduces". */
export function claimOf(text: string): ClaimMatch | null {
  const withoutUrls = text.replace(/https?:\/\/\S+/g, " ");
  // Fresh RegExp objects keep the global lastIndex state out of these calls.
  const quantity = quantityMatches(withoutUrls)[0];
  if (quantity) return { kind: "numeric", trigger: quantity[0].trim() };
  const currency = new RegExp(CURRENCY_PATTERN.source).exec(withoutUrls);
  if (currency) return { kind: "numeric", trigger: currency[0] };
  const comparative = comparativeClaim(withoutUrls);
  if (comparative !== null) return { kind: "comparative", trigger: comparative };
  return null;
}

/**
 * Role priority follows SPEC.md section 2.1 and BUILD_PLAN.md section 3.1. The keyword, evidence, and claim checks
 * read the visible text, so comment text and code spans do not set a role. The code-fence check reads the raw text.
 */
export function classifyRole(text: string, isHeading: boolean): SemanticRole {
  if (isHeading) return "Heading";
  if (isCodeFence(text)) return "Prose";
  const visible = visibleText(text);
  if (DEONTIC_PATTERN.test(visible)) return "Requirement";
  if (EVIDENCE_PATTERN.test(visible)) return "Evidence";
  if (/\b(?:assume|assuming|hypothesis|presume)\b/i.test(visible)) return "Assumption";
  if (claimOf(visible.replace(CITATION_PATTERN, " ")) !== null) return "Claim";
  return "Prose";
}

/**
 * Citation markers, URLs, and § references in order of appearance. Comments, fenced code, and inline code spans
 * are not read, so a backticked `§1` is a syntax example, not a citation.
 */
export function extractCitations(text: string): string[] {
  return [...citableText(text).matchAll(CITATION_PATTERN)].map((match) => match[0]);
}

export function countWords(text: string): number {
  return text.split(/\s+/).filter((word) => word.length > 0).length;
}

/** Text before the first sentence break is the first sentence. Lists are split too, one item per sentence. */
const SENTENCE_BREAK = /(?<=[.!?])\s+(?=[A-Z0-9§[(`*_"<-])/g;
/** A newline before a list item (`- `, `* `, `+ `, `1. `, `1) `) starts a new sentence. */
const LIST_BREAK = /\n[ \t]*(?=(?:[-*+]|\d+[.)])[ \t]+)/g;
const LIST_MARKER = /^[ \t]*(?:[-*+]|\d+[.)])[ \t]+/;

/** Abbreviations that end with a dot but do not end a sentence. Matched with the capital letter as written. */
const ABBREVIATIONS_EXACT = new Set(["Dr", "Mr", "Mrs", "Ms", "Prof", "St", "Fig", "Sec", "U.S"]);
/** Abbreviations matched in any case. */
const ABBREVIATIONS_ANY_CASE = new Set(["approx", "vs", "e.g", "i.e"]);
/** A single capital letter, or initials such as "J.R", are name initials. */
const INITIALS = /^(?:[A-Z]\.)*[A-Z]$/;
/** A label noun before a single letter makes it a label, as in "option A." or "plan B.", not a name initial. */
const LABEL_WORD_BEFORE =
  /\b(?:option|plan|type|class|case|step|phase|stage|grade|level|tier|part|section|appendix|annex|item|variant|version|model|group|team|scenario|choice|answer|row|column|figure|table|exhibit|category|mode|route|approach|alternative|strategy|track|path)[ \t]+$/i;
/** Words that open a new sentence after a label letter. "A" and "An" are left out, so "A. A. Milne" stays whole. */
const SENTENCE_OPENER_AFTER = /^\s+(?:The|This|That|These|Those|It|We|They|There|In|If|When|Each|All)\b/;

/**
 * True when the dot at `dotIndex` belongs to an abbreviation or initial, such as "Dr.", "e.g.", "U.S.", or "J.".
 * A dot after an abbreviation does not end a sentence, so the text after it stays in the same sentence.
 */
export function isAbbreviationBefore(text: string, dotIndex: number): boolean {
  if (text[dotIndex] !== ".") return false;
  let start = dotIndex;
  while (start > 0 && /[A-Za-z.]/.test(text.charAt(start - 1))) start -= 1;
  const token = text.slice(start, dotIndex);
  if (token === "") return false;
  // "No. 5" is a number sign. "The fallback is No. The cache" ends a sentence.
  if (token === "No") return /^\s*\d/.test(text.slice(dotIndex + 1));
  if (INITIALS.test(token)) {
    if (token.length > 1) return true;
    const before = text.slice(Math.max(0, start - 40), start);
    const after = text.slice(dotIndex + 1, dotIndex + 16);
    return !LABEL_WORD_BEFORE.test(before) && !SENTENCE_OPENER_AFTER.test(after);
  }
  return ABBREVIATIONS_EXACT.has(token) || ABBREVIATIONS_ANY_CASE.has(token.toLowerCase());
}

/**
 * Raw spans of `text`, split at sentence and list-item breaks. The break whitespace is not part of any span,
 * so `text.slice(start, end)` gives each sentence exactly as written.
 */
export function sentenceSpans(text: string): { start: number; end: number }[] {
  const cuts: { start: number; end: number }[] = [];
  for (const match of text.matchAll(LIST_BREAK)) {
    const start = match.index ?? 0;
    cuts.push({ start, end: start + match[0].length });
  }
  for (const match of text.matchAll(SENTENCE_BREAK)) {
    const start = match.index ?? 0;
    // "1. Alpha" at the start of a line is a list marker, not the end of a sentence.
    // The marker is short, so only the last few characters are read. Scanning back to the line start would make
    // a long single-line paragraph quadratic.
    let lineStart = start;
    while (lineStart > 0 && start - lineStart < 16 && text.charAt(lineStart - 1) !== "\n") lineStart -= 1;
    if ((lineStart === 0 || text.charAt(lineStart - 1) === "\n") && /^[ \t]*\d+\.$/.test(text.slice(lineStart, start))) {
      continue;
    }
    // "Dr. Patel" is one sentence.
    if (isAbbreviationBefore(text, start - 1)) continue;
    cuts.push({ start, end: start + match[0].length });
  }
  // Earlier cuts first. A cut that starts inside the previous cut is the same break, so it is skipped.
  cuts.sort((a, b) => a.start - b.start || b.end - a.end);
  const spans: { start: number; end: number }[] = [];
  let position = 0;
  for (const cut of cuts) {
    if (cut.start < position) continue;
    spans.push({ start: position, end: cut.start });
    position = cut.end;
  }
  spans.push({ start: position, end: text.length });
  return spans;
}

/** Splits off the opening sentence. The rest is counted as hidden words for the 'f' View-Spec. */
export function splitFirstSentence(text: string): {
  firstSentence: string;
  hiddenWordCount: number;
} {
  const parts = sentenceSpans(text).map((span) => text.slice(span.start, span.end));
  const firstSentence = parts[0] ?? "";
  const rest = parts.slice(1).join(" ");
  return { firstSentence, hiddenWordCount: countWords(rest) };
}

/**
 * Splits text into sentences for display and per-sentence checks. List markers are removed and
 * whitespace is collapsed. Each list item is its own sentence.
 */
export function splitSentences(text: string): string[] {
  return sentenceSpans(text)
    .map((span) => text.slice(span.start, span.end))
    .map((sentence) => sentence.replace(LIST_MARKER, "").replace(/\s+/g, " ").trim())
    .filter((sentence) => sentence.length > 0);
}

/**
 * A requirement sentence has one of these modal keywords. SHALL, SHOULD, MAY, WILL, REQUIRED, and MUST count in
 * uppercase only, so "may" and "will" in ordinary prose are not requirements. "shall" and "must" count in lowercase too.
 */
export const MODAL_KEYWORD = /\b(?:SHALL|SHOULD|MAY|WILL|REQUIRED|MUST)\b|\b(?:shall|must)\b/;

/** True when a sentence is a requirement sentence: it has a modal keyword. The gate for the modal-only checks. */
export function isRequirementSentence(sentence: string): boolean {
  return MODAL_KEYWORD.test(sentence);
}

/** True when the sentence has a modal keyword from the requirement list (SHALL, MUST, REQUIRED, SHOULD, NEVER, PROHIBITED). */
export function hasModalKeyword(sentence: string): boolean {
  return DEONTIC_PATTERN.test(sentence);
}

/**
 * Unverified-claim flags for a node with no citation. Numeric claims are checked sentence by sentence in
 * every body node, except in requirement sentences, where a number is a target. Comparative claims are only
 * checked on Claim nodes, as before. Headings and code fences are never checked.
 */
export function classificationFlags(
  role: SemanticRole,
  citations: readonly string[],
  text: string,
): NodeFlag[] {
  if (role === "Heading" || citations.length > 0) return [];
  // Comments, code, headings, and URLs are not prose, so their numbers and comparatives are not claims.
  // Table rows are cells, not sentences, so their numbers and comparatives are not claims either.
  const prose = withoutTableRows(proseForAudit(text));
  const flags: NodeFlag[] = [];
  if (!isCodeFence(text)) {
    const seen = new Set<string>();
    for (const sentence of splitSentences(prose)) {
      // A number in a requirement sentence is a target, such as "SHALL answer within 100 ms", not a claim.
      if (isRequirementSentence(sentence)) continue;
      const claim = claimOf(sentence.replace(CITATION_PATTERN, " "));
      if (claim?.kind !== "numeric") continue;
      const message = `Numeric claim "${claim.trigger}" has no citation, evidence link, or § reference.`;
      // The same number in two sentences of one node is one claim.
      if (seen.has(message)) continue;
      seen.add(message);
      flags.push({ type: "UNVERIFIED_CLAIM", message });
    }
  }
  if (flags.length > 0 || role !== "Claim") return flags;
  const claim = claimOf(prose.replace(CITATION_PATTERN, " "));
  if (claim === null || claim.kind !== "comparative") return [];
  return [
    {
      type: "UNVERIFIED_CLAIM",
      message: `Comparative claim ("${claim.trigger}") has no citation, evidence link, or § reference.`,
    },
  ];
}

/**
 * The one UNVERIFIED_CLAIM check. Parsing, Spec.Audit, and Cite.Verify all call this function with the same input,
 * so their counts cannot disagree.
 */
export function unverifiedClaimFlags(
  node: Pick<DocNode, "role" | "rawText" | "citations">,
  referenceKeys: ReadonlySet<string>,
): NodeFlag[] {
  return classificationFlags(node.role, claimCitations(node, referenceKeys), node.rawText);
}

/** One BROKEN_REF flag per distinct § reference that is missing from the index. */
export function brokenRefFlags(
  text: string,
  index: Readonly<Record<string, string>>,
): NodeFlag[] {
  const seen = new Set<string>();
  const flags: NodeFlag[] = [];
  for (const match of withoutCodeAndLinkText(text).matchAll(REF_PATTERN)) {
    const ref = match[0];
    if (seen.has(ref)) continue;
    seen.add(ref);
    if (!Object.hasOwn(index, ref)) {
      flags.push({
        type: "BROKEN_REF",
        message: `References ${ref}, which does not exist in this document.`,
        relatedCoordinate: ref,
      });
    }
  }
  return flags;
}
