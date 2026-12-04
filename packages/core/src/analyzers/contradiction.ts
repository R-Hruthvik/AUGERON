import type { DocNode, NodeFlag } from "../types.js";
import {
  CURRENCY_PATTERN,
  isAbbreviationBefore,
  quantityMatches,
  sentenceSpans,
} from "../ast/classifier.js";
import { proseForAudit, withoutTableRows } from "../ast/markdown.js";

/** Caps CONTRADICTION flags on one node. Pairs are still scanned, so output stays bounded. */
const MAX_CONTRADICTIONS_PER_NODE = 5;
/**
 * Most CONTRADICTION flags one document lists. Each flag is a flags-list entry and a log line, so a document of
 * repeated numeric conflicts (every requirement pairs with every other) would overrun the MCP response cap (1 MiB).
 * Past this count, one notice flag replaces the rest.
 */
export const MAX_CONTRADICTION_FLAGS = 500;
/**
 * Most sentence pairs compared in one group (same subject head). A long document that repeats one subject would
 * otherwise cost n² comparisons. Groups are filled in document order, so the earliest pairs are always compared.
 */
const MAX_PAIR_CHECKS_PER_GROUP = 200_000;
/**
 * Most sentences of one node scanned for contradictions. A node keeps at most MAX_CONTRADICTIONS_PER_NODE flags, and a
 * real paragraph is far shorter, so only a pasted wall of text with no blank lines reaches this. The first sentences
 * are scanned, so the result stays deterministic.
 */
const MAX_SENTENCES_PER_NODE = 1000;
/** Content words kept on each side of a number or modal when naming the subject. */
const WINDOW_TOKENS = 3;
/** A clause with one of these words is scoped to a condition, so it is not a contradiction with an unscoped clause. */
const SCOPE_PATTERN = /\b(?:if|when|unless|except)\b/i;
/** Generic object words that appear in many unrelated sentences. They never count as the same object. */
const GENERIC_OBJECTS = new Set(["header", "field", "response", "request", "server", "client", "message", "content"]);

// Words that carry no subject meaning: modals, auxiliaries, prepositions, comparators, adverbs.
const STOP = new Set([
  "the", "a", "an", "of", "for", "to", "in", "at", "on", "by", "with", "within", "under", "over",
  "above", "below", "than", "least", "most", "more", "less", "no", "not", "never", "be", "been",
  "being", "is", "are", "was", "were", "am", "shall", "must", "should", "will", "may", "can",
  "could", "would", "do", "does", "each", "every", "all", "any", "per", "after", "before", "from",
  "up", "about", "approximately", "around", "roughly", "exactly", "only", "also", "always",
  "explicitly", "automatically", "immediately", "securely", "keep", "kept", "stay", "remain",
  "maintain", "take", "takes", "get", "gets", "have", "has", "it", "its", "this", "these", "those", "they", "them", "their", "there", "such",
  "into", "via", "time", "value", "target", "limit", "duration", "period", "window",
]);

// Words that end a clause. The subject window never reads past them.
const BOUNDARY = new Set([
  "and", "or", "but", "when", "if", "unless", "while", "whereas", "because", "so", "then", "that",
  "which", "since", "until", "once", "where",
]);

// Unit words end a window too, so an earlier quantity cannot leak into the next subject.
const UNIT_WORDS = new Set([
  "ms", "s", "sec", "secs", "second", "seconds", "millisecond", "milliseconds", "min", "mins",
  "minute", "minutes", "h", "hr", "hrs", "hour", "hours", "day", "days", "week", "weeks", "month",
  "months", "year", "years", "b", "kb", "mb", "gb", "tb", "percent",
]);

/**
 * Synonym families for the metric noun a clause measures. Every listed form maps to the first word.
 * Forms are checked on the raw word before stemming, so the mapping does not depend on the stemmer.
 */
const FAMILIES: readonly (readonly [canonical: string, forms: readonly string[]])[] = [
  ["response", ["response", "responses", "respond", "responds", "responded", "responding", "reply", "replies", "answer", "answers"]],
  ["expiry", ["expiry", "expire", "expires", "expired", "expiration", "valid", "validity", "lifetime", "ttl"]],
  ["retention", ["retention", "retain", "retains", "retained", "retaining"]],
];
const CANON = new Map<string, string>(
  FAMILIES.flatMap(([canonical, forms]) => forms.map((form): [string, string] => [form, canonical])),
);

/** Action classes. A predicate word in one of these lists puts its clause in that class. */
type ActionClass = "retain" | "delete" | "allow" | "deny" | "encrypted" | "plaintext";
const CLASS_WORDS: readonly (readonly [ActionClass, readonly string[]])[] = [
  ["retain", ["retain", "retains", "retained", "retaining", "keep", "keeps", "kept", "keeping", "store", "stores", "stored", "storing"]],
  ["delete", ["delete", "deletes", "deleted", "deleting", "deletion", "purge", "purges", "purged", "drop", "drops", "dropped"]],
  ["allow", ["allow", "allows", "allowed", "permit", "permits", "permitted"]],
  ["deny", ["deny", "denies", "denied", "block", "blocks", "blocked", "forbid", "forbids", "forbidden"]],
  ["encrypted", ["encrypt", "encrypts", "encrypted", "encrypting", "encryption"]],
  ["plaintext", ["plaintext", "unencrypted", "cleartext"]],
];
const CLASS_OF = new Map<string, ActionClass>(
  CLASS_WORDS.flatMap(([actionClass, forms]) => forms.map((form): [string, ActionClass] => [form, actionClass])),
);

