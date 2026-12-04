import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { serializeTree } from "@augeron/core";
import { chatResponse, freshImport, installBrowserStubs, removeBrowserStubs, settle, type BrowserStubs } from "./support/browser";

type Store = typeof import("../src/state/useWorkbenchStore");
type Adapter = typeof import("../src/adapters/optionalLlmAdapter");

let stubs: BrowserStubs;

beforeEach(() => {
  stubs = installBrowserStubs();
});

afterEach(() => {
  removeBrowserStubs();
});

/** The store and the adapter from one module graph, so the store's key setter is the adapter the test reads. */
async function load(): Promise<{ store: Store; adapter: Adapter }> {
  const store = await freshImport(() => import("../src/state/useWorkbenchStore"));
  const adapter = await import("../src/adapters/optionalLlmAdapter");
  return { store, adapter };
}

describe("AI.Config key handling", () => {
  it("keeps a key that contains a closing parenthesis", async () => {
    const { store, adapter } = await load();
    let authorization = "";
    vi.stubGlobal("fetch", async (_url: string, init?: RequestInit) => {
      authorization = (init?.headers as Record<string, string>).Authorization ?? "";
      return chatResponse("Check the retention wording.");
    });

    await store.dispatchLine("AI.Config(sk-ab)cd)");
    const result = await adapter.reviewAudit("# Spec\n", "report");

    expect(result.ok).toBe(true);
    expect(authorization).toBe("Bearer sk-ab)cd");
  });

  it("refuses mistyped AI.Config lines without logging or persisting the key", async () => {
    const { store } = await load();

    await store.dispatchLine("AI.Config (sk-secret-1)");
    await store.dispatchLine("ai.config(sk-secret-2");
    await store.dispatchLine("Spec.Audit -> AI.Config(sk-secret-3)");

    const log = store.getState().wb.log;
    expect(JSON.stringify(log)).not.toContain("sk-secret");
    expect(log.filter((entry) => entry.error === store.AI_CONFIG_REFUSAL)).toHaveLength(3);

    store.flushPersist();
    expect(stubs.local.dump()).not.toContain("sk-secret");
  });

  it("clears the typed key from the pad after the command runs", async () => {
    const { store } = await load();
    store.setToolText("# Keys\nAI.Config(sk-pad-9)\nSpec.Audit");

    await store.dispatchLine("AI.Config(sk-pad-9)");

    expect(store.getState().toolText).toBe("# Keys\nAI.Config()\nSpec.Audit");
    expect(JSON.stringify(store.getState().wb.log)).not.toContain("sk-pad-9");
  });

  it("redacts a key left in the pad when the payload is saved", async () => {
    const { store } = await load();
    store.setToolText("AI.Config(sk-saved-5)");

    store.flushPersist();

    expect(stubs.local.dump()).not.toContain("sk-saved-5");
    expect(stubs.local.dump()).toContain("AI.Config()");
  });

  it("keeps a configured key out of the log body", async () => {
    const { store, adapter } = await load();

    await store.dispatchLine("AI.Config(sk-log-7)");

    expect(adapter.isLlmConfigured()).toBe(true);
    expect(JSON.stringify(store.getState().wb.log)).not.toContain("sk-log-7");
  });

  it("drops an AI review that arrives after the document changed", async () => {
    const { store } = await load();
    let release: ((response: Response) => void) | undefined;
    vi.stubGlobal("fetch", () => new Promise<Response>((resolve) => { release = resolve; }));

    await store.dispatchLine("AI.Config(sk-stale-1)");
    await store.dispatchLine("Spec.Audit");
    await store.dispatchLine("Doc.Load(brief)");
    release?.(chatResponse("Check the cache TTL."));
    await settle();

    expect(store.getState().wb.log.some((entry) => entry.title === "AI.Review")).toBe(false);
  });

  it("keeps an AI review when the document did not change", async () => {
    const { store } = await load();
    let release: ((response: Response) => void) | undefined;
    vi.stubGlobal("fetch", () => new Promise<Response>((resolve) => { release = resolve; }));

    await store.dispatchLine("AI.Config(sk-fresh-1)");
    await store.dispatchLine("Spec.Audit");
    release?.(chatResponse("Check the cache TTL."));
    await settle();

    const review = store.getState().wb.log.find((entry) => entry.title === "AI.Review");
    expect(review?.body).toContain("Check the cache TTL.");
    expect(review?.body).toContain("Sent ");
    expect(review?.body).toContain("chars to api.openai.com");
  });

  it("does not change the document text when an AI review is added", async () => {
    const { store } = await load();
    vi.stubGlobal("fetch", async () => chatResponse("A note."));
    await store.dispatchLine("AI.Config(sk-text-2)");
    const before = serializeTree(store.getState().wb.history.present);

    await store.dispatchLine("Spec.Audit");
    await settle();

    expect(serializeTree(store.getState().wb.history.present)).toBe(before);
  });

  it("drops an AI review when an undo returns the same text before the model answers", async () => {
    const { store } = await load();
    let release: ((response: Response) => void) | undefined;
    vi.stubGlobal("fetch", () => new Promise<Response>((resolve) => { release = resolve; }));

    await store.dispatchLine("AI.Config(sk-undo-8)");
    await store.dispatchLine("Spec.Audit");
    await store.dispatchLine("Doc.InjectFlaw");
    await store.dispatchLine("System.Undo");
    release?.(chatResponse("Check the cache TTL."));
    await settle();

    expect(store.getState().wb.log.some((entry) => entry.title === "AI.Review")).toBe(false);
  });

  it("keeps an AI review when only a view changed before the model answered", async () => {
    const { store } = await load();
    let release: ((response: Response) => void) | undefined;
    vi.stubGlobal("fetch", () => new Promise<Response>((resolve) => { release = resolve; }));

    await store.dispatchLine("AI.Config(sk-view-3)");
    await store.dispatchLine("Spec.Audit");
    await store.dispatchLine("View.Spec(u)");
    release?.(chatResponse("Check the cache TTL."));
    await settle();

    expect(store.getState().wb.log.some((entry) => entry.title === "AI.Review")).toBe(true);
  });

  it("keeps a key typed into the pad out of Tool.Check output", async () => {
    const { store } = await load();
    store.setToolText("Spec.Audit\nAI.Config(sk-check-4)\nTool.Check");

    await store.dispatchLine("Tool.Check");

    const log = JSON.stringify(store.getState().wb.log);
    expect(log).not.toContain("sk-check-4");
    expect(log).toContain("Line 2: AI.Config()");
  });
});
