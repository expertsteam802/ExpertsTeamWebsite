/**
 * Browser persistence primitives for the DevStudio Kilo runtime port.
 *
 * This module deliberately stores runtime state only. Provider credentials,
 * environment variables, OAuth tokens and Kilo secret-bearing config must use
 * a separate credential boundary and must never be written here.
 *
 * IndexedDB is a local recovery store, not a replacement for GitHub as the
 * durable source of project files.
 */

const DB_NAME = "expertsteam-devstudio-kilo";
const DB_VERSION = 1;
const RECORDS = "records";
const ALLOWED_NAMESPACES = new Set([
  "sessions",
  "messages",
  "todos",
  "permissions",
  "agent-state",
]);

export type KiloBrowserNamespace =
  | "sessions"
  | "messages"
  | "todos"
  | "permissions"
  | "agent-state";

export interface KiloBrowserRecord<T = unknown> {
  id: string;
  namespace: KiloBrowserNamespace;
  projectId: string;
  value: T;
  updatedAt: number;
}

export interface KiloBrowserStorage {
  get<T>(namespace: KiloBrowserNamespace, projectId: string, id: string): Promise<T | null>;
  put<T>(namespace: KiloBrowserNamespace, projectId: string, id: string, value: T): Promise<void>;
  delete(namespace: KiloBrowserNamespace, projectId: string, id: string): Promise<void>;
  list<T>(namespace: KiloBrowserNamespace, projectId: string): Promise<Array<{ id: string; value: T; updatedAt: number }>>;
  clearProject(namespace: KiloBrowserNamespace, projectId: string): Promise<void>;
}

function assertNamespace(namespace: string): asserts namespace is KiloBrowserNamespace {
  if (!ALLOWED_NAMESPACES.has(namespace)) {
    throw new Error(`Unsupported Kilo browser-storage namespace: ${namespace}`);
  }
}

function recordKey(namespace: KiloBrowserNamespace, projectId: string, id: string) {
  return [namespace, projectId, id].join(":");
}

function openDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(new Error("IndexedDB is unavailable in this browser context."));
  }

  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(RECORDS)) {
        const store = database.createObjectStore(RECORDS, { keyPath: "id" });
        store.createIndex("namespace-project", ["namespace", "projectId"], { unique: false });
      }
    };

    request.onsuccess = () => {
      const database = request.result;
      database.onversionchange = () => database.close();
      resolve(database);
    };
    request.onerror = () => reject(request.error ?? new Error("Could not open Kilo browser storage."));
    request.onblocked = () => reject(new Error("Kilo browser storage upgrade is blocked by another open tab."));
  });
}

function runRequest<T>(
  mode: IDBTransactionMode,
  operation: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return openDatabase().then((database) => new Promise<T>((resolve, reject) => {
    let request: IDBRequest<T>;
    let result: T;
    try {
      const transaction = database.transaction(RECORDS, mode);
      request = operation(transaction.objectStore(RECORDS));
      request.onsuccess = () => { result = request.result; };
      request.onerror = () => transaction.abort();
      transaction.oncomplete = () => resolve(result);
      transaction.onerror = () => reject(transaction.error ?? new Error("Kilo browser storage transaction failed."));
      transaction.onabort = () => reject(transaction.error ?? request.error ?? new Error("Kilo browser storage transaction aborted."));
    } catch (error) {
      reject(error);
    }
  }).finally(() => database.close()));
}

export const kiloBrowserStorage: KiloBrowserStorage = {
  async get<T>(namespace, projectId, id) {
    assertNamespace(namespace);
    const record = await runRequest<KiloBrowserRecord<T> | undefined>("readonly", (store) =>
      store.get(recordKey(namespace, projectId, id)),
    );
    return record?.value ?? null;
  },

  async put<T>(namespace, projectId, id, value) {
    assertNamespace(namespace);
    if (!projectId.trim() || !id.trim()) throw new Error("Project and record IDs are required.");
    await runRequest<IDBValidKey>("readwrite", (store) => store.put({
      id: recordKey(namespace, projectId, id),
      namespace,
      projectId,
      value,
      updatedAt: Date.now(),
    } satisfies KiloBrowserRecord<T>));
    if (typeof navigator !== "undefined" && navigator.storage?.persist) {
      void navigator.storage.persist().catch(() => false);
    }
  },

  async delete(namespace, projectId, id) {
    assertNamespace(namespace);
    await runRequest<undefined>("readwrite", (store) => store.delete(recordKey(namespace, projectId, id)));
  },

  async list<T>(namespace, projectId) {
    assertNamespace(namespace);
    const records = await runRequest<KiloBrowserRecord<T>[]>("readonly", (store) =>
      store.index("namespace-project").getAll([namespace, projectId]),
    );
    return records
      .map(({ id, value, updatedAt }) => ({
        id: id.slice(namespace.length + projectId.length + 2),
        value,
        updatedAt,
      }))
      .sort((a, b) => a.updatedAt - b.updatedAt);
  },

  async clearProject(namespace, projectId) {
    assertNamespace(namespace);
    await openDatabase().then((database) => new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(RECORDS, "readwrite");
      const index = transaction.objectStore(RECORDS).index("namespace-project");
      const request = index.openKeyCursor(IDBKeyRange.only([namespace, projectId]));
      request.onsuccess = () => {
        const cursor = request.result;
        if (cursor) {
          transaction.objectStore(RECORDS).delete(cursor.primaryKey);
          cursor.continue();
        }
      };
      request.onerror = () => transaction.abort();
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error("Could not clear Kilo project state."));
      transaction.onabort = () => reject(transaction.error ?? new Error("Clearing Kilo project state was aborted."));
    }).finally(() => database.close()));
  },
};
