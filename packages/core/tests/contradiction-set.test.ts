import { describe, it, expect } from "vitest";
import { parseDocument, flattenNodes, computeAuditFlags, applyFlags } from "../src/index.js";

// Core tsconfig has no DOM or Node lib, so the test declares the one logging global it prints with.
declare const console: { log(...args: unknown[]): void };

/**
 * Labelled sentence pairs for CONTRADICTION. Each pair uses its own subject so pairs do not cross-match.
 * Pair k places its left sentence in section 2k-1 and its right sentence in section 2k of one document.
 * `conflict: true` means the two sentences state incompatible values or polarity for the same thing.
 */
interface LabelledPair {
  readonly left: string;
  readonly right: string;
  readonly conflict: boolean;
}

const PAIRS: readonly LabelledPair[] = [
  // Positives: same subject, same modal and verb, different value. Bounds, units, and existing quantifier and modal cases.
  { left: "The API server SHALL retry a failed webhook at most 3 times.", right: "The API server SHALL retry a failed webhook at most 5 times.", conflict: true },
  { left: "The ledger SHALL answer read requests within 100 ms at p99.", right: "The ledger SHALL answer read requests within 250 ms at p99.", conflict: true },
  { left: "Session tokens MUST expire after 15 minutes.", right: "Session tokens MUST expire after 60 minutes.", conflict: true },
  { left: "The sync worker MUST wait at least 2 hours before a retry.", right: "The sync worker MUST wait at least 6 hours before a retry.", conflict: true },
  { left: "Uploaded avatars MUST NOT exceed 5 MB.", right: "Uploaded avatars MUST NOT exceed 8 MB.", conflict: true },
  { left: "The archive job SHALL complete within 90 minutes.", right: "The archive job SHALL complete within 3 hours.", conflict: true },
  { left: "The payments portal SHALL serve at least 99% of requests successfully.", right: "The payments portal SHALL serve at least 95% of requests successfully.", conflict: true },
  { left: "Audit logs MUST be kept for at least 90 days.", right: "Audit logs MUST be kept for at least 2 years.", conflict: true },
  { left: "The render step MUST finish within 1 s.", right: "The render step MUST finish within 500 ms.", conflict: true },
  { left: "The verifier MUST finish within 30 s after upload.", right: "The verifier MUST finish within 2 minutes after upload.", conflict: true },
  { left: "The checkout gateway MUST tolerate at most 3 errors per minute.", right: "The checkout gateway MUST tolerate at most 12 errors per minute.", conflict: true },
  { left: "The quota service SHALL reset counters no more than 4 times per day.", right: "The quota service SHALL reset counters no more than 9 times per day.", conflict: true },
  { left: "The build cache MUST expire after 12 hours.", right: "The build cache MUST expire after 3 days.", conflict: true },
  { left: "All admins MAY delete accounts.", right: "No admins MAY delete accounts.", conflict: true },
  { left: "The checkout API SHALL return a response in under 200 ms.", right: "The checkout API SHALL return a response in at least 500 ms.", conflict: true },
  { left: "The card vault MUST NOT retain card numbers after checkout.", right: "The card vault MUST retain card numbers after checkout.", conflict: true },
  { left: "The audit trail MUST NOT be deleted.", right: "The audit trail MUST be deleted.", conflict: true },

  // Negatives: different subjects, metrics, conditions, verbs, objects, compatible ranges, equal values, scoped clauses.
  { left: "The payment processor SHALL retry a failed charge at most 3 times.", right: "The email relay SHALL retry a failed message at most 5 times.", conflict: false },
  { left: "The search index SHALL refresh shards within 100 ms at p50.", right: "The search index SHALL refresh shards within 250 ms at p99.", conflict: false },
  { left: "The reindex job SHALL finish shard merges within 100 ms under peak load.", right: "The reindex job SHALL finish shard merges within 250 ms.", conflict: false },
  { left: "The batch job SHALL finish within 2 hours.", right: "The batch job SHALL finish after at least 30 minutes.", conflict: false },
  { left: "The preview step MUST finish within 1 s.", right: "The preview step MUST finish within 1000 ms.", conflict: false },
  { left: "The indexer SHALL flush pending writes within 100 ms.", right: "The indexer SHALL compact pending writes within 250 ms.", conflict: false },
  { left: "The mirror cluster SHALL replicate read traffic within 100 ms.", right: "The mirror cluster SHALL replicate write traffic within 250 ms.", conflict: false },
  { left: "The webhook dispatcher SHALL time out within 3 seconds.", right: "The webhook dispatcher SHALL time out within 3 seconds.", conflict: false },
  { left: "All guests MAY export drafts.", right: "No editors MAY export drafts.", conflict: false },
  { left: "The export queue SHALL hold at most 10 MB of jobs.", right: "The export queue SHALL hold at most 10 percent of jobs.", conflict: false },
  { left: "If the edge proxy is cold, the edge proxy SHALL warm entries within 100 ms.", right: "The edge proxy SHALL warm entries within 250 ms.", conflict: false },
  { left: "The mail relay SHALL deliver receipts within 2 s.", right: "The reporting service SHALL deliver invoices within 5 s.", conflict: false },
  { left: "The cache SHALL expire entries after 15 minutes.", right: "The session store SHALL expire entries after 60 minutes.", conflict: false },
  { left: "The journal SHALL flush pending reads within 100 ms.", right: "The journal SHALL flush pending commits within 250 ms.", conflict: false },
  { left: "Each shard MUST hold at most 3 GB.", right: "Each replica MUST hold at most 5 GB.", conflict: false },
  { left: "The metrics exporter SHALL scrape targets within 20 s at p95.", right: "The metrics exporter SHALL scrape targets within 20000 ms at p95.", conflict: false },
  { left: "The sweeper daemon SHALL retry a failed deletion at least 3 times.", right: "The sweeper daemon SHALL retry a failed deletion at most 5 times.", conflict: false },
];

