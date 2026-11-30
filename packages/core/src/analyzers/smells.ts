// Requirement smells from INCOSE GtWR v4, RFC 8174, and the NASA Automated Requirements Measurement (ARM) placeholders.
// Each check reads only sentences with a modal keyword, and only the visible prose of the node. A smell in a
// comment, code span, fence, heading, or URL is not flagged, because proseForAudit removes those first.
// Two checks look across the whole document: duplicate requirements (R30) and the BCP 14 keyword case.
import type { DocNode, NodeFlag } from "../types.js";
import { splitSentences } from "../ast/classifier.js";
import { proseForAudit } from "../ast/markdown.js";

/**
 * A requirement sentence has one of these modal keywords. SHALL, SHOULD, MAY, WILL, REQUIRED, and MUST count in
 * uppercase only, so "may" and "will" in ordinary prose are not requirements. "shall" and "must" count in lowercase too.
 */
const MODAL_KEYWORD = /\b(?:SHALL|SHOULD|MAY|WILL|REQUIRED|MUST)\b|\b(?:shall|must)\b/;

/** NASA ARM placeholders. Whole words, uppercase only. */
const PLACEHOLDER = /\b(TBD|TBC|TBR|TBS)\b/g;

/** INCOSE R9 open-ended clauses. Each entry names the phrase that its message quotes. */
const OPEN_ENDED: readonly { pattern: RegExp; phrase: string }[] = [
  { pattern: /\betc\./i, phrase: "etc." },
  { pattern: /\band\s+so\s+on\b/i, phrase: "and so on" },
  { pattern: /\bincluding\s+but\s+not\s+limited\s+to\b/i, phrase: "including but not limited to" },
  { pattern: /\band\s+the\s+like\b/i, phrase: "and the like" },
];

/** INCOSE R17 and R19 combinator: "and/or" leaves the reader to guess which one is meant. */
const AND_OR = /\band\s*\/\s*or\b/i;

/** INCOSE R18 compound requirement: a second SHALL or MUST in one sentence. "MUST NOT" counts as one MUST. */
const COMPOUND_KEYWORD = /\b(?:SHALL|MUST)\b/g;

/**
 * INCOSE R26 absolutes. Matched case-insensitively. "100%" also matches with a space before the percent sign.
 * "never" is exempt after MUST or SHALL, and "100%" is exempt before a unit word. See absoluteMessages.
 */
// A trailing hyphen is excluded, so compounds such as "always-on" are not read as absolutes.
const ABSOLUTE = /\b(?:always|never|every\s+time|at\s+all\s+times)\b(?!-)|\b100\s?%/gi;

/**
 * Units that make "100%" a measurement and not a share. "percent" is deliberately not here, so "100% percent"
 * is still flagged. Only unit words on this list exempt the match.
 */
const UNIT_WORDS: ReadonlySet<string> = new Set([
  "ms", "s", "sec", "secs", "second", "seconds", "min", "mins", "minute", "minutes", "h", "hr", "hrs", "hour",
  "hours", "day", "days", "byte", "bytes", "kb", "mb", "gb", "tb", "px", "pt", "kg", "km", "cm", "mm", "hz", "khz",
  "mhz", "ghz", "rpm", "qps", "rps",
]);

/**
 * INCOSE R8 escape clauses that the vague list does not catch. "if possible", "as appropriate", and "where
 * possible" are already AMBIGUOUS_TERM in vague.ts, so they are not repeated here.
 */
const ESCAPE_CLAUSE = /\b(where\s+applicable|as\s+necessary|if\s+practicable)\b/gi;

/** RFC 8174 boilerplate. A document that quotes it has to use the keywords in capitals. */
const BCP14_BOILERPLATE = /\b(?:BCP 14|RFC 2119|RFC 8174)\b/;

/**
 * Keyword forms that are not all capitals: "Must", "MUST not", "Shall", "SHOULD not". The optional "not" takes any
 * case, so the form is compared with its uppercase version as a whole.
 */
// MoSCoW labels ("Must have", "Should have") are priorities, not BCP 14 keywords, so they are skipped.
const MIXED_KEYWORD = /\b(?:Must|Shall|Should|MUST|SHALL|SHOULD)(?:\s+(?:not|Not|NOT))?\b(?!\s+[Hh]ave\b)/g;

/** R26 messages for one sentence. Each distinct phrase is reported once. */
function absoluteMessages(sentence: string): string[] {
  const messages: string[] = [];
  for (const match of sentence.matchAll(ABSOLUTE)) {
    const text = match[0];
    const index = match.index ?? 0;
    const phrase = text.toLowerCase().replace(/\s+/g, " ");
    if (phrase === "never" && /\b(?:must|shall)\s+$/i.test(sentence.slice(0, index))) continue;
    if (phrase.startsWith("100") && unitFollows(sentence.slice(index + text.length))) continue;
    messages.push(`INCOSE R26 absolute "${phrase}": give a measurable bound.`);
  }
  return messages;
}

/** True when the text starts with a word from UNIT_WORDS, after optional spaces. */
function unitFollows(after: string): boolean {
  const word = /^\s*([a-z]+)/i.exec(after)?.[1] ?? "";
  return UNIT_WORDS.has(word.toLowerCase());
}

/**
 * The smell messages of one visible sentence, without repeats. The order is placeholders in order of appearance,
 * then open-ended clauses in list order, then the combinator, then the compound check, then absolutes and escape
 * clauses. Placeholders are flagged in any sentence, because an uppercase TBD is never intended prose. The other
 * checks need a modal keyword.
 */
