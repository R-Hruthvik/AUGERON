import { BUILTIN_REGISTRY } from "@augeron/core";
import { SLASH_NAMES } from "./slashCommands";

/** The most suggestions the command line shows at once. */
export const SUGGESTION_LIMIT = 5;

/** Text that can still be a command name: an optional slash, then letters, digits, and dots. Arguments end it. */
const NAME_FORM = /^(\/[A-Za-z]*|[A-Za-z][A-Za-z0-9.]*)$/;

/** Every command name the line can complete: the registry's Module.Action tokens, then the slash names. */
export function commandCandidates(): readonly string[] {
  return [...BUILTIN_REGISTRY.keys(), ...SLASH_NAMES.map((name) => `/${name}`)];
}

/**
 * The completions for what the reader has typed so far. Matching ignores case. A candidate that starts with the text
 * comes first, then one that only contains it. Each group keeps the candidate order, so the list is stable. A candidate
 * equal to the text is left out, because there is nothing left to complete. The list holds at most `limit` names.
 * Text with a space, an argument, or an arrow gives no suggestions.
 */
export function suggestCommands(
  input: string,
  limit: number = SUGGESTION_LIMIT,
  candidates: readonly string[] = commandCandidates(),
): string[] {
  const query = input.trim();
  if (!NAME_FORM.test(query)) return [];
  const needle = query.toLowerCase();
  const startsWith: string[] = [];
  const contains: string[] = [];
  for (const candidate of candidates) {
    const lower = candidate.toLowerCase();
    if (lower === needle) continue;
    if (lower.startsWith(needle)) startsWith.push(candidate);
    else if (lower.includes(needle)) contains.push(candidate);
  }
  return [...startsWith, ...contains].slice(0, limit);
}