/** Light stemmer so "logged", "logs", and "log" compare equal. Canonical and generic words return as they are. */
export function stem(raw: string): string {
  const word = raw.toLowerCase();
  const canonical = CANON.get(word);
  if (canonical !== undefined) return canonical;
  if (GENERIC_OBJECTS.has(word)) return word;
  let out = word;
  if (out.length > 4 && out.endsWith("ies")) out = `${out.slice(0, -3)}y`;
  else if (out.length > 4 && /(?:ss|sh|ch|x)es$/.test(out)) out = out.slice(0, -2);
  else if (out.length > 3 && out.endsWith("ed")) out = out.slice(0, -2);
  else if (out.length > 4 && out.endsWith("ing")) out = out.slice(0, -3);
  else if (out.length > 3 && out.endsWith("s") && !out.endsWith("ss")) out = out.slice(0, -1);
  else if (out.length > 4 && out.endsWith("e")) out = out.slice(0, -1);
  if (/([b-df-hj-np-tv-z])\1$/.test(out)) out = out.slice(0, -1);
  return out;
}

function words(segment: string): string[] {
  return segment.match(/[A-Za-z][A-Za-z0-9-]*/g) ?? [];
}

/**
 * Collects up to WINDOW_TOKENS content stems. From the end, it reads leftward from a number or
 * modal. From the start, it reads rightward from a modal. Returns the stems in document order.
 */
function contentWindow(segment: string, fromEnd: boolean): string[] {
  const tokens = words(segment);
  const ordered = fromEnd ? [...tokens].reverse() : tokens;
  const out: string[] = [];
  for (const raw of ordered) {
    const word = raw.toLowerCase();
    if (BOUNDARY.has(word) || UNIT_WORDS.has(word)) break;
    if (STOP.has(word)) continue;
    out.push(stem(word));
    if (out.length >= WINDOW_TOKENS) break;
  }
  return fromEnd ? out.reverse() : out;
}

/**
 * The subject and key-noun stems of a sentence, sorted and without repeats. Stop words, boundary words, unit
 * words, and generic objects are left out, so the same stems pair sentences that talk about the same thing.
 */
export function subjectStems(sentence: string): string[] {
  const out = new Set<string>();
  for (const raw of words(sentence)) {
    const word = raw.toLowerCase();
    if (word.length < 3 || GENERIC_OBJECTS.has(word)) continue;
    if (STOP.has(word) || BOUNDARY.has(word) || UNIT_WORDS.has(word)) continue;
    out.add(stem(word));
  }
  return [...out].sort();
}

/** Two subjects agree when their heads match and their qualifiers share a word, or one side has none. */
function sameSubject(headA: string, qualsA: readonly string[], headB: string, qualsB: readonly string[]): boolean {
  if (headA !== headB) return false;
  if (qualsA.length === 0 || qualsB.length === 0) return true;
  return qualsA.some((qual) => qualsB.includes(qual));
}

/** Object words of one clause. `present` is true when the clause has any object word, generic or not. */
interface ObjectWords {
  words: readonly string[];
  present: boolean;
}

/**
 * Two clauses share an object when they have a non-generic object word in common. A clause with no object
 * words at all matches any object, as before. A clause whose only object words are generic does not match.
 */
function sameObject(a: ObjectWords, b: ObjectWords): boolean {
  if (!a.present || !b.present) return true;
  return a.words.some((word) => b.words.includes(word));
}

/**
 * Comparator words and symbols in one pattern. Groups 1 and 3 are upper bounds (le). Groups 2 and 4 are lower
 * bounds (ge). Negated phrases are whole alternatives, so the "more than" inside "no more than" is consumed by
 * the match and cannot set the direction on its own.
 */
const COMPARATOR_PATTERN = /\b(?:(no more than|no greater than|under|below|within|at most|up to|fewer than|less than)|(no less than|over|above|at least|more than|greater than|exceeding))\b|([<≤])|([>≥])/gi;

/** Marks that end a clause for a value (metric) or for a subject and predicate (polarity). */
const METRIC_CLAUSE_MARKS = ";:!?()\n";
const POLARITY_CLAUSE_MARKS = ";:!?()\n,";

/**
 * True when the "." at `index` ends a clause. A dot between two digits is a decimal point ("1.5 s"), and a dot in
 * an abbreviation ("Dr.", "e.g.") does not end one.
 */
function isClauseDot(text: string, index: number): boolean {
  if (/\d/.test(text.charAt(index - 1)) && /\d/.test(text.charAt(index + 1))) return false;
  return !isAbbreviationBefore(text, index);
}

/** Index just after the last clause mark before `index`, or 0 when there is none. */
function clauseStartBefore(text: string, index: number, marks: string): number {
  let start = 0;
  for (let i = 0; i < index; i += 1) {
    const ch = text.charAt(i);
    if (marks.includes(ch) || (ch === "." && isClauseDot(text, i))) start = i + 1;
  }
  return start;
}

/** Index of the first clause mark at or after the start of `text`, or the text length when there is none. */
function clauseEndAfter(text: string, marks: string): number {
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charAt(i);
    if (marks.includes(ch) || (ch === "." && isClauseDot(text, i))) return i;
  }
  return text.length;
}

/** The part of the clause after its last clause boundary or unit word, so an earlier comparator does not leak in. */
function textAfterLastBoundary(clause: string): string {
  let cut = 0;
  for (const match of clause.matchAll(/[A-Za-z]+/g)) {
    const word = match[0].toLowerCase();
    if (BOUNDARY.has(word) || UNIT_WORDS.has(word)) cut = (match.index ?? 0) + match[0].length;
  }
  return clause.slice(cut);
}

