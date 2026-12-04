import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { freshImport, installBrowserStubs, removeBrowserStubs } from "./support/browser";

type Renderer = typeof import("../src/components/OberonTextRenderer");

beforeEach(() => {
  installBrowserStubs();
});

afterEach(() => {
  removeBrowserStubs();
});

async function loadRenderer(): Promise<Renderer> {
  return freshImport(() => import("../src/components/OberonTextRenderer"));
}

/** Renders Oberon text the way the document track does, with markup on and commands live. */
function render(renderer: Renderer, text: string, commands = true): string {
  return renderToStaticMarkup(
    createElement(renderer.OberonTextRenderer, { text, idPrefix: "t", plainClickRuns: false, commands }),
  );
}

describe("OberonTextRenderer links", () => {
  it("renders a javascript: link as inert text with no href", async () => {
    const renderer = await loadRenderer();
    const html = render(renderer, "[click](javascript:alert(1))");

    expect(html).not.toContain("href=");
    expect(html).not.toMatch(/href="javascript/i);
    expect(html).toContain("md-link--inert");
    expect(html).toContain(">click<");
  });

  it("renders an https link with the full URL as its hover title", async () => {
    const renderer = await loadRenderer();
    const html = render(renderer, "[docs](https://example.com/guide)");

    expect(html).toContain('href="https://example.com/guide"');
    expect(html).toContain('title="https://example.com/guide"');
    expect(html).toContain('target="_blank"');
  });

  it("keeps one level of balanced parentheses in the link target", async () => {
    const renderer = await loadRenderer();
    const html = render(renderer, "[a](https://a.com/(x))");

    expect(html).toContain('href="https://a.com/(x)"');
    expect(html).toContain('title="https://a.com/(x)"');
    expect(html).toContain(">a</a>");
  });

  it("escapes raw HTML in the text", async () => {
    const renderer = await loadRenderer();
    const html = render(renderer, "<img src=x onerror=alert(1)>");

    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img");
  });
});

describe("OberonTextRenderer AI.Config tokens (W-SEC-1)", () => {
  it("makes a whole-line AI.Config() token live, so a pad line can clear the key", async () => {
    const renderer = await loadRenderer();
    const html = render(renderer, "AI.Config()");

    expect(html).toContain("cmd-token");
  });

  it("does not make a truncated key token live, because it would run a shortened key", async () => {
    const renderer = await loadRenderer();
    const html = render(renderer, "AI.Config(sk-AB)CD-SECRET)");

    expect(html).not.toContain("cmd-token");
  });
});

describe("OberonTextRenderer commands", () => {
  it("makes a registered command a live token", async () => {
    const renderer = await loadRenderer();
    const html = render(renderer, "Run Spec.Audit now");

    expect(html).toContain('data-cmd-id="t-0"');
    expect(html).toContain("cmd-token");
  });

  it("renders command text as plain text when commands are off, as AI.Review does", async () => {
    const renderer = await loadRenderer();
    const html = render(renderer, "Run Spec.Audit now", false);

    expect(html).not.toContain("cmd-token");
    expect(html).toContain("Spec.Audit");
  });
});
