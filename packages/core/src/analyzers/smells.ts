// Requirement smells from INCOSE GtWR v4, RFC 8174, and the NASA Automated Requirements Measurement (ARM) placeholders.
// Each check reads only sentences with a modal keyword, and only the visible prose of the node. A smell in a
// comment, code span, fence, heading, or URL is not flagged, because proseForAudit removes those first.
// Three checks look across the whole document: duplicate requirements (R30), the BCP 14 keyword case, and undefined
// acronyms (R37). The acronym check reads every definition in the document before it flags a usage.
import type { DocNode, NodeFlag } from "../types.js";
import { MODAL_KEYWORD, isRequirementSentence, splitSentences } from "../ast/classifier.js";
import { proseForAudit, visibleText, withoutTableRows } from "../ast/markdown.js";
import { normalizeTerm } from "./auditConfig.js";

// Rule prefixes for `disableRules` in .augeron.json. Every REQUIREMENT_SMELL message starts with one of these, and a
// prefix matches only when the next character is not a letter or digit (see messageHasRule in auditConfig.ts).
//   "Placeholder"        NASA ARM placeholders: TBD, TBC, TBR, TBS
//   "INCOSE R8"          escape clauses: where applicable, as necessary, if practicable
//   "INCOSE R9"          open-ended clauses: etc., and so on, including but not limited to, and the like
//   "INCOSE R17/R19"     and/or combinator
//   "INCOSE R18"         compound requirement: two SHALL or MUST in one sentence
//   "INCOSE R24"         pronoun subject: It, They, This, That, These, Those
//   "INCOSE R26"         absolutes: always, never, every time, at all times, 100%
//   "INCOSE R30"         duplicate requirement, and the notice when the list is capped
//   "INCOSE R37"         undefined acronym, and the notice when the list is capped
//   "INCOSE R40"         bound number with no unit
//   "RFC 8174"           keyword case, when the document quotes BCP 14, RFC 2119, or RFC 8174

// isRequirementSentence lives in ast/classifier.ts so the classifier can use it. It stays exported from this module.
export { isRequirementSentence };

/**
 * The prose that the per-sentence checks read: proseForAudit, then table rows removed. A table is one node, and its
 * rows would otherwise read as one long sentence that collects every rule the table describes.
 */
function auditProse(text: string): string {
  return withoutTableRows(proseForAudit(text));
}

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
const ESCAPE_CLAUSE = /\b(where\s+applicable|as\s+necessary|if\s+practicable|except\s+where)\b/gi;

/**
 * INCOSE R18 compound action list: one SHALL or MUST that governs three or more comma-separated actions, as in
 * "SHALL validate, persist, and emit" or "SHALL validate the object, persist it to etcd, and emit a metric".
 * Group 1 is the first item, groups 2 and 3 are the words after the commas. A noun list such as "SHALL log errors,
 * warnings, and notices" is not matched, because its later items are not followed by an object (see compoundList).
 */
const COMPOUND_LIST =
  /\b(?:SHALL|MUST)(?:\s+NOT)?\s+([a-z]+(?:\s+[^,;:.!?]*?)?),\s+([a-z]+)\b([^,;:.!?]*),\s+(?:and|or)\s+([a-z]+)\b([^,;:.!?]*)/;
/** A determiner, pronoun, or "to" right after a list item's first word marks that word as a verb with an object. */
const OBJECT_START = /^\s+(?:the|a|an|it|them|its|their|this|that|these|those|each|every|all|any|one|to)\b/;

/** True when a modal sentence lists three or more actions under one SHALL or MUST. */
function compoundList(sentence: string): boolean {
  const match = COMPOUND_LIST.exec(sentence);
  if (!match) return false;
  const first = match[1] ?? "";
  if (/^be\b/.test(first)) return false;
  // "SHALL validate, persist, and emit": the first two items are one bare word each.
  if (!/\s/.test(first) && (match[3] ?? "").trim() === "") return true;
  // "SHALL validate the object, persist it to etcd, and emit a metric": the later items start with a verb and an object.
  return OBJECT_START.test(match[3] ?? "") && OBJECT_START.test(match[5] ?? "");
}

