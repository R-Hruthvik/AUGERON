import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { freshImport, installBrowserStubs, removeBrowserStubs, settle } from "./support/browser";

/**
 * Controls what the NLI scorer does in these tests. "hang" never settles, which is the model call that used to hold the
 * AI.Nli guard forever. "settle" answers at once with an advisory reason, so no model is loaded.
 */
const nli = vi.hoisted(() => ({ mode: "hang" as "hang" | "settle" }));

// The seam: scoreNliPairs is replaced for this file only. Everything else in the adapter keeps its real code.
vi.mock("../src/adapters/optionalLlmAdapter", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/adapters/optionalLlmAdapter")>();
  return {
    ...actual,
    scoreNliPairs: (): Promise<{ ok: false; reason: string }> => {
      if (nli.mode === "hang") return new Promise<never>(() => undefined);
      return Promise.resolve({ ok: false, reason: "Offline. Test stub." });
    },
  };
});

type Store = typeof import("../src/state/useWorkbenchStore");

beforeEach(() => {
  installBrowserStubs();
  nli.mode = "hang";
});

afterEach(() => {
  removeBrowserStubs();
});

async function loadStore(): Promise<Store> {
  return freshImport(() => import("../src/state/useWorkbenchStore"));
}

describe("runWithTimeout", () => {
  it("rejects with the timeout message when the task never settles", async () => {
    const { runWithTimeout } = await loadStore();
    const never = new Promise<never>(() => undefined);

    const pending = runWithTimeout(() => never, 1_000, "slow task");
    const assertion = expect(pending).rejects.toThrow("slow task");
    await vi.advanceTimersByTimeAsync(1_000);

    await assertion;
  });

  it("uses a default message that names the timeout", async () => {
    const { runWithTimeout } = await loadStore();
    const never = new Promise<never>(() => undefined);

    const pending = runWithTimeout(() => never, 250);
    const assertion = expect(pending).rejects.toThrow("Timed out after 250 ms.");
    await vi.advanceTimersByTimeAsync(250);

    await assertion;
  });

  it("resolves with the task value and clears its timer", async () => {
    const { runWithTimeout } = await loadStore();

    const value = await runWithTimeout(async () => 42, 1_000);

    expect(value).toBe(42);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("rejects with the task's own error and clears its timer", async () => {
    const { runWithTimeout } = await loadStore();

    await expect(runWithTimeout(async () => Promise.reject(new Error("boom")), 1_000)).rejects.toThrow("boom");

    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("AI.Nli guard", () => {
  it("releases the guard after NLI_TIMEOUT_MS, so a later AI.Nli is accepted", async () => {
    const store = await loadStore();

    await store.dispatchLine("AI.Nli");
    await settle();
    expect(store.getState().wb.log.at(-1)?.error).toBeUndefined();

    await vi.advanceTimersByTimeAsync(store.NLI_TIMEOUT_MS);
    await settle();

    const timedOut = store.getState().wb.log.at(-1);
    expect(timedOut?.title).toBe("AI.Nli");
    expect(timedOut?.error).toContain("timed out");

    nli.mode = "settle";
    await store.dispatchLine("AI.Nli");
    await settle();

    const next = store.getState().wb.log.at(-1);
    expect(next?.error).toBeUndefined();
    expect(next?.body).toBe("Advisory note. Offline. Test stub.");
    expect(store.getState().wb.log.some((entry) => entry.error?.includes("already running"))).toBe(false);
  });

  it("refuses a second AI.Nli while the first run is still in flight", async () => {
    const store = await loadStore();

    await store.dispatchLine("AI.Nli");
    await settle();
    await store.dispatchLine("AI.Nli");
    await settle();

    expect(store.getState().wb.log.at(-1)?.error).toBe("AI.Nli is already running. Wait for the current run.");
  });
});
