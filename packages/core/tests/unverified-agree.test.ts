import { describe, it, expect } from "vitest";
import { BUILTIN_REGISTRY, createWorkbenchState, parseDocument, runLine } from "../src/index.js";

const SPEC = `# Cache

The cache reduces latency by 40%.

The service SHALL answer within 100 ms.
`;

/** UNVERIFIED_CLAIM count that Spec.Audit prints, one "[UNVERIFIED_CLAIM]" line per flag. */
async function auditCount(markdown: string): Promise<number> {
  const state = await runLine(createWorkbenchState(parseDocument(markdown)), "Spec.Audit", BUILTIN_REGISTRY);
  const body = state.log.at(-1)?.body ?? "";
  return body.split("\n").filter((line) => line.includes("[UNVERIFIED_CLAIM]")).length;
}

/** The count that Cite.Verify prints in its "Unverified claims: N." line. */
async function citeCount(markdown: string): Promise<number> {
  const state = await runLine(createWorkbenchState(parseDocument(markdown)), "Cite.Verify", BUILTIN_REGISTRY);
  const match = /Unverified claims: (\d+)\./.exec(state.log.at(-1)?.body ?? "");
  return Number(match?.[1]);
}

describe("UNVERIFIED_CLAIM counts agree between Spec.Audit and Cite.Verify", () => {
  it("reports the same count on a doc with one prose claim and one requirement number", async () => {
    const audit = await auditCount(SPEC);
    const cite = await citeCount(SPEC);
    expect(cite).toBe(audit);
    // The 40% prose claim counts. The requirement number (100 ms) does not.
    expect(audit).toBe(1);
  });
});