/** Direction of the last comparator in the text, from the phrase or symbol that matched. "eq" when there is none. */
function lastComparator(text: string): "le" | "ge" | "eq" {
  let direction: "le" | "ge" | "eq" = "eq";
  for (const match of text.matchAll(COMPARATOR_PATTERN)) {
    direction = match[1] !== undefined || match[3] !== undefined ? "le" : "ge";
  }
  return direction;
}

interface Metric {
  head: string;
  quals: string[];
  /** Subject window in document order, head last. Two metrics with the same window name the same subject and verb. */
  window: string;
  unitClass: string;
  /** Value after unit normalisation. */
  value: number;
  /** Comparator direction: "le" for upper bounds, "ge" for lower bounds, "eq" for an exact value. */
  bound: "le" | "ge" | "eq";
  lo: number;
  hi: number;
  modal: string;
  /** Stemmed words after the number, up to a boundary word. "at p99" and "under peak load" land here. */
  qualifier: string;
  snippet: string;
  scoped: boolean;
}

/** Converts a unit to a comparable class and a factor. Time is normalized to milliseconds. */
function unitOf(unit: string): { unitClass: string; factor: number } | null {
  switch (unit) {
    case "%": case "percent": return { unitClass: "percent", factor: 1 };
    case "ms": case "millisecond": case "milliseconds": return { unitClass: "time", factor: 1 };
    case "s": case "sec": case "secs": case "second": case "seconds": return { unitClass: "time", factor: 1000 };
    case "min": case "mins": case "minute": case "minutes": return { unitClass: "time", factor: 60_000 };
    case "h": case "hr": case "hrs": case "hour": case "hours": return { unitClass: "time", factor: 3_600_000 };
    case "day": case "days": return { unitClass: "time", factor: 86_400_000 };
    case "week": case "weeks": return { unitClass: "time", factor: 604_800_000 };
    // A year is 365.25 days. A month is one twelfth of a year, about 30.44 days, so "12 months" equals "1 year".
    case "month": case "months": return { unitClass: "time", factor: (365.25 * 86_400_000) / 12 };
    case "year": case "years": return { unitClass: "time", factor: 365.25 * 86_400_000 };
    case "b": return { unitClass: "size", factor: 1 };
    case "kb": return { unitClass: "size", factor: 1024 };
    case "mb": return { unitClass: "size", factor: 1024 ** 2 };
    case "gb": return { unitClass: "size", factor: 1024 ** 3 };
    case "tb": return { unitClass: "size", factor: 1024 ** 4 };
    case "times": return { unitClass: "times", factor: 1 };
    case "request": case "requests": case "user": case "users": case "customer": case "customers":
    case "error": case "errors": case "transaction": case "transactions": case "query": case "queries":
    case "rps": case "qps":
      return { unitClass: "count", factor: 1 };
    default: return null;
  }
}

/** Metrics in one sentence: a number with a unit or currency, its subject, and its comparator. */
function extractMetrics(sentence: string): Metric[] {
  type Hit = { index: number; end: number; value: string; unit: string; symbol: string };
  const hits: Hit[] = [];
  for (const match of quantityMatches(sentence)) {
    hits.push({
      index: match.index ?? 0,
      end: (match.index ?? 0) + match[0].length,
      value: match[1] ?? "",
      unit: (match[2] ?? "").toLowerCase(),
      symbol: "",
    });
  }
  for (const match of sentence.matchAll(new RegExp(CURRENCY_PATTERN.source, "g"))) {
    hits.push({
      index: match.index ?? 0,
      end: (match.index ?? 0) + match[0].length,
      value: match[2] ?? "",
      unit: "",
      symbol: match[1] ?? "",
    });
  }
  hits.sort((a, b) => a.index - b.index);

  const metrics: Metric[] = [];
  for (const hit of hits) {
    const before = sentence.slice(0, hit.index);
    const clauseStart = clauseStartBefore(sentence, hit.index, METRIC_CLAUSE_MARKS);
    const clause = before.slice(clauseStart);
    const subject = contentWindow(clause, true);
    if (subject.length === 0) continue;

    const unitInfo = hit.symbol !== ""
      ? { unitClass: `currency${hit.symbol}`, factor: 1 }
      : unitOf(hit.unit);
    if (unitInfo === null) continue;

    const value = Number(hit.value.replace(/,/g, "")) * unitInfo.factor;
    const near = textAfterLastBoundary(clause).slice(-40);
    const comparator = lastComparator(near);
    const rest = sentence.slice(hit.end);

    metrics.push({
      head: subject[subject.length - 1] ?? "",
      quals: subject.slice(0, -1),
      window: subject.join(" "),
      unitClass: unitInfo.unitClass,
      value,
      bound: comparator,
      lo: comparator === "le" ? -Infinity : value,
      hi: comparator === "ge" ? Infinity : value,
      modal: MODAL_PATTERN.exec(sentence)?.[1] ?? "",
      qualifier: qualifierOf(rest.slice(0, clauseEndAfter(rest, METRIC_CLAUSE_MARKS))),
      snippet: sentence.slice(clauseStart, hit.end).trim(),
      scoped: SCOPE_PATTERN.test(sentence),
    });
  }
  return metrics;
}

/** A condition or percentile phrase right after a number: "under peak load", "during failover", "at p99". */
const CONDITION_TAIL = /^\s*(?:(?:under|during|while|with)\b|at\s+p\d+\b)/i;

