import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { installBrowserStubs, removeBrowserStubs } from "./support/browser";

type Suggestions = typeof import("../src/state/commandSuggestions");

beforeEach(() => {
  installBrowserStubs();
});

afterEach(() => {
  removeBrowserStubs();
});

/** Loads the suggestion module with the stubs in place. Its slash names come from the parser module. */
async function load(): Promise<Suggestions> {
  return import("../src/state/commandSuggestions");
}

describe("suggestCommands", () => {
  it("gives nothing for empty text, text with an argument, or a pipeline", async () => {
    const { suggestCommands } = await load();
    expect(suggestCommands("")).toEqual([]);
    expect(suggestCommands("   ")).toEqual([]);
    expect(suggestCommands("View.Spec(u)")).toEqual([]);
    expect(suggestCommands("/view u")).toEqual([]);
    expect(suggestCommands("Spec.Audit -> View.Spec(u)")).toEqual([]);
  });

  it("offers the registry's Module.Action tokens and the slash names from core", async () => {
    const { suggestCommands, commandCandidates } = await load();
    const candidates = commandCandidates();
    expect(candidates).toContain("Spec.Audit");
    expect(candidates).toContain("/audit");
    expect(suggestCommands("Spec.Au")).toEqual(["Spec.Audit"]);
  });

  it("lists names that start with the text before names that only contain it", async () => {
    const { suggestCommands } = await load();
    const result = suggestCommands("spec");
    const startsWith = (name: string): boolean => name.toLowerCase().startsWith("spec");
    const prefixCount = result.filter(startsWith).length;
    expect(prefixCount).toBeGreaterThan(0);
    expect(result.slice(0, prefixCount).every(startsWith)).toBe(true);
    expect(result.slice(prefixCount).some(startsWith)).toBe(false);
    expect(result.indexOf("View.Spec")).toBeGreaterThanOrEqual(prefixCount);
  });

  it("matches without regard to case", async () => {
    const { suggestCommands } = await load();
    expect(suggestCommands("SPEC.AU")).toEqual(["Spec.Audit"]);
    expect(suggestCommands("/AUD")).toEqual(["/audit"]);
  });

  it("shows at most five names", async () => {
    const { suggestCommands } = await load();
    expect(suggestCommands("/")).toHaveLength(5);
    expect(suggestCommands("e", 5).length).toBeLessThanOrEqual(5);
    expect(suggestCommands("a", 2)).toHaveLength(2);
  });

  it("leaves out a name that already equals the text", async () => {
    const { suggestCommands } = await load();
    expect(suggestCommands("Spec.Audit")).not.toContain("Spec.Audit");
    expect(suggestCommands("/audit")).not.toContain("/audit");
  });

  it("takes its candidates from the list it is given, so a pure test can fix them", async () => {
    const { suggestCommands } = await load();
    const candidates = ["Doc.Load", "Doc.InjectFlaw", "View.Spec", "/brief"];
    expect(suggestCommands("doc", 5, candidates)).toEqual(["Doc.Load", "Doc.InjectFlaw"]);
    expect(suggestCommands("sp", 5, candidates)).toEqual(["View.Spec"]);
  });
});
