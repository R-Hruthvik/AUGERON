/**
 * A cache of one shared load per key, with a generation counter per key. `invalidate` starts a new generation. A caller
 * that captured an older generation before it awaited a load must check `isCurrent` before it applies the result, so a
 * load that started before a reload cannot overwrite the newer one. Pure: it has no timers and no I/O.
 */
export class ConfigCache<T> {
  private readonly generations = new Map<string, number>();
  private readonly loads = new Map<string, Promise<T>>();

  /** The generation of a key. A key that was never invalidated is in generation 0. */
  generationOf(key: string): number {
    return this.generations.get(key) ?? 0;
  }

  /** True when no `invalidate` has happened for the key since `generation` was captured. */
  isCurrent(key: string, generation: number): boolean {
    return this.generationOf(key) === generation;
  }

  /** Returns the shared load for the key, or starts `loader` if there is none. A failed load is not kept. */
  load(key: string, loader: () => Promise<T>): Promise<T> {
    const cached = this.loads.get(key);
    if (cached !== undefined) return cached;
    const pending = loader();
    this.loads.set(key, pending);
    pending.catch(() => {
      if (this.loads.get(key) === pending) this.loads.delete(key);
    });
    return pending;
  }

  /** Starts a new generation for the key and drops its load. Loads that are still in flight become stale. */
  invalidate(key: string): void {
    this.generations.set(key, this.generationOf(key) + 1);
    this.loads.delete(key);
  }
}