/**
 * Stemmed words of a condition phrase at the start of `text`, sorted. Empty when the text does not start with a
 * condition. Wording such as "after issue" or "of issue" is not a condition, so it does not change the qualifier.
 * Two metrics with different non-empty qualifiers name different conditions or percentiles.
 */
function qualifierOf(text: string): string {
  if (!CONDITION_TAIL.test(text)) return "";
  const stems: string[] = [];
  for (const raw of words(text)) {
    const word = raw.toLowerCase();
    if (BOUNDARY.has(word)) break;
    stems.push(stem(word));
  }
  return stems.sort().join(" ");
}

/** Length of the first time quantity in the sentence, in milliseconds. Null when the sentence has none. */
function durationOf(sentence: string): number | null {
  for (const match of quantityMatches(sentence)) {
    const unit = unitOf((match[2] ?? "").toLowerCase());
    if (unit?.unitClass === "time") return Number((match[1] ?? "").replace(/,/g, "")) * unit.factor;
  }
  return null;
}

/**
 * Affirmative (MUST, SHALL, REQUIRED), negative (MUST NOT, SHALL NOT, MUST NEVER, SHALL NEVER, NEVER,
 * PROHIBITED), or permissive (MAY, OPTIONAL). The lookbehind rejects a REQUIRED that follows NOT, so
 * "NOT REQUIRED" is not a modal at all.
 */
const MODAL_PATTERN = /(?<!\b[Nn][Oo][Tt]\s+)\b(MUST NOT|SHALL NOT|MUST NEVER|SHALL NEVER|NEVER|PROHIBITED|MUST|SHALL|REQUIRED|MAY|OPTIONAL)\b/;

type Stance = "affirmative" | "negative" | "permissive";
const STANCE_OF = new Map<string, Stance>([
  ["MUST NOT", "negative"], ["SHALL NOT", "negative"], ["MUST NEVER", "negative"], ["SHALL NEVER", "negative"],
  ["NEVER", "negative"], ["PROHIBITED", "negative"],
  ["MUST", "affirmative"], ["SHALL", "affirmative"], ["REQUIRED", "affirmative"],
  ["MAY", "permissive"], ["OPTIONAL", "permissive"],
]);

/** One modal clause: its subject, the verb it governs, its action classes, and its duration. */
interface Polarity {
  stance: Stance;
  head: string;
  quals: string[];
  action: string;
  /** Object words for the negated-pair rule. Class words and the action are not included there. */
  objects: ObjectWords;
  /** Object words for the opposite-action rule. Class words are left out, so "keep the cache" keeps "cache". */
  targets: ObjectWords;
  classes: ActionClass[];
  duration: number | null;
  snippet: string;
  scoped: boolean;
}

/** Action classes named by the predicate's raw words, up to the first boundary word. */
function classesIn(segment: string): ActionClass[] {
  const found: ActionClass[] = [];
  for (const raw of words(segment)) {
    const word = raw.toLowerCase();
    if (BOUNDARY.has(word)) break;
    const actionClass = CLASS_OF.get(word);
    if (actionClass !== undefined && !found.includes(actionClass)) found.push(actionClass);
  }
  return found;
}

/** Object words of the predicate, read from its raw words. Class words, stop words, and units are skipped. */
function targetsIn(segment: string): ObjectWords {
  const raws: string[] = [];
  for (const raw of words(segment)) {
    const word = raw.toLowerCase();
    if (BOUNDARY.has(word) || UNIT_WORDS.has(word)) break;
    if (CLASS_OF.has(word) || STOP.has(word)) continue;
    raws.push(word);
    if (raws.length >= WINDOW_TOKENS) break;
  }
  const stems = raws.map(stem);
  return { words: stems.filter((item) => !GENERIC_OBJECTS.has(item)), present: stems.length > 0 };
}

/**
 * The first modal in a sentence, with its subject and the verb it governs. SHOULD is not a modal here.
 * A sentence with no verb and no action class gives null.
 */
function extractPolarity(sentence: string): Polarity | null {
  const modal = MODAL_PATTERN.exec(sentence);
  const word = modal?.[1];
  if (modal === null || word === undefined) return null;
  const stance = STANCE_OF.get(word);
  if (stance === undefined) return null;

  const subjectStart = clauseStartBefore(sentence, modal.index, POLARITY_CLAUSE_MARKS);
  const subject = contentWindow(sentence.slice(subjectStart, modal.index), true);
  if (subject.length === 0) return null;

  const afterText = sentence.slice(modal.index + word.length);
  const predicateText = afterText.slice(0, clauseEndAfter(afterText, POLARITY_CLAUSE_MARKS));
  const predicate = contentWindow(predicateText, false);
  const classes = classesIn(predicateText);
  if (predicate.length === 0 && classes.length === 0) return null;

  const rawObjects = predicate.slice(1);
  return {
    stance,
    head: subject[subject.length - 1] ?? "",
    quals: subject.slice(0, -1),
    action: predicate[0] ?? "",
    objects: { words: rawObjects.filter((item) => !GENERIC_OBJECTS.has(item)), present: rawObjects.length > 0 },
    targets: targetsIn(predicateText),
    classes,
    duration: durationOf(sentence),
    snippet: sentence.trim().slice(0, 100),
    scoped: SCOPE_PATTERN.test(sentence),
  };
}

/**
 * A quantified clause, such as "All admins MAY delete accounts." (all) or "No admin MAY delete accounts." (none).
 * Only the affirmative modals MUST, SHALL, and MAY count, so a negated modal never pairs with one of these.
 */
