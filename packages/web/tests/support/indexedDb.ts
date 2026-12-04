/**
 * A minimal IndexedDB stand-in for the workbench's idbStore. It supports one object store with get and put, open with
 * an upgrade, and the transaction callbacks the store reads. Requests complete on setImmediate, which the fake timers
 * leave alone. The records map is shared, so a test can seed it and read it back.
 */

type Handler = (() => void) | null;

export interface FakeIndexedDb {
  /** Stands in for the global indexedDB object. */
  readonly factory: unknown;
  /** Every stored record, by key. */
  readonly records: Map<string, string>;
}

export function createFakeIndexedDb(
  seed: Readonly<Record<string, string>> = {},
  options: { readonly failRead?: boolean } = {},
): FakeIndexedDb {
  const records = new Map<string, string>(Object.entries(seed));
  const stores = new Set<string>();
  let created = false;

  function database() {
    return {
      objectStoreNames: { contains: (name: string): boolean => stores.has(name) },
      createObjectStore: (name: string): void => {
        stores.add(name);
      },
      onversionchange: null as Handler,
      onclose: null as Handler,
      close: (): void => undefined,
      transaction: () => {
        const transaction = {
          oncomplete: null as Handler,
          onabort: null as Handler,
          error: null as unknown,
          objectStore: () => ({
            get(key: string) {
              const request: { result: unknown; onsuccess: Handler } = { result: records.get(key), onsuccess: null };
              if (options.failRead) {
                // The open worked, but this read aborts, as a damaged or refused read does in a real browser.
                setImmediate(() => {
                  transaction.error = new Error("read refused");
                  transaction.onabort?.();
                });
                return request;
              }
              setImmediate(() => request.onsuccess?.());
              return request;
            },
            put(value: string, key: string) {
              records.set(key, value);
              setImmediate(() => transaction.oncomplete?.());
            },
          }),
        };
        return transaction;
      },
    };
  }

  const factory = {
    open: () => {
      const request: { result: unknown; error: unknown; onsuccess: Handler; onerror: Handler; onupgradeneeded: Handler; onblocked: Handler } = {
        result: undefined,
        error: null,
        onsuccess: null,
        onerror: null,
        onupgradeneeded: null,
        onblocked: null,
      };
      setImmediate(() => {
        request.result = database();
        if (!created) {
          created = true;
          request.onupgradeneeded?.();
        }
        request.onsuccess?.();
      });
      return request;
    },
  };

  return { factory, records };
}