export function smellMessagesIn(sentence: string): string[] {
  const messages = new Set<string>();
  for (const match of sentence.matchAll(PLACEHOLDER)) {
    messages.add(`Placeholder "${match[1] ?? ""}" leaves the requirement incomplete.`);
  }
  if (!MODAL_KEYWORD.test(sentence)) return [...messages];
  for (const { pattern, phrase } of OPEN_ENDED) {
    if (pattern.test(sentence)) messages.add(`INCOSE R9 open-ended clause "${phrase}": list every item.`);
  }
  if (AND_OR.test(sentence)) {
    messages.add('INCOSE R17/R19 combinator "and/or": say "and" or "or".');
  }
  if ([...sentence.matchAll(COMPOUND_KEYWORD)].length >= 2) {
    messages.add("INCOSE R18 compound: one SHALL or MUST per requirement.");
  }
  for (const message of absoluteMessages(sentence)) messages.add(message);
  for (const match of sentence.matchAll(ESCAPE_CLAUSE)) {
    const phrase = (match[1] ?? "").toLowerCase().replace(/\s+/g, " ");
    messages.add(`INCOSE R8 escape clause "${phrase}": state the condition.`);
  }
  return [...messages];
}

/** REQUIREMENT_SMELL flags for one node's text, one per distinct message, in document order. */
export function smellFlags(text: string): NodeFlag[] {
  const messages = new Set<string>();
  for (const sentence of splitSentences(proseForAudit(text))) {
    for (const message of smellMessagesIn(sentence)) messages.add(message);
  }
  return [...messages].map((message) => ({ type: "REQUIREMENT_SMELL", message }));
}

function toFlags(messages: ReadonlySet<string>): NodeFlag[] {
  return [...messages].map((message) => ({ type: "REQUIREMENT_SMELL", message }));
}

/**
 * The comparison key for a requirement sentence. Case, whitespace, trailing punctuation, and § coordinates do not
 * count, so the same requirement under two headings with different coordinates still matches.
 */
function requirementKey(sentence: string): string {
  return sentence
    .replace(/§\d+(?:\.\d+)*[a-z]*/g, " ")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/[\s.,;:!?]+$/, "")
    .trim();
}

/**
 * Most R30 duplicate flags one document gets. A flag is a log line and a flags-list entry, so a document with
 * thousands of copies would overrun the MCP response cap (1 MiB). Past this count, one notice flag replaces the rest.
 */
export const MAX_DUPLICATE_FLAGS = 500;

/**
 * INCOSE R30 duplicates. `nodes` is the flattened tree in document order. The first requirement sentence with a
 * given key is the original. Each later sentence with the same key is flagged on its own node, and the message names
 * the original's coordinate. After MAX_DUPLICATE_FLAGS flags, the first node that would have gained another gets one
 * notice instead. Returns one entry per node, with an empty array for nodes without a duplicate.
 */
export function duplicateRequirementFlags(nodes: readonly DocNode[]): Map<string, NodeFlag[]> {
  const firstCoordinateByKey = new Map<string, string>();
  const out = new Map<string, NodeFlag[]>();
  let listed = 0;
  let noticeShown = false;
  for (const node of nodes) {
    const messages = new Set<string>();
    for (const sentence of splitSentences(proseForAudit(node.rawText))) {
      if (!MODAL_KEYWORD.test(sentence)) continue;
      const key = requirementKey(sentence);
      const first = firstCoordinateByKey.get(key);
      if (first === undefined) {
        firstCoordinateByKey.set(key, node.coordinate);
        continue;
      }
      const message = `INCOSE R30 duplicate of ${first}.`;
      if (messages.has(message)) continue;
      if (listed < MAX_DUPLICATE_FLAGS) {
        listed += 1;
        messages.add(message);
      } else if (!noticeShown) {
        noticeShown = true;
        messages.add(`INCOSE R30 more duplicates not listed (limit ${MAX_DUPLICATE_FLAGS}).`);
      }
    }
    out.set(node.id, toFlags(messages));
  }
  return out;
}

/**
 * The mixed-case keyword messages of one visible sentence. Position does not matter: a capitalized keyword at the
 * start of a sentence is still a mixed-case keyword, so "Should the cache fail" is flagged too.
 */
export function mixedCaseMessagesIn(sentence: string): string[] {
  const messages: string[] = [];
  for (const match of sentence.matchAll(MIXED_KEYWORD)) {
    const form = (match[0] ?? "").replace(/\s+/g, " ");
    if (form === form.toUpperCase()) continue;
    messages.push(`RFC 8174 keyword "${form}": write "${form.toUpperCase()}".`);
  }
  return messages;
}

/**
 * RFC 8174 keyword case. The check is on only when some node's visible prose quotes BCP 14, RFC 2119, or RFC 8174.
 * Then every mixed-case keyword form is flagged: "Must", "Shall", "Should", "MUST not", "SHALL not", "SHOULD not".
 * Lowercase "must" and "should" stay unflagged, because they are ordinary English. Returns one entry per node.
 */
export function bcp14CaseFlags(nodes: readonly DocNode[]): Map<string, NodeFlag[]> {
  const proseById = new Map(nodes.map((node) => [node.id, proseForAudit(node.rawText)] as const));
  const hasBoilerplate = [...proseById.values()].some((prose) => BCP14_BOILERPLATE.test(prose));
  const out = new Map<string, NodeFlag[]>();
  for (const node of nodes) {
    const messages = new Set<string>();
    if (hasBoilerplate) {
      for (const sentence of splitSentences(proseById.get(node.id) ?? "")) {
        for (const message of mixedCaseMessagesIn(sentence)) messages.add(message);
      }
    }
    out.set(node.id, toFlags(messages));
  }
  return out;
}