/**
 * INCOSE R24 pronoun subjects. A modal sentence that opens with one of these pronouns and then a modal names no
 * subject: "It SHALL log the result." "This section SHALL" is fine, because a noun follows the pronoun.
 */
const PRONOUN_SUBJECT = /^(It|They|This|That|These|Those)\s+(?:SHALL|SHOULD|MAY|WILL|REQUIRED|MUST|shall|must)\b/;

/**
 * INCOSE R2 passive voice. A modal, then "be", then one word. The modal forms are the ones MODAL_KEYWORD counts:
 * SHALL and MUST in uppercase, and shall and must in lowercase. An optional NOT sits between the modal and "be".
 */
const PASSIVE_PHRASE = /\b(?:SHALL|MUST|shall|must)(?:\s+(?:NOT|not))?\s+(?:be|BE)\s+([A-Za-z]+)\b/g;

/** Irregular past participles that the -ed and -en endings do not catch. */
const IRREGULAR_PARTICIPLES: ReadonlySet<string> = new Set([
  "built", "done", "kept", "made", "sent", "set", "shown", "sold", "told", "written", "run", "put", "read", "held",
  "paid", "found", "given", "known", "taken", "seen", "chosen", "drawn", "thrown", "broken", "frozen", "hidden",
  "stolen", "worn", "sworn", "torn", "bound", "ground", "wound", "spent", "lent", "bent", "lost", "left", "met",
  "led", "fed", "felt", "dealt", "meant", "cut", "hit", "hurt", "let", "shut", "split", "spread",
]);

/** Words that end in -ed or -en but are not participles, so "be between" and "be hundred" are not passive. */
const NOT_PARTICIPLES: ReadonlySet<string> = new Set([
  "hundred", "red", "bed", "need", "speed", "seed", "shed", "indeed", "open", "between", "often", "even", "ten",
  "seven", "eleven", "then", "green", "sudden",
]);

/** Participles that are adjectives in these fixed phrases, so "be able" and "be interested" are not passive. */
const FIXED_ADJECTIVE_WORDS: ReadonlySet<string> = new Set(["able", "aware", "compliant", "interested"]);

/** Two-word fixed phrases: the participle, then the word that follows it. */
const FIXED_ADJECTIVE_PAIRS: ReadonlySet<string> = new Set([
  "based on", "used to", "required to", "allowed to", "expected to", "supposed to",
]);

/** True when the word after "be" is a past participle: an -ed or -en word, or an irregular one, not on NOT_PARTICIPLES. */
function isParticiple(word: string): boolean {
  const lower = word.toLowerCase();
  if (NOT_PARTICIPLES.has(lower)) return false;
  return IRREGULAR_PARTICIPLES.has(lower) || /(?:ed|en)$/.test(lower);
}

/** True when the participle opens one of the fixed adjective phrases, given the text after it. */
function isFixedAdjectivePhrase(word: string, after: string): boolean {
  const lower = word.toLowerCase();
  const next = /^\s+([A-Za-z]+)/.exec(after)?.[1]?.toLowerCase() ?? "";
  return FIXED_ADJECTIVE_WORDS.has(lower) || FIXED_ADJECTIVE_PAIRS.has(`${lower} ${next}`);
}

/**
 * "by" phrases that name a means or a rule, not an actor: "by default", "by design", and so on. A sentence that only
 * has one of these after the participle is still passive.
 */
const NON_ACTOR_BY = /\bby\s+(?:default|design|convention|contract|policy|hand)\b/g;

/**
 * INCOSE R2 messages for one sentence. A modal, "be", and a past participle name no actor, so the sentence is flagged.
 * It is not flagged when a "by" phrase follows the participle anywhere later in the sentence and names an actor, such
 * as "by the gateway" or "by [the vault](docs/vault.md)". This is a heuristic with lower precision (Femmer et al.
 * 2017), so the README says how to suppress it.
 */
function passiveMessages(sentence: string): string[] {
  const messages: string[] = [];
  for (const match of sentence.matchAll(PASSIVE_PHRASE)) {
    const word = match[1] ?? "";
    const after = sentence.slice((match.index ?? 0) + match[0].length);
    if (!isParticiple(word) || isFixedAdjectivePhrase(word, after)) continue;
    if (/\bby\s+[^\s.,;:!?]/.test(after.replace(NON_ACTOR_BY, " "))) continue;
    messages.push(`INCOSE R2 passive "be ${word.toLowerCase()}": name who acts.`);
  }
  return messages;
}

