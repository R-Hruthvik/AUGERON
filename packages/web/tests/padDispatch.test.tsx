import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { freshImport, installBrowserStubs, removeBrowserStubs } from "./support/browser";

type Renderer = typeof import("../src/components/OberonTextRenderer");
type Scroll = typeof import("../src/components/scrollToCoord");

beforeEach(() => {
  installBrowserStubs();
});

afterEach(() => {
  removeBrowserStubs();
});

async function loadRenderer(): Promise<Renderer> {
  return freshImport(() => import("../src/components/OberonTextRenderer"));
}

function renderToken(renderer: Renderer, text: string, plainClickRuns: boolean): string {
  return renderToStaticMarkup(
    createElement(renderer.OberonTextRenderer, { text, idPrefix: "pad", plainClickRuns }),
  );
}

describe("System.Tool plain-click dispatch", () => {
  it("advertises a plain click on a pad command as a run, so the rendered pad dispatches it", async () => {
    const renderer = await loadRenderer();
    const html = renderToken(renderer, "Spec.Audit", true);

    expect(html).toContain("cmd-token");
    expect(html).toContain('data-tip="Click to run Spec.Audit"');
  });

  it("keeps the middle-click and Ctrl/Cmd-click wording when a plain click does not run", async () => {
    const renderer = await loadRenderer();
    const html = renderToken(renderer, "Spec.Audit", false);

    expect(html).toMatch(/data-tip="Middle-click or (Ctrl|Cmd)-click to run Spec\.Audit"/);
  });

  it("renders a pad line that is a command followed by a note as a live token with the note as text", async () => {
    const renderer = await loadRenderer();
    const html = renderToken(renderer, "Spec.Audit  flags contradictions", true);

    expect(html).toContain('data-cmd-id="pad-0"');
    expect(html).toContain(">Spec.Audit</button>");
    expect(html).toContain("flags contradictions");
  });
});

describe("scrollToCoord lookup", () => {
  it("returns -1 when the address is not on the sheet, and the position when it is", async () => {
    const scroll: Scroll = await freshImport(() => import("../src/components/scrollToCoord"));
    const items = [{ coord: "§1" }, { coord: "§1a" }, { coord: "§1.1" }];

    expect(scroll.indexOfCoord(items, "§9z")).toBe(-1);
    expect(scroll.indexOfCoord(items, "§1.1")).toBe(2);
  });
});
