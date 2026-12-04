// Candidate pairs for the optional NLI contradiction pass. The model only proposes pairs and scores them. The
// deterministic engine still owns every flag, so this module never changes a tree.
import type { DocumentTree, NliCandidatePair } from "../types.js";
import { bodySections } from "./sentences.js";
import { subjectStems } from "./contradiction.js";

/** The most pairs one NLI run scores. Pairs with more shared subject stems come first. */
export const NLI_MAX_PAIRS = 200;
/** A pair is reported when the model's contradiction probability is at least this value. */
export const NLI_CONTRADICTION_THRESHOLD = 0.8;
/** Two sentences pair only when they share at least this many topic stems. One shared word was too noisy. */
const NLI_MIN_SHARED_STEMS = 2;
/** Stems in more than this share of the requirement sentences are too common to pair on. */
const NLI_COMMON_STEM_SHARE = 0.85;
const SNIPPET_CHARS = 100;

/**
 * Requirement sentences (ones with an RFC 2119 keyword) from different nodes that share a subject stem. Pairs are
 * ordered by shared stems, most first, then by document order, and capped at NLI_MAX_PAIRS. With a `scope` (node
 * ids, as auditScope returns), a pair needs one sentence in it, so partners outside the selection still count, as in
 * Spec.Audit. The result depends only on the tree, so repeated calls return the same pairs.
 */
export function nliCandidatePairs(tree: DocumentTree, scope: ReadonlySet<string> | null = null): NliCandidatePair[] {
  const sentences = bodySections(tree)
    .flatMap((section) => section.sentences)
    .filter((sentence) => sentence.modals.length > 0);
  const allStems = sentences.map((sentence) => subjectStems(sentence.text));
  // A stem found in nearly every requirement sentence says nothing about the topic, so it does not pair sentences.
  // The limit is 85% of the sentences, and never below 2. When the limit removes every stem of a sentence (a
  // templated spec repeats the same words in each line), the sentence keeps its least frequent stems instead.
  const frequency = new Map<string, number>();
  for (const list of allStems) for (const stem of list) frequency.set(stem, (frequency.get(stem) ?? 0) + 1);
  const common = Math.max(2, Math.floor(sentences.length * NLI_COMMON_STEM_SHARE));
  const stems = allStems.map((list) => {
    const kept = list.filter((stem) => (frequency.get(stem) ?? 0) <= common);
    if (kept.length > 0 || list.length === 0) return new Set(kept);
    const rarest = Math.min(...list.map((stem) => frequency.get(stem) ?? 0));
    return new Set(list.filter((stem) => (frequency.get(stem) ?? 0) === rarest));
  });
  const inScope = (index: number): boolean =>
    scope === null || scope.has(tree.indexByCoord[sentences[index]?.coordinate ?? ""] ?? "");

  const ranked: { first: number; second: number; shared: number }[] = [];
  for (let first = 0; first < sentences.length; first += 1) {
    for (let second = first + 1; second < sentences.length; second += 1) {
      const a = sentences[first];
      const b = sentences[second];
      if (!a || !b || a.coordinate === b.coordinate || a.text === b.text) continue;
      if (scope !== null && !inScope(first) && !inScope(second)) continue;
      const stemsB = stems[second];
      const shared = [...(stems[first] ?? [])].filter((stem) => stemsB?.has(stem)).length;
      if (shared >= NLI_MIN_SHARED_STEMS) ranked.push({ first, second, shared });
    }
  }

  ranked.sort((x, y) => y.shared - x.shared || x.first - y.first || x.second - y.second);
  const pairs: NliCandidatePair[] = [];
  for (const { first, second } of ranked.slice(0, NLI_MAX_PAIRS)) {
    const a = sentences[first];
    const b = sentences[second];
    if (a && b) pairs.push({ premise: { coordinate: a.coordinate, text: a.text }, hypothesis: { coordinate: b.coordinate, text: b.text } });
  }
  return pairs;
}

function snippet(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > SNIPPET_CHARS ? `${flat.slice(0, SNIPPET_CHARS - 1)}…` : flat;
}

/**
 * The advisory log body for one NLI run. `scores[i]` is the contradiction probability of `pairs[i]`. Pairs at or
 * above NLI_CONTRADICTION_THRESHOLD are listed, highest score first, then by coordinates.
 */
export function renderNliReport(pairs: readonly NliCandidatePair[], scores: readonly number[]): string {
  const header = "Advisory. The model proposes these pairs. Spec.Audit flags and the document are unchanged.";
  const hits = pairs
    .map((pair, index) => ({ pair, score: scores[index] ?? Number.NaN }))
    .filter((hit) => Number.isFinite(hit.score) && hit.score >= NLI_CONTRADICTION_THRESHOLD);
  if (hits.length === 0) return `${header}\n\nNo likely contradictions among ${pairs.length} candidate pairs.`;
  hits.sort(
    (x, y) =>
      y.score - x.score ||
      (x.pair.premise.coordinate < y.pair.premise.coordinate ? -1 : x.pair.premise.coordinate > y.pair.premise.coordinate ? 1 : 0) ||
      (x.pair.hypothesis.coordinate < y.pair.hypothesis.coordinate ? -1 : x.pair.hypothesis.coordinate > y.pair.hypothesis.coordinate ? 1 : 0),
  );
  const rows = hits.map(
    ({ pair, score }) =>
      `${pair.premise.coordinate} <-> ${pair.hypothesis.coordinate}  ${score.toFixed(2)}  "${snippet(pair.premise.text)}" | "${snippet(pair.hypothesis.text)}"`,
  );
  const title = `Likely contradictions (score at least ${NLI_CONTRADICTION_THRESHOLD.toFixed(2)}): ${hits.length} of ${pairs.length} candidate pairs.`;
  return [header, "", title, ...rows].join("\n");
}
