// Raw IndexedDB access for the workbench payload. Every helper rejects when IndexedDB is missing or a
// request fails, so the caller chooses the fallback. Nothing here writes to the DOM or to the console.

const DB_NAME = "augeron";
const DB_VERSION = 1;
const STORE_NAME = "state";

let dbPromise: Promise<IDBDatabase> | undefined;
let persistRequested = false;

function openDatabase(): Promise<IDBDatabase> {
  if (dbPromise === undefined) {
    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      if (typeof indexedDB === "undefined") {
        reject(new Error("IndexedDB is not available."));
        return;
      }
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error("IndexedDB could not open."));
    });
    // A failed open is not cached, so the next call tries again.
    dbPromise.catch(() => {
      dbPromise = undefined;
    });
  }
  return dbPromise;
}

/** Asks the browser to exempt this origin from eviction. Called once, after the first successful write. The answer is ignored. */
function requestPersistentStorage(): void {
  if (persistRequested) return;
  persistRequested = true;
  void Promise.resolve()
    .then(() => navigator.storage?.persist?.())
    .catch(() => undefined);
}

/** Reads the string stored under `key`. Resolves to null when nothing is stored there. */
export async function idbGet(key: string): Promise<string | null> {
  const db = await openDatabase();
  return new Promise<string | null>((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, "readonly");
    const request = transaction.objectStore(STORE_NAME).get(key);
    request.onsuccess = () => {
      const value: unknown = request.result;
      resolve(typeof value === "string" ? value : null);
    };
    transaction.onabort = () => reject(transaction.error ?? new Error("IndexedDB read was aborted."));
  });
}

/** Stores `value` under `key`, replacing any earlier value. Resolves once the transaction has committed. */
export async function idbSet(key: string, value: string): Promise<void> {
  const db = await openDatabase();
  return new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, "readwrite");
    transaction.objectStore(STORE_NAME).put(value, key);
    transaction.oncomplete = () => {
      requestPersistentStorage();
      resolve();
    };
    transaction.onabort = () => reject(transaction.error ?? new Error("IndexedDB write was aborted."));
  });
}