/**
 * INCOSE R40 bound phrases. The number has to follow the phrase directly, so "within 5" matches and "within a
 * window of 5" does not. A currency sign before the number ("at most $5") is not matched, so it is a unit.
 */
const BOUND_NUMBER = /\b(?:at most|at least|up to|no more than|no less than|within|under|over|exceeds?)\s+(\d+(?:,\d+)*(?:\.\d+)?)/gi;

/**
 * Words that give a number no unit when they follow it. Any other word after a number is its unit, so "5000
 * requests", "5000 entries", and "200 ms" are measured. A number followed by "%" or a hyphen is measured too.
 */
const NUMBER_WITHOUT_UNIT_WORDS: ReadonlySet<string> = new Set([
  "and", "or", "but", "nor", "yet", "so", "if", "when", "unless", "while", "whereas", "because", "as",
  "of", "for", "to", "in", "on", "at", "by", "with", "from", "per", "into", "after", "before", "until",
  "via", "among", "between", "during",
]);

/** True when the text after a number has no unit: the end, a comma, a period, or a conjunction or preposition. */
function unitMissingAfter(after: string): boolean {
  const rest = after.replace(/^[ \t]+/, "");
  if (rest.startsWith("%") || rest.startsWith("-")) return false;
  const word = /^[A-Za-z]+/.exec(rest)?.[0];
  if (word !== undefined) return NUMBER_WITHOUT_UNIT_WORDS.has(word.toLowerCase());
  return /^(?:[,.;:!?)]|$)/.test(rest);
}

/** The numbers in a sentence that follow a bound phrase and have no unit, in order. */
function unitlessBoundNumbers(sentence: string): string[] {
  const numbers: string[] = [];
  for (const match of sentence.matchAll(BOUND_NUMBER)) {
    const end = (match.index ?? 0) + match[0].length;
    if (unitMissingAfter(sentence.slice(end))) numbers.push(match[1] ?? "");
  }
  return numbers;
}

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
 * clauses, then the pronoun subject, passive voice, and missing units. Placeholders are flagged in any sentence,
 * because an uppercase TBD is never intended prose. The other checks need a modal keyword.
 */
export function smellMessagesIn(sentence: string): string[] {
  const messages = new Set<string>();
  for (const match of sentence.matchAll(PLACEHOLDER)) {
    // A quoted "TBD" names the placeholder, as a rule that describes it does. It is not a placeholder itself.
    if (isQuoted(sentence, match.index ?? 0, match[0].length)) continue;
    messages.add(`Placeholder "${match[1] ?? ""}" leaves the requirement incomplete.`);
  }
  if (!MODAL_KEYWORD.test(sentence)) return [...messages];
  for (const { pattern, phrase } of OPEN_ENDED) {
    if (pattern.test(sentence)) messages.add(`INCOSE R9 open-ended clause "${phrase}": list every item.`);
  }
  if (AND_OR.test(sentence)) {
    messages.add('INCOSE R17/R19 combinator "and/or": say "and" or "or".');
  }
  if ([...sentence.matchAll(COMPOUND_KEYWORD)].length >= 2 || compoundList(sentence)) {
    messages.add("INCOSE R18 compound: one SHALL or MUST per requirement.");
  }
  for (const message of absoluteMessages(sentence)) messages.add(message);
  for (const match of sentence.matchAll(ESCAPE_CLAUSE)) {
    const phrase = (match[1] ?? "").toLowerCase().replace(/\s+/g, " ");
    messages.add(`INCOSE R8 escape clause "${phrase}": state the condition.`);
  }
  const pronoun = PRONOUN_SUBJECT.exec(sentence);
  if (pronoun) messages.add(`INCOSE R24 pronoun "${pronoun[1] ?? ""}": name the subject.`);
  for (const message of passiveMessages(sentence)) messages.add(message);
  for (const number of unitlessBoundNumbers(sentence)) {
    messages.add(`INCOSE R40 number ${number} has no unit.`);
  }
  return [...messages];
}

