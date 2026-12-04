// Deterministic filler removal. Numbers, § and citation references, RFC 2119 keywords, and negations are never changed.
import { isAbbreviationBefore } from "../ast/classifier.js";
import { findProtectedChange } from "./protected.js";

/**
 * Removes or rewrites a phrase. Sentence-initial matches get a capitalized next word. Each match is applied on its
 * own, and only when findProtectedChange finds no change against `original`, so one protected match (a phrase inside
 * a code span) does not block the other matches in the text.
 */
function rewritePhrase(text: string, phrase: string, replacement: string, original: string): string {
  // Group 1 is the sentence start, if any. Group 2 is the next word, kept for casing.
  const pattern = new RegExp(`(^|[.!?:;][ \\t]+|\\n[ \\t]*)?\\b(?:${phrase})[ \\t]+(\\S)`, "gi");
  const edits: { start: number; end: number; value: string }[] = [];
  for (const match of text.matchAll(pattern)) {
    const offset = match.index;
    const lead: string | undefined = match[1];
    const next = match[2] ?? "";
    // At offset 0 the optional lead group is undefined, so the start of the text counts as a sentence start.
    // A dot after an abbreviation ("e.g. very large") does not start a sentence.
    const afterAbbreviation = lead?.startsWith(".") === true && isAbbreviationBefore(text, offset);
    const atStart = (lead !== undefined || offset === 0) && !afterAbbreviation;
    const prefix = lead ?? "";
    let value: string;
    if (replacement === "") {
      value = prefix + (atStart ? next.toUpperCase() : next);
    } else {
      const word = atStart ? replacement.charAt(0).toUpperCase() + replacement.slice(1) : replacement;
      value = `${prefix}${word} ${next}`;
    }
    edits.push({ start: offset, end: offset + match[0].length, value });
  }
  if (edits.length === 0) return text;
  // Apply from the last match back, so earlier offsets stay valid. When every edit together is safe, keep them all.
  let all = text;
  for (let index = edits.length - 1; index >= 0; index -= 1) {
    const edit = edits[index];
    if (edit) all = all.slice(0, edit.start) + edit.value + all.slice(edit.end);
  }
  if (findProtectedChange(original, all) === null) return all;
  // Otherwise each edit is checked on its own, and only the safe ones are kept.
  let out = text;
  for (let index = edits.length - 1; index >= 0; index -= 1) {
    const edit = edits[index];
    if (!edit) continue;
    const candidate = out.slice(0, edit.start) + edit.value + out.slice(edit.end);
    if (findProtectedChange(original, candidate) === null) out = candidate;
  }
  return out;
}

/** Ordered filler rules. They only delete or recase words. No rule may create or change a modal keyword. */
const RULES: readonly ((text: string, original: string) => string)[] = [
  (text, original) =>
    rewritePhrase(text, "it is (?:important|worth|useful) (?:to )?(?:note|noting|mention|mentioning) that", "", original),
  (text, original) => rewritePhrase(text, "in order to", "to", original),
  (text, original) => rewritePhrase(text, "basically,?", "", original),
  (text, original) => rewritePhrase(text, "very", "", original),
];

/**
 * Returns the input unchanged when no rule applies, so no-op edits do not create history entries.
 * Each rewrite match is kept only if findProtectedChange finds no change against the original text.
 */
export function tightenText(text: string): string {
  let out = text;
  for (const rule of RULES) {
    out = rule(out, text);
  }
  if (out === text || out.trim() === "") return text;
  // Collapse runs of spaces inside a line only. Line breaks stay as they are.
  return out.replace(/([^\s]) {2,}(?=\S)/g, "$1 ");
}