const QUANTIFIED_CLAUSE =
  /^(?:(All|Every|Each)(?: of the)?|(No|None of the))\s+([A-Za-z][A-Za-z-]*(?:\s+[A-Za-z][A-Za-z-]*)*?)\s+(MUST|SHALL|MAY)\s+([a-z][a-z-]*)\b(.*)$/;

/** A quantified clause. `subject` holds the sorted stems of its content words, so "admins" and "admin" match. */
interface Quantified {
  all: boolean;
  modal: string;
  subject: string;
  verb: string;
  objects: ObjectWords;
  snippet: string;
  scoped: boolean;
}

/** The quantified clause of a sentence, or null. A subject that starts with "more" or "less" is a bound, not a quantifier. */
function quantifiedOf(sentence: string): Quantified | null {
  const match = QUANTIFIED_CLAUSE.exec(sentence);
  if (!match) return null;
  const subjectText = match[3] ?? "";
  if (/^(?:more|less|fewer|at)\b/i.test(subjectText)) return null;
  const verb = (match[5] ?? "").toLowerCase();
  if (STOP.has(verb)) return null;
  const subject = subjectText
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => !STOP.has(word))
    .map(stem)
    .sort()
    .join(" ");
  if (subject === "") return null;
  return {
    all: match[1] !== undefined,
    modal: match[4] ?? "",
    subject,
    verb: stem(verb),
    objects: targetsIn(match[6] ?? ""),
    snippet: sentence.trim().slice(0, 100),
    scoped: SCOPE_PATTERN.test(sentence),
  };
}

/** Text of the flagged sentence, for the contradiction rule. Used by the task checklist. */
export function hasConflictTerm(sentence: string): boolean {
  return extractMetrics(sentence).length > 0 || extractPolarity(sentence) !== null;
}

/**
 * Verb families for the action rule. A passive participle and its active forms map to the first word, so
 * "MUST NOT be modified" and "MAY edit" name the same action.
 */
const VERB_FAMILIES: readonly (readonly [canonical: string, forms: readonly string[]])[] = [
  ["modify", ["modify", "modifies", "modified", "modifying", "edit", "edits", "edited", "editing", "alter", "alters", "altered", "altering", "mutate", "mutates", "mutated", "mutating"]],
  ["delete", ["delete", "deletes", "deleted", "deleting", "remove", "removes", "removed", "removing", "purge", "purges", "purged", "purging"]],
];
const VERB_OF = new Map<string, string>(
  VERB_FAMILIES.flatMap(([canonical, forms]) => forms.map((form): [string, string] => [form, canonical])),
);

/** The canonical verb of a raw word: its family, or its stem. */
function verbOf(raw: string): string {
  const word = raw.toLowerCase();
  return VERB_OF.get(word) ?? stem(word);
}

/** Negative markers for the action rule, uppercase modals and plain English. */
const ACTION_NEGATIVE = "MUST NOT|SHALL NOT|MUST NEVER|SHALL NEVER|NEVER|cannot|can not|can't|may not|must not|shall not|never";
/** Non-negative markers for the action rule. "always" states the action as a rule, as a modal does. */
const ACTION_POSITIVE = "MUST|SHALL|MAY|can|may|must|shall|always";
/** "<object> MUST NOT be <participle>": a passive prohibition with no actor. */
const PASSIVE_PROHIBITION = new RegExp(`^(.*?)\\b(?:${ACTION_NEGATIVE})\\s+be\\s+([a-z]+)\\b`);
/** "<actor> <marker> <verb> <object>": an active clause. An adverb ending in -ly may sit before the verb. */
const ACTIVE_ACTION = new RegExp(`^(.*?)\\b(${ACTION_NEGATIVE}|${ACTION_POSITIVE})\\s+(?:[a-z]+ly\\s+)?([a-z]+)\\b(.*)$`);
const NEGATIVE_MARKER = new RegExp(`^(?:${ACTION_NEGATIVE})$`);

/** Most object stems one action clause keeps. */
const ACTION_OBJECT_STEMS = 6;

/**
 * One action clause for the action rule. `actor` is null for a passive prohibition, whose subject is its object.
 * `objects` are the content stems of the object, in document order.
 */
interface Action {
  negative: boolean;
  actor: { head: string; quals: string[] } | null;
  verb: string;
  objects: string[];
  snippet: string;
}

/** Content stems of an object phrase up to the clause end. Stop, boundary, unit, and generic words are left out. */
function objectStems(text: string): string[] {
  const out: string[] = [];
  for (const raw of words(text.slice(0, clauseEndAfter(text, POLARITY_CLAUSE_MARKS)))) {
    const word = raw.toLowerCase();
    if (BOUNDARY.has(word)) break;
    if (word.length < 3 || STOP.has(word) || UNIT_WORDS.has(word) || GENERIC_OBJECTS.has(word)) continue;
    const item = stem(word);
    if (!out.includes(item)) out.push(item);
    if (out.length >= ACTION_OBJECT_STEMS) break;
  }
  return out;
}

/**
 * The action clause of a sentence: a passive prohibition ("The data of a ConfigMap MUST NOT be modified"), or an
 * active clause with a marker ("Operators MAY modify the data of a ConfigMap", "Controllers cannot delete Secrets").
 * A scoped sentence, a verb that is a stop word, or an object with no content words gives null.
 */
