import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BUILTIN_REGISTRY } from "@augeron/core";
import { installBrowserStubs, removeBrowserStubs } from "./support/browser";
import { DEFAULT_PANES, PAD_RANGE, MAIN_RANGE, loadPanes, mainFromPointer, padFromPointer } from "../src/state/paneSizes";

beforeEach(() => installBrowserStubs());
afterEach(() => removeBrowserStubs());

describe("pinned commands", () => {
  it("names only commands that can run, with no duplicate ids", async () => {
    const { PINNED, pinnedLine } = await import("../src/state/pinnedCommands");
    const { isRunnableToken } = await import("../src/state/useWorkbenchStore");
    const ids = PINNED.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const pin of PINNED) {
      expect(isRunnableToken(pinnedLine(pin, { soundEnabled: false, light: false }))).toBe(true);
    }
    expect(ids).toEqual(expect.arrayContaining(["Doc.Open", "System.Export"]));
  });
});

describe("slash coverage", () => {
  it("every slash row expands to a command that can run", async () => {
    const { SLASH_TABLE, parseCommandLine } = await import("../src/state/slashCommands");
    for (const [name, row] of Object.entries(SLASH_TABLE)) {
      const sample = row.usage.replace(/^\/\w+\s?/, "");
      const result = parseCommandLine(`/${name} ${sample}`.trim());
      expect(result.kind, `/${name}`).toBe("run");
    }
  });
  it("covers every registry command except the ones that are web-only keys", async () => {
    const { SLASH_TABLE, parseCommandLine } = await import("../src/state/slashCommands");
    const reached = new Set<string>();
    for (const name of Object.keys(SLASH_TABLE)) reached.add(SLASH_TABLE[name]!.token);
    for (const name of ["audit", "ledger", "tighten", "undo", "redo", "find", "backlinks", "brief", "view", "help"]) {
      const r = parseCommandLine(`/${name} ${name === "find" ? "x" : name === "backlinks" ? "§1" : name === "view" ? "a" : ""}`.trim());
      if (r.kind === "run") reached.add(r.line.replace(/\(.*$/, ""));
    }
    const missing = [...BUILTIN_REGISTRY.keys()].filter((t) => !reached.has(t));
    expect(missing).toEqual([]);
  });
  it("validates arguments", async () => {
    const { parseCommandLine } = await import("../src/state/slashCommands");
    expect(parseCommandLine("/load rfc")).toMatchObject({ kind: "run", line: "Doc.Load(rfc)" });
    expect(parseCommandLine("/sound on")).toMatchObject({ line: "Audio.On" });
    expect(parseCommandLine("/level 2")).toMatchObject({ line: "View.Level(2)" });
    expect(parseCommandLine("/move 2.1")).toMatchObject({ line: "Outline.Move(§2.1)" });
    expect(parseCommandLine("/level x").kind).toBe("error");
    expect(parseCommandLine("/export now").kind).toBe("error");
    expect(parseCommandLine("/theme neon").kind).toBe("error");
  });
});

describe("pane sizes", () => {
  it("clamps pointer positions and restores saved sizes", () => {
    expect(mainFromPointer(0, 0, 1000)).toBe(MAIN_RANGE.min);
    expect(mainFromPointer(990, 0, 1000)).toBe(MAIN_RANGE.max);
    expect(mainFromPointer(500, 0, 1000)).toBe(50);
    expect(padFromPointer(0, 0, 800, 0)).toBe(PAD_RANGE.min);
    expect(loadPanes({ getItem: () => "garbage" })).toEqual(DEFAULT_PANES);
    expect(loadPanes({ getItem: () => JSON.stringify({ main: 99, pad: 50 }) })).toEqual({ main: MAIN_RANGE.max, pad: 50 });
    expect(loadPanes(undefined)).toEqual(DEFAULT_PANES);
  });
});
