import { describe, expect, it } from "vitest";
import { BUILTIN_REGISTRY, parseDocument, readCommand } from "../src/index.js";

const ctxFor = (md: string) => ({ tree: parseDocument(md) }) as Parameters<NonNullable<ReturnType<typeof readCommand>["handler"]>>[0];

describe("readCommand", () => {
  it("builds a read-only entry that logs the render text and keeps the tree", async () => {
    const entry = readCommand({ token: "Demo.Echo", scope: "Full Doc", description: "d" }, (_t, arg) => `hi ${arg ?? ""}`);
    const ctx = ctxFor("# A\n\nbody");
    const out = await entry.handler!(ctx, "x");
    expect(entry.mutatesTree).toBe(false);
    expect(out.logBody).toBe("hi x");
    expect(out.updatedTree).toBe(ctx.tree);
    expect(out.mutated).toBe(false);
  });
  it("turns a thrown Error into a command error", async () => {
    const entry = readCommand({ token: "Demo.Boom", scope: "Full Doc", description: "d" }, () => {
      throw new Error("nope");
    });
    const out = await entry.handler!(ctxFor("# A"), undefined);
    expect(out.error).toBe("nope");
  });
  it("registers Doc.Stats", async () => {
    const out = await BUILTIN_REGISTRY.get("Doc.Stats")!.handler!(ctxFor("# A\n\none two three"), undefined);
    expect(out.logBody).toBe("1 headings, 1 paragraphs, 4 words, 0 flags.");
  });
});