function actionOf(sentence: string): Action | null {
  if (SCOPE_PATTERN.test(sentence)) return null;
  const snippet = sentence.trim().slice(0, 100);
  const passive = PASSIVE_PROHIBITION.exec(sentence);
  if (passive) {
    const subjectText = passive[1] ?? "";
    const objects = objectStems(subjectText.slice(clauseStartBefore(subjectText, subjectText.length, POLARITY_CLAUSE_MARKS)));
    const participle = (passive[2] ?? "").toLowerCase();
    if (objects.length === 0 || !/(?:ed|en)$/.test(participle)) return null;
    return { negative: true, actor: null, verb: verbOf(participle), objects, snippet };
  }
  const active = ACTIVE_ACTION.exec(sentence);
  if (!active) return null;
  const verbWord = (active[3] ?? "").toLowerCase();
  if (STOP.has(verbWord) || verbWord === "not") return null;
  const subjectText = active[1] ?? "";
  const subject = contentWindow(subjectText.slice(clauseStartBefore(subjectText, subjectText.length, POLARITY_CLAUSE_MARKS)), true);
  const objects = objectStems(active[4] ?? "");
  if (subject.length === 0 || objects.length === 0) return null;
  return {
    negative: NEGATIVE_MARKER.test(active[2] ?? ""),
    actor: { head: subject[subject.length - 1] ?? "", quals: subject.slice(0, -1) },
    verb: verbOf(verbWord),
    objects,
    snippet,
  };
}

/** Two objects match when they share two stems, or the shorter one has a single stem and it is shared. */
function sameActionObject(a: readonly string[], b: readonly string[]): boolean {
  const shared = a.filter((item) => b.includes(item)).length;
  return shared >= 2 || (shared === 1 && Math.min(a.length, b.length) === 1);
}

/**
 * Rule P. A prohibition against a permission or requirement for the same verb and object. A passive prohibition
 * ("<object> MUST NOT be modified") has no actor, so it conflicts with any actor that may modify that object. An
 * active prohibition ("Controllers cannot delete Secrets") conflicts only with the same actor.
 */
function actionsConflict(x: Action, y: Action): boolean {
  if (x.negative === y.negative || x.verb !== y.verb) return false;
  const [negative, positive] = x.negative ? [x, y] : [y, x];
  if (positive.actor === null || !sameActionObject(negative.objects, positive.objects)) return false;
  if (negative.actor === null) return true;
  return sameSubject(negative.actor.head, negative.actor.quals, positive.actor.head, positive.actor.quals);
}

/** Modal words in any case. A sentence without one states an observation, not a rule. */
const ANY_MODAL = /\b(?:must|shall|should|will|may|can|cannot|required|never|always)\b/i;
/** Past-tense verbs that report a measurement: "Latency was 10 ms", "The run took 3 s". */
const PAST_TENSE = /\b(?:was|were|had|took|ran|averaged|measured|observed|peaked|reached|stayed|remained|dropped|rose|fell|grew|increased|decreased)\b/i;

/** True for a past-tense observation with no modal. Two such sentences report two runs, so they never conflict. */
function isPastObservation(sentence: string): boolean {
  return !ANY_MODAL.test(sentence) && PAST_TENSE.test(sentence);
}

/** One scanned sentence of a node. `index` is its position among the node's sentences. */
interface SentenceUnit {
  text: string;
  index: number;
}

/**
 * The sentences of a node's prose, split with sentenceSpans. List markers are removed and whitespace is collapsed.
 * Code, comments, headings, and URLs are not prose, so proseForAudit removes them first. Table rows are dropped too,
 * because a whole table is one node and its rows would otherwise pair with each other.
 */
function sentencesOf(node: DocNode): SentenceUnit[] {
  const prose = withoutTableRows(proseForAudit(node.rawText));
  const units: SentenceUnit[] = [];
  for (const [index, span] of sentenceSpans(prose).entries()) {
    const text = prose
      .slice(span.start, span.end)
      .trim()
      .replace(/^(?:[-*+]|\d+[.)])[ \t]+/, "")
      .replace(/\s+/g, " ")
      .trim();
    if (text !== "") units.push({ text, index });
  }
  return units;
}

type Entry =
  | { node: DocNode; sentence: number; kind: "metric"; metric: Metric }
  | { node: DocNode; sentence: number; kind: "polarity"; polarity: Polarity }
  | { node: DocNode; sentence: number; kind: "quantifier"; quantified: Quantified }
  | { node: DocNode; sentence: number; kind: "action"; action: Action };

function isScoped(entry: Entry): boolean {
  if (entry.kind === "metric") return entry.metric.scoped;
  if (entry.kind === "polarity") return entry.polarity.scoped;
  // actionOf returns null for a scoped sentence, so an action entry is never scoped.
  if (entry.kind === "action") return false;
  return entry.quantified.scoped;
}

/**
 * Rule N. Two metrics conflict when they name the same subject, verb, and modal with the same bound direction and a
 * different value ("at most 3 times" against "at most 5 times", "within 100 ms" against "within 250 ms"). Two upper
 * bounds always overlap, so the range test alone would call them compatible. Opposite directions conflict only when
 * their ranges are disjoint. Metrics whose qualifiers differ ("at p50" against "at p99", "under peak load" against
 * no qualifier) name different conditions, so they are not compared.
 */
function metricsConflict(x: Metric, y: Metric): boolean {
  if (x.qualifier !== y.qualifier) return false;
  if (x.bound === y.bound) return x.value !== y.value && x.window === y.window && x.modal === y.modal;
  if (!sameSubject(x.head, x.quals, y.head, y.quals)) return false;
  return Math.max(x.lo, y.lo) > Math.min(x.hi, y.hi);
}

