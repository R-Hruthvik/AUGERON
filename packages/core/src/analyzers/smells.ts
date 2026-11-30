// Requirement smells from INCOSE GtWR v4 and the NASA Automated Requirements Measurement (ARM) placeholders.
// Each check reads only sentences with a modal keyword, and only the visible prose of the node. A smell in a
// comment, code span, fence, heading, or URL is not flagged, because proseForAudit removes those first.
import type { NodeFlag } from "../types.js";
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
 * The smell messages of one visible sentence, without repeats. The order is placeholders in order of appearance,
 * then open-ended clauses in list order, then the combinator, then the compound check. Placeholders are flagged in
 * any sentence, because an uppercase TBD is never intended prose. The other checks need a modal keyword.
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