/** Unordered pair key for two coordinates, so the same pair always has the same key. */
function keyOf(a: string, b: string): string {
  return [a, b].sort().join("|");
}

const LEFT = (index: number): string => `§${2 * index + 1}a`;
const RIGHT = (index: number): string => `§${2 * index + 2}a`;

const MARKDOWN = PAIRS.flatMap((pair, index) => [
  `# Section ${2 * index + 1}\n\n${pair.left}\n`,
  `# Section ${2 * index + 2}\n\n${pair.right}\n`,
]).join("\n");

const POSITIVE_KEYS = new Set(
  PAIRS.flatMap((pair, index) => (pair.conflict ? [keyOf(LEFT(index), RIGHT(index))] : [])),
);

/** Pairs of coordinates that carry a CONTRADICTION flag pointing at each other. */
function predictedKeys(): Set<string> {
  const tree = parseDocument(MARKDOWN);
  const audited = applyFlags(tree, computeAuditFlags(tree));
  const keys = new Set<string>();
  for (const node of flattenNodes(audited)) {
    for (const flag of node.flags) {
      if (flag.type === "CONTRADICTION" && flag.relatedCoordinate !== undefined) {
        keys.add(keyOf(node.coordinate, flag.relatedCoordinate));
      }
    }
  }
  return keys;
}

describe("CONTRADICTION labelled set", () => {
  it("has at least 15 conflicting and 15 compatible pairs", () => {
    const positives = PAIRS.filter((pair) => pair.conflict).length;
    expect(positives).toBeGreaterThanOrEqual(15);
    expect(PAIRS.length - positives).toBeGreaterThanOrEqual(15);
  });

  it("meets recall >= 0.8 and precision >= 0.9 on the labelled pairs", () => {
    const predicted = predictedKeys();
    const truePositives = [...predicted].filter((key) => POSITIVE_KEYS.has(key));
    const falsePositives = [...predicted].filter((key) => !POSITIVE_KEYS.has(key));
    const missed = [...POSITIVE_KEYS].filter((key) => !predicted.has(key));
    const precision = predicted.size === 0 ? 0 : truePositives.length / predicted.size;
    const recall = truePositives.length / POSITIVE_KEYS.size;

    console.log(
      `CONTRADICTION labelled set: precision ${precision.toFixed(3)} recall ${recall.toFixed(3)} ` +
        `(tp ${truePositives.length}, fp ${falsePositives.length}, fn ${missed.length}, ` +
        `positives ${POSITIVE_KEYS.size}, negatives ${PAIRS.length - POSITIVE_KEYS.size})`,
    );
    for (const key of [...missed].sort()) console.log(`  missed ${key}`);
    for (const key of [...falsePositives].sort()) console.log(`  false positive ${key}`);

    expect(recall).toBeGreaterThanOrEqual(0.8);
    expect(precision).toBeGreaterThanOrEqual(0.9);
  });
});
