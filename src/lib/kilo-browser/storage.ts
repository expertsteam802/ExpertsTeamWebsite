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
  "snapshots",
]);

export type KiloBrowserNamespace =
  | "sessions"
  | "messages"
  | "todos"
  | "permissions"
  | "agent-state"
  | "snapshots";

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

function redactSensitiveData<T>(value: T, seen = new WeakMap<object, unknown>()): T {
  if (typeof value === "string") {
    return value
      .replace(/\b(?:sk-[A-Za-z0-9_-]{20,}|kilo_(?:pat|bot)_[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|xox[baprs]-[A-Za-z0-9-]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,})\b/g, "[redacted]")
      .replace(/((?:api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|private[_-]?key)\s*[:=]\s*["'`])[^"'`]{8,}(["'`])/gi, "$1[redacted]$2") as T;
  }
  if (!value || typeof value !== "object") return value;
  const objectValue = value as object;
  const existing = seen.get(objectValue);
  if (existing) return existing as T;
  if (Array.isArray(value)) {
    const result: unknown[] = [];
    seen.set(objectValue, result);
    for (const item of value) result.push(redactSensitiveData(item, seen));
    return result as T;
  }
  const result: Record<string, unknown> = {};
  seen.set(objectValue, result);
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (/(?:api.?key|access.?token|refresh.?token|client.?secret|private.?key|password|credential)/i.test(key)) {
      result[key] = "[redacted]";
    } else {
      result[key] = redactSensitiveData(item, seen);
    }
  }
  return result as T;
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
    let request: IDBRequest<T> | undefined;
    let result: T | undefined;
    let requestSucceeded = false;
    try {
      const transaction = database.transaction(RECORDS, mode);
      request = operation(transaction.objectStore(RECORDS));
      request.onsuccess = () => {
        result = request!.result;
        requestSucceeded = true;
      };
      request.onerror = () => transaction.abort();
      transaction.oncomplete = () => {
        if (!requestSucceeded) {
          reject(new Error("Kilo browser storage transaction completed before its request."));
        } else {
          resolve(result as T);
        }
      };
      transaction.onerror = () => reject(transaction.error ?? new Error("Kilo browser storage transaction failed."));
      transaction.onabort = () => reject(transaction.error ?? request?.error ?? new Error("Kilo browser storage transaction aborted."));
    } catch (error) {
      reject(error);
    }
  }).finally(() => database.close()));
}

export const kiloBrowserStorage: KiloBrowserStorage = {
  async get<T>(namespace: KiloBrowserNamespace, projectId: string, id: string) {
    assertNamespace(namespace);
    const record = await runRequest<KiloBrowserRecord<T> | undefined>("readonly", (store) =>
      store.get(recordKey(namespace, projectId, id)),
    );
    return record?.value ?? null;
  },

  async put<T>(namespace: KiloBrowserNamespace, projectId: string, id: string, value: T) {
    assertNamespace(namespace);
    if (!projectId.trim() || !id.trim()) throw new Error("Project and record IDs are required.");
    await runRequest<IDBValidKey>("readwrite", (store) => store.put({
      id: recordKey(namespace, projectId, id),
      namespace,
      projectId,
      value: redactSensitiveData(value),
      updatedAt: Date.now(),
    } satisfies KiloBrowserRecord<T>));
    if (typeof navigator !== "undefined" && navigator.storage?.persist) {
      void navigator.storage.persist().catch(() => false);
    }
  },

  async delete(namespace: KiloBrowserNamespace, projectId: string, id: string) {
    assertNamespace(namespace);
    await runRequest<undefined>("readwrite", (store) => store.delete(recordKey(namespace, projectId, id)));
  },

  async list<T>(namespace: KiloBrowserNamespace, projectId: string) {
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

  async clearProject(namespace: KiloBrowserNamespace, projectId: string) {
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
