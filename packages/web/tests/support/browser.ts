import { vi } from "vitest";

/**
 * Test helpers for the workbench modules. There is no DOM test environment in this package, so the globals the store
 * reads (window with storage, and the absence of IndexedDB) are stubbed here before a module is imported.
 */

/** A Map-backed stand-in for Storage. It has the methods the workbench calls. */
export class MemoryStorage {
  private readonly items = new Map<string, string>();

  get length(): number {
    return this.items.size;
  }

  clear(): void {
    this.items.clear();
  }

  getItem(key: string): string | null {
    return this.items.get(key) ?? null;
  }

  key(index: number): string | null {
    return [...this.items.keys()][index] ?? null;
  }

  removeItem(key: string): void {
    this.items.delete(key);
  }

  setItem(key: string, value: string): void {
    this.items.set(key, value);
  }

  /** Every stored key and value as one JSON string, for "must not contain" checks. */
  dump(): string {
    return JSON.stringify(Object.fromEntries(this.items));
  }
}

export interface BrowserStubs {
  readonly local: MemoryStorage;
  readonly session: MemoryStorage;
}

/**
 * Installs the globals the workbench reads on import. Timers are faked for setTimeout and clearTimeout only, so the
 * debounced persistence runs only when a test calls flushPersist. IndexedDB is absent, which the store handles.
 */
export function installBrowserStubs(): BrowserStubs {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const local = new MemoryStorage();
  const session = new MemoryStorage();
  vi.stubGlobal("window", {
    localStorage: local,
    sessionStorage: session,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    getSelection: () => null,
  });
  vi.stubGlobal("indexedDB", undefined);
  return { local, session };
}

/** Removes every global stub and restores real timers. Call from afterEach. */
export function removeBrowserStubs(): void {
  vi.unstubAllGlobals();
  vi.useRealTimers();
}

/** Loads a fresh copy of a module graph, so each test starts from the startup state of the store. */
export async function freshImport<T>(load: () => Promise<T>): Promise<T> {
  vi.resetModules();
  return load();
}

/** Lets pending promise callbacks and stream reads finish. Uses setImmediate, which the fake timers leave alone. */
export async function settle(): Promise<void> {
  for (let i = 0; i < 50; i += 1) {
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
}

/** A chat-completions response whose only choice holds `content`. */
export function chatResponse(content: string): Response {
  return new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}
