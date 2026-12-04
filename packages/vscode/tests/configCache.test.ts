import { describe, expect, it, vi } from "vitest";
import { ConfigCache } from "../src/configCache.js";

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (error: Error) => void } {
  let resolve: (value: T) => void = () => undefined;
  let reject: (error: Error) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("ConfigCache", () => {
  it("starts every key in generation 0 and counts each invalidate", () => {
    const cache = new ConfigCache<string>();
    expect(cache.generationOf("/a")).toBe(0);
    cache.invalidate("/a");
    cache.invalidate("/a");
    expect(cache.generationOf("/a")).toBe(2);
    expect(cache.generationOf("/b")).toBe(0);
  });

  it("shares one load among callers of the same key", async () => {
    const cache = new ConfigCache<string>();
    const loader = vi.fn(() => Promise.resolve("config"));
    const first = cache.load("/a", loader);
    const second = cache.load("/a", loader);
    expect(second).toBe(first);
    expect(await first).toBe("config");
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it("does not let a load that started before a reload overwrite the newer one", async () => {
    const cache = new ConfigCache<string>();
    const old = deferred<string>();
    const oldLoad = cache.load("/a", () => old.promise);
    const oldGeneration = cache.generationOf("/a");

    cache.invalidate("/a");
    const newGeneration = cache.generationOf("/a");
    const newLoad = cache.load("/a", () => Promise.resolve("new"));

    old.resolve("old");
    expect(await oldLoad).toBe("old");
    expect(cache.isCurrent("/a", oldGeneration)).toBe(false);
    expect(cache.isCurrent("/a", newGeneration)).toBe(true);
    expect(await newLoad).toBe("new");

    const loader = vi.fn(() => Promise.resolve("again"));
    expect(await cache.load("/a", loader)).toBe("new");
    expect(loader).not.toHaveBeenCalled();
  });

  it("keeps an invalidated key separate from other keys", () => {
    const cache = new ConfigCache<string>();
    const generation = cache.generationOf("/a");
    cache.invalidate("/b");
    expect(cache.isCurrent("/a", generation)).toBe(true);
  });

  it("does not keep a failed load, so the next caller loads again", async () => {
    const cache = new ConfigCache<string>();
    await expect(cache.load("/a", () => Promise.reject(new Error("read failed")))).rejects.toThrow("read failed");
    expect(await cache.load("/a", () => Promise.resolve("ok"))).toBe("ok");
  });
});
