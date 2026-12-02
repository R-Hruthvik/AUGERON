import type { DocNode, FlagType } from "../types.js";
import { claimOf } from "../ast/classifier.js";
import { proseForAudit } from "../ast/markdown.js";
import { hasConflictTerm } from "./contradiction.js";
import { isRequirementSentence, mixedCaseMessagesIn, smellMessagesIn, undefinedAcronymIn } from "./smells.js";
import { vagueTermsIn } from "./vague.js";

/** True when one sentence is the reason for a flag of the given type on its node. */
export function sentenceMatches(
  sentence: string,
  type: FlagType,
  node: DocNode,
  related: ReadonlySet<string>,
): boolean {
  switch (type) {
    case "CONTRADICTION":
      return hasConflictTerm(sentence);
    case "BROKEN_REF":
      return [...related].some((ref) => sentence.includes(ref)) || /\[[^\]]+\]/.test(sentence);
    case "UNVERIFIED_CLAIM":
      return (
        claimOf(sentence) !== null &&
        node.citations.length === 0 &&
        !(claimOf(sentence)?.kind === "numeric" && isRequirementSentence(sentence))
      );
    case "AMBIGUOUS_TERM":
      // A vague term counts only in a requirement sentence, the same gate audit.ts uses to raise the flag.
      return isRequirementSentence(sentence) && vagueTermsIn(sentence).length > 0;
    case "REQUIREMENT_SMELL":
      // A node with a BCP 14 flag has a mixed-case keyword in one of its sentences, so that sentence is the reason.
      // An R37 flag names an acronym, and the modal sentence that uses it is the reason.
      return (
        smellMessagesIn(proseForAudit(sentence)).length > 0 ||
        mixedCaseMessagesIn(proseForAudit(sentence)).length > 0 ||
        undefinedAcronymIn(sentence, node.flags)
      );
  }
}
