import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { freshImport, installBrowserStubs, removeBrowserStubs, type BrowserStubs } from "./support/browser";

type Theme = typeof import("../src/theme");

const THEME_KEY = "augeron.theme";
const indexHtml = readFileSync(new URL("../index.html", import.meta.url), "utf8");

let stubs: BrowserStubs;

beforeEach(() => {
  stubs = installBrowserStubs();
});

afterEach(() => {
  removeBrowserStubs();
});

async function loadTheme(): Promise<Theme> {
  return freshImport(() => import("../src/theme"));
}

describe("default theme", () => {
  it("is halloween when nothing is saved", async () => {
    expect(stubs.local.getItem(THEME_KEY)).toBeNull();
    expect((await loadTheme()).savedTheme()).toBe("halloween");
  });

  it("returns light when light is saved", async () => {
    stubs.local.setItem(THEME_KEY, "light");
    expect((await loadTheme()).savedTheme()).toBe("light");
  });

  it("returns dark when dark is saved", async () => {
    stubs.local.setItem(THEME_KEY, "dark");
    expect((await loadTheme()).savedTheme()).toBe("dark");
  });

  it("falls back to halloween for an invalid saved value", async () => {
    stubs.local.setItem(THEME_KEY, "amber-phosphor");
    expect((await loadTheme()).savedTheme()).toBe("halloween");
  });

  it("falls back to halloween when storage cannot be read", async () => {
    vi.stubGlobal("window", {
      localStorage: {
        getItem: () => {
          throw new Error("blocked");
        },
      },
    });
    expect((await loadTheme()).savedTheme()).toBe("halloween");
  });
});

describe("inline theme script in index.html", () => {
  const script = /<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/.exec(indexHtml)?.[1] ?? "";

  it("has a CSP sha256 that matches the inline script text", () => {
    const hash = createHash("sha256").update(script, "utf8").digest("base64");
    const policy = /Content-Security-Policy" content="([^"]*)"/.exec(indexHtml)?.[1] ?? "";
    expect(script.length).toBeGreaterThan(0);
    expect(policy).toContain(`'sha256-${hash}'`);
  });

  it("defaults to halloween and keeps light and dark", () => {
    expect(script).toContain('t === "light" || t === "dark" ? t : "halloween"');
    expect(script).toContain('dataset.theme = "halloween"');
  });

  it("adds no unsafe-inline to the policy", () => {
    expect(indexHtml).not.toContain("unsafe-inline");
  });
});
