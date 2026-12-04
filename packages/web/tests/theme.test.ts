import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { freshImport, installBrowserStubs, removeBrowserStubs, type BrowserStubs } from "./support/browser";

type Theme = typeof import("../src/theme");

const THEME_KEY = "augeron.theme";
const indexHtml = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const tokensCss = readFileSync(new URL("../src/styles/tokens.css", import.meta.url), "utf8");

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

/** The declarations of the block that starts with `header`, up to its closing brace at the start of a line. */
function blockOf(header: string): Map<string, string> {
  const start = tokensCss.indexOf(header);
  if (start < 0) throw new Error(`Block not found in tokens.css: ${header}`);
  const body = tokensCss.slice(start + header.length, tokensCss.indexOf("\n}", start));
  const withoutComments = body.replace(/\/\*[\s\S]*?\*\//g, "");
  const values = new Map<string, string>();
  for (const match of withoutComments.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
    values.set(match[1] ?? "", (match[2] ?? "").trim());
  }
  return values;
}

const HALLOWEEN = ':root[data-theme="halloween"] {';
const LIGHT = ':root,\n:root[data-theme="light"] {';
const DARK = ':root[data-theme="dark"] {';

/** WCAG relative luminance of a #RRGGBB colour. */
function luminance(hex: string): number {
  const channels = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255);
  const [r, g, b] = channels.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
}

/** WCAG contrast ratio between two #RRGGBB colours. */
function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((light ?? 0) + 0.05) / ((dark ?? 0) + 0.05);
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

describe("halloween palette in tokens.css", () => {
  const exact: Record<string, string> = {
    "--sheet": "#07060B",
    "--paper": "#100E17",
    "--grid": "#2A2438",
    "--graphite": "#F3EFE6",
    "--lead": "#A39BB5",
    "--ink": "#FF6B1A",
    "--redline": "#EF4444",
    "--brass": "#D9A441",
    "--scope": "#2EE59D",
  };

  it("holds the exact hex values from the design brief", () => {
    const values = blockOf(HALLOWEEN);
    for (const [name, hex] of Object.entries(exact)) {
      expect(values.get(name), name).toBe(hex);
    }
  });

  it("points the section sign gutter at brass", () => {
    expect(blockOf(HALLOWEEN).get("--coord")).toBe("var(--brass)");
  });

  it("keeps the light and dark surfaces as they were", () => {
    expect(blockOf(LIGHT).get("--sheet")).toBe("#eef1f3");
    expect(blockOf(LIGHT).get("--paper")).toBe("#f8fafb");
    expect(blockOf(DARK).get("--sheet")).toBe("#111820");
    expect(blockOf(DARK).get("--paper")).toBe("#17202a");
  });

  it("meets the contrast targets for every text pair", () => {
    const values = blockOf(HALLOWEEN);
    const hex = (name: string): string => {
      const value = values.get(name) ?? "";
      if (!/^#[0-9A-F]{6}$/i.test(value)) throw new Error(`${name} is not a hex colour: ${value}`);
      return value;
    };
    const paper = hex("--paper");

    expect(contrast(hex("--graphite"), paper)).toBeGreaterThanOrEqual(12);
    expect(contrast(hex("--lead"), paper)).toBeGreaterThanOrEqual(5.5);
    for (const name of ["--ink", "--redline", "--brass", "--scope", "--graphite", "--lead"]) {
      expect(contrast(hex(name), paper), `${name} on paper`).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrast(hex("--on-ink"), hex("--ink")), "on-ink on ink").toBeGreaterThanOrEqual(4.5);
  });
});