/** Opening quote marks and the closing mark that pairs with each. */
const QUOTE_PAIRS: Readonly<Record<string, string>> = { '"': '"', "'": "'", "\u201c": "\u201d", "\u2018": "\u2019" };

/** True when the text at [index, index + length) sits between a matching pair of quote marks. */
function isQuoted(text: string, index: number, length: number): boolean {
  const close = QUOTE_PAIRS[text.charAt(index - 1)];
  return close !== undefined && text.charAt(index + length) === close;
}

/** REQUIREMENT_SMELL flags for one node's text, one per distinct message, in document order. */
export function smellFlags(text: string): NodeFlag[] {
  const messages = new Set<string>();
  for (const sentence of splitSentences(auditProse(text))) {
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

/** Words a requirement key needs before a cut-off copy of it counts as a duplicate. */
const TRUNCATED_COPY_MIN_WORDS = 12;
/** A cut-off copy keeps at least this share of the longer key's characters. */
const TRUNCATED_COPY_MIN_SHARE = 0.8;

/** The first TRUNCATED_COPY_MIN_WORDS words of a key, or null when the key is shorter. */
function leadOf(key: string): string | null {
  const parts = key.split(" ");
  return parts.length < TRUNCATED_COPY_MIN_WORDS ? null : parts.slice(0, TRUNCATED_COPY_MIN_WORDS).join(" ");
}

/**
 * The coordinate of an earlier long requirement that this key copies with its end cut off, or that this key copies
 * with more text added at the end. One key must start with the other and keep at least TRUNCATED_COPY_MIN_SHARE of
 * its length, so two requirements that only share an opening stay separate. Earlier keys are tried in order.
 */
function truncatedCopyOf(
  key: string,
  keysByLead: ReadonlyMap<string, readonly string[]>,
  firstCoordinateByKey: ReadonlyMap<string, string>,
): string | undefined {
  const lead = leadOf(key);
  if (lead === null) return undefined;
  for (const earlier of keysByLead.get(lead) ?? []) {
    const [shorter, longer] = earlier.length <= key.length ? [earlier, key] : [key, earlier];
    if (longer.startsWith(shorter) && shorter.length >= longer.length * TRUNCATED_COPY_MIN_SHARE) {
      return firstCoordinateByKey.get(earlier);
    }
  }
  return undefined;
}

/**
 * INCOSE R30 duplicates. `nodes` is the flattened tree in document order. The first requirement sentence with a
 * given key is the original. Each later sentence with the same key is flagged on its own node, and the message names
 * the original's coordinate. After MAX_DUPLICATE_FLAGS flags, the first node that would have gained another gets one
 * notice instead. Returns one entry per node, with an empty array for nodes without a duplicate.
 */
export function duplicateRequirementFlags(nodes: readonly DocNode[]): Map<string, NodeFlag[]> {
  const firstCoordinateByKey = new Map<string, string>();
  const keysByLead = new Map<string, string[]>();
  const out = new Map<string, NodeFlag[]>();
  let listed = 0;
  let noticeShown = false;
  for (const node of nodes) {
    const messages = new Set<string>();
    for (const sentence of splitSentences(auditProse(node.rawText))) {
      if (!MODAL_KEYWORD.test(sentence)) continue;
      const key = requirementKey(sentence);
      const first = firstCoordinateByKey.get(key) ?? truncatedCopyOf(key, keysByLead, firstCoordinateByKey);
      if (first === undefined) {
        firstCoordinateByKey.set(key, node.coordinate);
        const lead = leadOf(key);
        const sameLead = lead === null ? undefined : (keysByLead.get(lead) ?? []);
        // At most 50 keys per opening, so a templated document stays linear.
        if (lead !== null && sameLead !== undefined && sameLead.length < 50) keysByLead.set(lead, [...sameLead, key]);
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

/** A candidate acronym: two to six capitals, then optional digits ("PSIRT", "MP3"). A lowercase letter ends the match. */
const ACRONYM_TOKEN = /\b[A-Z]{2,6}\d*\b/g;

/**
 * Capitals that are not acronyms: BCP 14 and modal keywords, EARS keywords, NASA placeholders, and all-caps English
 * words that show up in emphatic requirement text ("ALL", "NO").
 */
const NOT_ACRONYMS: ReadonlySet<string> = new Set([
  "MUST", "SHALL", "SHOULD", "MAY", "REQUIRED", "RECOMMENDED", "OPTIONAL", "NOT", "WILL", "NEVER", "PROHIBITED",
  "WHEN", "WHILE", "WHERE", "IF", "THEN", "THE",
  "TBD", "TBC", "TBR", "TBS", "TBA",
  "AND", "OR", "ALL", "ANY", "EACH", "NO", "NONE", "ONLY",
  "SYSTEM", "ACTION", "NOTE", "INFO", "WARN", "TODO", "FIXME",
]);

/**
 * Very common technical acronyms that a reader does not need defined. BCP names the RFC 2119 and RFC 8174 keyword
 * series, so it appears in the standard boilerplate.
 */
const COMMON_ACRONYMS: ReadonlySet<string> = new Set([
  "API", "URL", "URI", "HTTP", "HTTPS", "JSON", "XML", "HTML", "CSS", "SQL", "UI", "UX", "ID", "IDs", "CPU", "GPU",
  "RAM", "TLS", "SSL", "DNS", "IP", "TCP", "UDP", "UTC", "UTF", "CLI", "SDK", "OS", "PDF", "CSV", "AWS", "GCP",
  "AI", "LLM", "MCP", "RFC", "ISO", "IEEE", "EARS", "INCOSE", "PII", "GDPR", "SLA", "SLO", "MFA", "SSO", "JWT",
  "CDN", "TTL", "OK", "BCP",
]);

/** Words that a definition's initials skip, so "Institute of Electrical and Electronics Engineers" spells IEEE. */
const DEFINITION_CONNECTORS: ReadonlySet<string> = new Set([
  "a", "an", "and", "at", "by", "for", "from", "in", "of", "on", "or", "the", "to", "with",
]);

/** How far back a parenthetical definition looks for its full name. Longer phrases are not read. */
const DEFINITION_WINDOW = 200;

/** An acronym in parentheses, such as "(PSIRT)". Its full name is read from the text before it. */
const PARENTHESIZED_ACRONYM = /\(([A-Z]{2,6}\d*)\)/g;

/** Words joined by spaces or hyphens, ending the text (after optional spaces): the full name before "(". */
const PHRASE_BEFORE = /([A-Za-z0-9]+(?:[ \t-]+[A-Za-z0-9]+){0,9})[ \t]*$/;

/** An acronym followed by a parenthesized full name: "PSIRT (Product Security Incident Response Team)". */
const ACRONYM_BEFORE_NAME = /\b([A-Z]{2,6}\d*)[ \t]*\(([^()\n]{1,200})\)/g;

/** An acronym followed by a colon or dash. Counts as a definition in a heading or a table row. */
const ACRONYM_LABEL = /\b([A-Z]{2,6}\d*)[ \t]*(?::|[\u2013\u2014-])/g;

/**
 * True when a token is not a term to define: a keyword, a placeholder, or a common acronym. Trailing digits are
 * ignored for the acronym list, so "HTTP2" and "RFC2818" count as "HTTP" and "RFC".
 */
function isExemptAcronym(token: string): boolean {
  return NOT_ACRONYMS.has(token) || COMMON_ACRONYMS.has(token.replace(/\d+$/, ""));
}

/** The acronym tokens of one sentence, in order. Bracketed citation keys such as [RFC2616] are references, not usages. */
function acronymTokensIn(sentence: string): string[] {
  return [...sentence.replace(/\[[^\]\n]*\]/g, " ").matchAll(ACRONYM_TOKEN)].map((match) => match[0]);
}

/** Most R37 flags one document gets. Distinct acronyms are the unbounded part, so this keeps the response small. */
export const MAX_ACRONYM_FLAGS = 500;

/** The R37 message for one acronym. The attribution in sentenceMatch.ts reads the same string. */
export function undefinedAcronymMessage(acronym: string): string {
  return `INCOSE R37 acronym "${acronym}" is never defined.`;
}

/** True when the words that come just before "(" spell the acronym's letters, one word per letter. */
function spelledBefore(acronym: string, text: string, index: number): boolean {
  const letters = acronym.replace(/[^A-Z]/g, "");
  const window = text.slice(Math.max(0, index - DEFINITION_WINDOW), index);
  const phrase = PHRASE_BEFORE.exec(window)?.[1] ?? "";
  const words = phrase.split(/[ \t-]+/).filter((word) => word !== "" && !DEFINITION_CONNECTORS.has(word.toLowerCase()));
  const tail = words.slice(-letters.length);
  return tail.length === letters.length && tail.every((word, i) => word.charAt(0).toUpperCase() === letters.charAt(i));
}

/** True when the words inside the parentheses spell the acronym's letters, one word per letter. */
function spellsAcronym(acronym: string, name: string): boolean {
  const letters = acronym.replace(/[^A-Z]/g, "");
  const words = (name.match(/[A-Za-z0-9]+/g) ?? []).filter((word) => !DEFINITION_CONNECTORS.has(word.toLowerCase()));
  return words.length === letters.length && words.every((word, i) => word.charAt(0).toUpperCase() === letters.charAt(i));
}

/** Acronyms that some visible text defines: "Full Name (ACR)", "ACR (Full Name)", or "ACR:" or "ACR -" in a heading or table row. */
function definedAcronyms(nodes: readonly DocNode[]): Set<string> {
  const defined = new Set<string>();
  for (const node of nodes) {
    const visible = visibleText(node.rawText);
    for (const match of visible.matchAll(PARENTHESIZED_ACRONYM)) {
      const acronym = match[1] ?? "";
      if (spelledBefore(acronym, visible, match.index ?? 0)) defined.add(acronym);
    }
    for (const match of visible.matchAll(ACRONYM_BEFORE_NAME)) {
      const acronym = match[1] ?? "";
      if (spellsAcronym(acronym, match[2] ?? "")) defined.add(acronym);
    }
    for (const line of visible.split("\n")) {
      if (!/^\s*(?:#|\|)/.test(line)) continue;
      for (const match of line.matchAll(ACRONYM_LABEL)) defined.add(match[1] ?? "");
    }
  }
  return defined;
}

/**
 * INCOSE R37 undefined acronyms. An all-caps token in a modal sentence that no visible text defines gets one flag,
 * on the first sentence that uses it. Definitions are read from the whole document, so a term defined after its
 * first use still counts. Code, comments, URLs, and headings are not used as usages, as proseForAudit removes them.
 * After MAX_ACRONYM_FLAGS flags, one notice flag replaces the rest. A term in `glossary` (normalized with normalizeTerm)
 * counts as defined. Returns one entry per node.
 */
export function undefinedAcronymFlags(
  nodes: readonly DocNode[],
  glossary: ReadonlySet<string> = new Set<string>(),
): Map<string, NodeFlag[]> {
  const defined = definedAcronyms(nodes);
  const seen = new Set<string>();
  const out = new Map<string, NodeFlag[]>();
  let listed = 0;
  let noticeShown = false;
  for (const node of nodes) {
    const messages = new Set<string>();
    for (const sentence of splitSentences(auditProse(node.rawText))) {
      if (!MODAL_KEYWORD.test(sentence)) continue;
      for (const acronym of acronymTokensIn(sentence)) {
        if (seen.has(acronym) || defined.has(acronym) || glossary.has(normalizeTerm(acronym)) || isExemptAcronym(acronym)) {
          continue;
        }
        seen.add(acronym);
        if (listed < MAX_ACRONYM_FLAGS) {
          listed += 1;
          messages.add(undefinedAcronymMessage(acronym));
        } else if (!noticeShown) {
          noticeShown = true;
          messages.add(`INCOSE R37 more undefined acronyms not listed (limit ${MAX_ACRONYM_FLAGS}).`);
        }
      }
    }
    out.set(node.id, toFlags(messages));
  }
  return out;
}

/**
 * True when a modal sentence uses an acronym that one of the node's R37 flags names. The f view and the checklist use
 * this to show the sentence behind the flag. The R37 check itself runs on the whole document, so a sentence alone
 * cannot say whether its acronym is undefined.
 */
export function undefinedAcronymIn(sentence: string, flags: readonly NodeFlag[]): boolean {
  if (!MODAL_KEYWORD.test(sentence)) return false;
  const messages = new Set(flags.map((flag) => flag.message));
  return acronymTokensIn(sentence).some((acronym) => messages.has(undefinedAcronymMessage(acronym)));
}