/** Rule E. An affirmative and a negative clause with the same action and the same object. */
function negatedPair(x: Polarity, y: Polarity): boolean {
  const opposed =
    (x.stance === "affirmative" && y.stance === "negative") || (x.stance === "negative" && y.stance === "affirmative");
  return opposed && x.action === y.action && sameObject(x.objects, y.objects);
}

/** Opposed action classes. Retain against delete is compared only when both sides state a duration. */
const OPPOSED_CLASSES: readonly (readonly [ActionClass, ActionClass])[] = [["retain", "delete"], ["allow", "deny"]];

/**
 * True when `first` holds a class and `second` holds the class it opposes. A retention is contradicted by a
 * deletion only when both sentences give a duration and the deletion comes before the retention ends. Without
 * durations, "keep connections alive" and "delete connections after logout" can both hold, so they are not paired.
 */
function clashes(first: Polarity, second: Polarity): boolean {
  for (const [holds, opposes] of OPPOSED_CLASSES) {
    if (!first.classes.includes(holds) || !second.classes.includes(opposes)) continue;
    if (holds === "retain") {
      if (first.duration === null || second.duration === null) continue;
      if (second.duration >= first.duration) continue;
    }
    return true;
  }
  return false;
}

/**
 * Rule A. Opposed action classes on the same object. Two affirmative clauses conflict, and an affirmative
 * clause conflicts with a permissive one, since MAY weakens the requirement. Two permissive clauses do not.
 */
function oppositeActions(x: Polarity, y: Polarity): boolean {
  if (x.stance === "negative" || y.stance === "negative") return false;
  if (x.stance === "permissive" && y.stance === "permissive") return false;
  if (!sameObject(x.targets, y.targets)) return false;
  return clashes(x, y) || clashes(y, x);
}

/** An encrypted-state clause that is affirmative, against a plaintext clause that is not negated. */
function plaintextAgainstEncrypted(encrypted: Polarity, plaintext: Polarity): boolean {
  return (
    encrypted.stance === "affirmative" &&
    encrypted.classes.includes("encrypted") &&
    plaintext.stance !== "negative" &&
    plaintext.classes.includes("plaintext")
  );
}

/** Rule S. Encrypted state against plaintext state, with no shared object required. */
function encryptionState(x: Polarity, y: Polarity): boolean {
  return plaintextAgainstEncrypted(x, y) || plaintextAgainstEncrypted(y, x);
}

function polarityConflict(x: Polarity, y: Polarity): boolean {
  if (!sameSubject(x.head, x.quals, y.head, y.quals)) return false;
  return negatedPair(x, y) || oppositeActions(x, y) || encryptionState(x, y);
}

/**
 * Rule Q. "All" against "No" with the same subject, modal, and verb. When both clauses name an object, the object
 * words must be the same set. A qualified object such as "a token without a signature" is not compared with "a
 * token", because a signed token can satisfy both clauses. The group key already holds the subject, modal, and verb.
 */
function quantifiersConflict(x: Quantified, y: Quantified): boolean {
  if (x.all === y.all) return false;
  if (!x.objects.present || !y.objects.present) return true;
  return objectSet(x.objects) === objectSet(y.objects);
}

/** The object words as one sorted, de-duplicated key, so word order and repeats do not matter. */
function objectSet(objects: ObjectWords): string {
  return [...new Set(objects.words)].sort().join(" ");
}

/** Messages for one conflicting pair, from each side's point of view. Null when the pair does not conflict. */
function pairMessages(a: Entry, b: Entry): { forA: string; forB: string } | null {
  // A scoped clause (if, when, unless, except) states a condition, so it is not a conflict with another clause.
  if (isScoped(a) || isScoped(b)) return null;
  if (a.kind === "metric" && b.kind === "metric") {
    if (!metricsConflict(a.metric, b.metric)) return null;
    return {
      forA: `"${a.metric.snippet}" conflicts with "${b.metric.snippet}" in ${b.node.coordinate}.`,
      forB: `"${b.metric.snippet}" conflicts with "${a.metric.snippet}" in ${a.node.coordinate}.`,
    };
  }
  if (a.kind === "polarity" && b.kind === "polarity") {
    if (!polarityConflict(a.polarity, b.polarity)) return null;
    return {
      forA: `"${a.polarity.snippet}" contradicts "${b.polarity.snippet}" in ${b.node.coordinate}.`,
      forB: `"${b.polarity.snippet}" contradicts "${a.polarity.snippet}" in ${a.node.coordinate}.`,
    };
  }
  if (a.kind === "action" && b.kind === "action") {
    if (!actionsConflict(a.action, b.action)) return null;
    return {
      forA: `"${a.action.snippet}" contradicts "${b.action.snippet}" in ${b.node.coordinate}.`,
      forB: `"${b.action.snippet}" contradicts "${a.action.snippet}" in ${a.node.coordinate}.`,
    };
  }
  if (a.kind === "quantifier" && b.kind === "quantifier") {
    if (!quantifiersConflict(a.quantified, b.quantified)) return null;
    return {
      forA: `"${a.quantified.snippet}" contradicts "${b.quantified.snippet}" in ${b.node.coordinate}.`,
      forB: `"${b.quantified.snippet}" contradicts "${a.quantified.snippet}" in ${a.node.coordinate}.`,
    };
  }
  return null;
}

