// Raw IndexedDB access for the workbench payload. Every helper rejects when IndexedDB is missing or a
// request fails, so the caller chooses the fallback. Nothing here writes to the DOM or to the console.

const DB_NAME = "augeron";
const DB_VERSION = 1;
const STORE_NAME = "state";

let dbPromise: Promise<IDBDatabase> | undefined;
let persistRequested = false;
/** True while a blocked open request is still waiting. A new open waits for it, so blocked requests never pile up. */
let blockedOpenPending = false;

/** Clears the cached connection, but only when it is still `pending`. A newer connection is left alone. */
function forgetDatabase(pending: Promise<IDBDatabase>): void {
  if (dbPromise === pending) dbPromise = undefined;
}

function openDatabase(): Promise<IDBDatabase> {
  if (dbPromise !== undefined) return dbPromise;
  if (blockedOpenPending) {
    return Promise.reject(new Error("IndexedDB is blocked by another open copy of Augeron. Close the other tabs and reload."));
  }
  const pending: Promise<IDBDatabase> = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB is not available."));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    // Set when the open was blocked and rejected. A connection that opens later is closed, because nobody holds it.
    let abandoned = false;
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
    };
    request.onblocked = () => {
      abandoned = true;
      blockedOpenPending = true;
      forgetDatabase(pending);
      reject(new Error("IndexedDB is blocked by another open copy of Augeron. Close the other tabs and reload."));
    };
    request.onsuccess = () => {
      const db = request.result;
      blockedOpenPending = false;
      if (abandoned) {
        db.close();
        return;
      }
      // Another tab wants to upgrade or delete the database. Close this connection, so that tab is not blocked.
      db.onversionchange = () => {
        db.close();
        forgetDatabase(pending);
      };
      db.onclose = () => forgetDatabase(pending);
      resolve(db);
    };
    request.onerror = () => {
      blockedOpenPending = false;
      reject(request.error ?? new Error("IndexedDB could not open."));
    };
  });
  dbPromise = pending;
  // A failed open is not cached, so the next call tries again.
  pending.catch(() => forgetDatabase(pending));
  return pending;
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
