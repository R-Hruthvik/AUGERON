import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { freshImport, installBrowserStubs, removeBrowserStubs } from "./support/browser";

type Slash = typeof import("../src/state/slashCommands");
type Store = typeof import("../src/state/useWorkbenchStore");

beforeEach(() => {
  installBrowserStubs();
});

afterEach(() => {
  removeBrowserStubs();
});

/** The slash parser and the store it reads its refusal text from, loaded together. */
async function load(): Promise<{ slash: Slash; store: Store }> {
  const store = await freshImport(() => import("../src/state/useWorkbenchStore"));
  const slash = await import("../src/state/slashCommands");
  return { slash, store };
}

describe("parseCommandLine", () => {
  it("returns empty for blank input", async () => {
    const { slash } = await load();
    expect(slash.parseCommandLine("   ")).toEqual({ kind: "empty" });
  });

  it("no longer knows /explain, and says so", async () => {
    const { slash } = await load();
    expect(slash.SLASH_NAMES).not.toContain("explain");
    expect(slash.parseCommandLine("/explain")).toEqual({
      kind: "error",
      message: "No command named /explain.",
      suggestions: expect.any(Array),
    });
  });

  it("maps /backlinks with a § address to Link.Back", async () => {
    const { slash } = await load();
    expect(slash.parseCommandLine("/backlinks §4.3a")).toEqual({
      kind: "run",
      line: "Link.Back(§4.3a)",
      expansion: "runs Link.Back(§4.3a)",
    });
  });

  it("adds the § sign to a bare /backlinks address", async () => {
    const { slash } = await load();
    expect(slash.parseCommandLine("/backlinks 2.1")).toMatchObject({ kind: "run", line: "Link.Back(§2.1)" });
  });

  it("rejects /backlinks with an address that is not valid", async () => {
    const { slash } = await load();
    expect(slash.parseCommandLine("/backlinks §x9")).toMatchObject({ kind: "error" });
  });

  it("maps the audit and view shorthands to their commands", async () => {
    const { slash } = await load();
    expect(slash.parseCommandLine("/audit")).toMatchObject({ kind: "run", line: "Spec.Audit" });
    expect(slash.parseCommandLine("/view u")).toMatchObject({ kind: "run", line: "View.Spec(u)" });
    expect(slash.parseCommandLine("/brief")).toMatchObject({ kind: "run", line: "View.Brief(2)" });
  });

  it("refuses a view letter outside a, h, f, u, r", async () => {
    const { slash } = await load();
    expect(slash.parseCommandLine("/view z")).toMatchObject({ kind: "error" });
  });

  it("suggests the nearest slash names for a misspelled name", async () => {
    const { slash } = await load();
    const result = slash.parseCommandLine("/aud");
    expect(result).toMatchObject({ kind: "error" });
    if (result.kind === "error") expect(result.suggestions).toContain("/audit");
  });

  it("refuses an AI.Config line that is not in the one-line form, without echoing the key", async () => {
    const { slash, store } = await load();
    const result = slash.parseCommandLine("AI.Config (sk-secret-4)");

    expect(result).toEqual({ kind: "error", message: store.AI_CONFIG_REFUSAL, suggestions: [] });
    expect(JSON.stringify(result)).not.toContain("sk-secret-4");
  });

  it("runs a well-formed AI.Config line and hides the key in its expansion", async () => {
    const { slash } = await load();
    const result = slash.parseCommandLine("AI.Config(sk-ab)cd)");

    expect(result.kind).toBe("run");
    if (result.kind === "run") {
      expect(result.expansion).toContain("key hidden");
      expect(result.expansion).not.toContain("sk-ab");
    }
  });

  it("runs a known Module.Action token as written", async () => {
    const { slash } = await load();
    expect(slash.parseCommandLine("Doc.Load(rfc)")).toMatchObject({ kind: "run", line: "Doc.Load(rfc)" });
  });

  it("suggests the slash name for a bare word that matches one", async () => {
    const { slash } = await load();
    expect(slash.parseCommandLine("help")).toMatchObject({ kind: "error", suggestions: ["/help"] });
  });
});