/**
 * Finds contradictions in Requirement, Claim, and other prose nodes, sentence by sentence. Three kinds are checked:
 * numeric conflicts (same unit class, same metric subject, infeasible value ranges, on Requirement and Claim
 * nodes), polarity conflicts (MUST, SHALL, REQUIRED, MAY, OPTIONAL, and the negative modals), and quantifier
 * conflicts ("All" against "No" on the same subject, modal, and verb). Polarity entries are grouped by subject head,
 * because every rule needs the heads to match. A pair is skipped only when both
 * entries are the same sentence of the same node. Each node keeps at most MAX_CONTRADICTIONS_PER_NODE flags, and the document lists at most
 * MAX_CONTRADICTION_FLAGS before one notice.
 */
export function detectContradictions(nodes: readonly DocNode[]): Map<string, NodeFlag[]> {
  const groups = new Map<string, Entry[]>();
  // Action entries are compared after every other group, so a pair that another rule already flagged is skipped.
  const actionGroups = new Map<string, Entry[]>();
  const add = (key: string, entry: Entry): void => {
    const list = groups.get(key) ?? [];
    list.push(entry);
    groups.set(key, list);
  };

  for (const node of nodes) {
    if (node.role === "Heading") continue;
    const numeric = node.role === "Requirement" || node.role === "Claim";
    for (const unit of sentencesOf(node).slice(0, MAX_SENTENCES_PER_NODE)) {
      // "Latency was 10 ms." reports a run. Two reports with different values are not a conflict.
      if (isPastObservation(unit.text)) continue;
      if (numeric) {
        for (const metric of extractMetrics(unit.text)) {
          add(`metric|${metric.unitClass}|${metric.head}`, { node, sentence: unit.index, kind: "metric", metric });
        }
      }
      const polarity = extractPolarity(unit.text);
      if (polarity) add(`polarity|${polarity.head}`, { node, sentence: unit.index, kind: "polarity", polarity });
      const quantified = quantifiedOf(unit.text);
      if (quantified) {
        const key = `quantifier|${quantified.modal}|${quantified.subject}|${quantified.verb}`;
        add(key, { node, sentence: unit.index, kind: "quantifier", quantified });
      }
      const action = actionOf(unit.text);
      if (action) {
        const list = actionGroups.get(action.verb) ?? [];
        list.push({ node, sentence: unit.index, kind: "action", action });
        actionGroups.set(action.verb, list);
      }
    }
  }

  const flagsById = new Map<string, NodeFlag[]>();
  const room = (nodeId: string): boolean => (flagsById.get(nodeId)?.length ?? 0) < MAX_CONTRADICTIONS_PER_NODE;
  const push = (nodeId: string, flag: NodeFlag): void => {
    const list = flagsById.get(nodeId) ?? [];
    list.push(flag);
    flagsById.set(nodeId, list);
  };
  // Listed flags count across the whole document. Past MAX_CONTRADICTION_FLAGS, the first node that would gain
  // another flag gets one notice instead, so a document of repeated numeric conflicts cannot overrun the MCP cap.
  let listed = 0;
  let noticeShown = false;
  const emit = (node: DocNode, flag: NodeFlag): void => {
    if (!room(node.id)) return;
    if (listed < MAX_CONTRADICTION_FLAGS) {
      listed += 1;
      push(node.id, flag);
    } else if (!noticeShown) {
      noticeShown = true;
      push(node.id, {
        type: "CONTRADICTION",
        message: `CONTRADICTION more conflicts not listed (limit ${MAX_CONTRADICTION_FLAGS}).`,
      });
    }
  };

  // Sentence pairs already flagged, so the action rule does not repeat a conflict another rule found.
  const flaggedPairs = new Set<string>();
  const pairKey = (a: Entry, b: Entry): string => `${a.node.id}#${a.sentence}|${b.node.id}#${b.sentence}`;
  for (const entries of [...groups.values(), ...actionGroups.values()]) {
    // Entries are in document order, so one node's entries sit together. nextNode[j] is the first index after j
    // whose node differs, which lets a full node skip the rest of its own entries in one step.
    const nextNode = new Array<number>(entries.length).fill(entries.length);
    for (let j = entries.length - 2; j >= 0; j -= 1) {
      nextNode[j] = entries[j]?.node.id === entries[j + 1]?.node.id ? (nextNode[j + 1] ?? entries.length) : j + 1;
    }
    let checks = 0;
    for (let i = 0; i < entries.length && checks < MAX_PAIR_CHECKS_PER_GROUP; i += 1) {
      const a = entries[i];
      if (!a) continue;
      if (noticeShown) return flagsById;
      for (let j = i + 1; j < entries.length; j += 1) {
        const b = entries[j];
        if (!b) continue;
        // A pair whose nodes are both full cannot add a flag, so it is not compared.
        if (!room(a.node.id) && !room(b.node.id)) {
          j = (nextNode[j] ?? entries.length) - 1;
          continue;
        }
        if (a.node.id === b.node.id && a.sentence === b.sentence) continue;
        checks += 1;
        if (checks > MAX_PAIR_CHECKS_PER_GROUP) break;
        if (a.kind === "action" && flaggedPairs.has(pairKey(a, b))) continue;
        const messages = pairMessages(a, b);
        if (messages === null) continue;
        flaggedPairs.add(pairKey(a, b));
        const type = "CONTRADICTION";
        emit(a.node, { type, message: messages.forA, relatedCoordinate: b.node.coordinate });
        emit(b.node, { type, message: messages.forB, relatedCoordinate: a.node.coordinate });
      }
    }
  }
  return flagsById;
}
