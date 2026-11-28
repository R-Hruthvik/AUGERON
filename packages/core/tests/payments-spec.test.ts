import { describe, it, expect } from "vitest";
import { parseDocument, flattenNodes, computeAuditFlags, applyFlags } from "../src/index.js";
import type { NodeFlag } from "../src/types.js";
import { PAYMENTS_SPEC } from "./fixtures/payments-spec.js";

function flagsOfType(type: NodeFlag["type"]): { coordinate: string; flag: NodeFlag }[] {
  const tree = parseDocument(PAYMENTS_SPEC);
  const audited = applyFlags(tree, computeAuditFlags(tree));
  return flattenNodes(audited).flatMap((node) =>
    node.flags.filter((flag) => flag.type === type).map((flag) => ({ coordinate: node.coordinate, flag })),
  );
}

describe("payments spec (fixture with planted defects)", () => {
  it("reports CONTRADICTION on the same-paragraph pair, the retention pair, and the encryption pair, and nowhere else", () => {
    const coordinates = [...new Set(flagsOfType("CONTRADICTION").map((item) => item.coordinate))].sort();
    expect(coordinates).toEqual(["§1.2a", "§1.3a", "§1.3b", "§1.3c", "§1.3d"]);
    expect(coordinates).not.toContain("§1.4a");
  });

  it("reports BROKEN_REF only on §1.2b, pointing at §2.4", () => {
    const broken = flagsOfType("BROKEN_REF");
    expect(broken.map((item) => item.coordinate)).toEqual(["§1.2b"]);
    expect(broken[0]?.flag.relatedCoordinate).toBe("§2.4");
  });

  it("names the other coordinate on each contradiction, and §1.2a names itself", () => {
    const pairs = flagsOfType("CONTRADICTION")
      .map((item) => `${item.coordinate} -> ${item.flag.relatedCoordinate ?? ""}`)
      .sort();
    expect(pairs).toEqual(
      [
        "§1.2a -> §1.2a",
        "§1.2a -> §1.2a",
        "§1.3a -> §1.3b",
        "§1.3b -> §1.3a",
        "§1.3c -> §1.3d",
        "§1.3d -> §1.3c",
      ].sort(),
    );
  });
});
