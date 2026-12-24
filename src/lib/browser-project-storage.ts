/**
 * Local recovery cache for the DevStudio browser-first agent.
 *
 * GitHub remains the authoritative source of project files. IndexedDB keeps a
 * same-browser recovery copy and chat history so refreshes do not erase work.
 * Credentials and environment files are deliberately excluded.
 */
const DATABASE_NAME = "expertsteam-devstudio";
const DATABASE_VERSION = 1;
const PROJECT_STORE = "projects";
const MAX_FILES = 5000;
const MAX_TOTAL_CHARACTERS = 45_000_000;

export interface BrowserProjectSnapshot {
  projectId: string;
  savedAt: number;
  files: Record<string, string>;
  messages?: unknown[];
}

function isSafeLocalProjectPath(path: string) {
  const normalized = path.replace(/\\/g, "/");
  const parts = normalized.split("/");
  const name = parts[parts.length - 1] ?? "";
  if (!normalized || normalized.startsWith("/") || parts.some((part) => part === ".." || part === ".")) return false;
  if (parts.some((part) => ["node_modules", ".git", ".next", "dist", "build", ".vercel"].includes(part))) return false;
  if (/^(?:\.env(?:$|\.(?!example$|sample$|template$))|\.npmrc|\.netrc|\.pypirc|id_rsa|id_ed25519|credentials?(?:\..*)?|secrets?(?:\..*)?)$/i.test(name)) return false;
  return true;
}

function containsCredentialMaterial(contents: string) {
  return /\b(?:sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|xox[baprs]-[A-Za-z0-9-]{20,}|AIza[0-9A-Za-z_-]{30,})\b/.test(contents)
    || /\b(?:api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|private[_-]?key)\b\s*[:=]\s*["'\u0060][^"'\u0060]{12,}/i.test(contents);
}

function openDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") return Promise.reject(new Error("IndexedDB is unavailable."));
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(PROJECT_STORE)) database.createObjectStore(PROJECT_STORE, { keyPath: "projectId" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Could not open local project storage."));
    request.onblocked = () => reject(new Error("Local project storage is blocked by another tab."));
  });
}

async function readSnapshot(projectId: string): Promise<BrowserProjectSnapshot | null> {
  const database = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const request = database.transaction(PROJECT_STORE, "readonly").objectStore(PROJECT_STORE).get(projectId);
      request.onsuccess = () => resolve((request.result as BrowserProjectSnapshot | undefined) ?? null);
      request.onerror = () => reject(request.error ?? new Error("Could not read local project recovery data."));
    });
  } finally {
    database.close();
  }
}

async function updateSnapshot(
  projectId: string,
  update: (previous: BrowserProjectSnapshot | null) => BrowserProjectSnapshot,
): Promise<void> {
  const database = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(PROJECT_STORE, "readwrite");
      const store = transaction.objectStore(PROJECT_STORE);
      const request = store.get(projectId);
      request.onsuccess = () => {
        const previous = (request.result as BrowserProjectSnapshot | undefined) ?? null;
        store.put(update(previous));
      };
      request.onerror = () => transaction.abort();
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error("Could not save local project recovery data."));
      transaction.onabort = () => reject(transaction.error ?? new Error("Local project recovery save was aborted."));
    });
    if (typeof navigator !== "undefined" && navigator.storage?.persist) void navigator.storage.persist().catch(() => false);
  } finally {
    database.close();
  }
}

export async function loadBrowserProjectSnapshot(projectId: string): Promise<BrowserProjectSnapshot | null> {
  try {
    return await readSnapshot(projectId);
  } catch (error) {
    console.warn("[DevStudio] Local project recovery is unavailable:", error);
    return null;
  }
}

export async function saveBrowserProjectSnapshot(projectId: string, files: Record<string, string>): Promise<boolean> {
  try {
    const entries = Object.entries(files).filter(([path, value]) => isSafeLocalProjectPath(path) && typeof value === "string" && !containsCredentialMaterial(value));
    if (entries.length > MAX_FILES || entries.reduce((size, [, value]) => size + value.length, 0) > MAX_TOTAL_CHARACTERS) return false;
    await updateSnapshot(projectId, (previous) => ({
      projectId,
      savedAt: Date.now(),
      files: Object.fromEntries(entries),
      ...(previous?.messages ? { messages: previous.messages } : {}),
    }));
    return true;
  } catch (error) {
    console.warn("[DevStudio] Could not write the local project recovery copy:", error);
    return false;
  }
}

export async function loadBrowserAgentMessages<T>(projectId: string): Promise<T[] | null> {
  const snapshot = await loadBrowserProjectSnapshot(projectId);
  return Array.isArray(snapshot?.messages) ? snapshot.messages as T[] : null;
}

export async function saveBrowserAgentMessages(projectId: string, messages: unknown[]): Promise<boolean> {
  try {
    await updateSnapshot(projectId, (previous) => ({
      projectId,
      savedAt: previous?.savedAt ?? Date.now(),
      files: previous?.files ?? {},
      messages: messages.slice(-60).map((message) => {
        if (!message || typeof message !== "object") return message;
        const record = message as Record<string, unknown>;
        if (typeof record.content !== "string") return message;
        return { ...record, content: record.content.replace(/\b(?:sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|xox[baprs]-[A-Za-z0-9-]{20,}|AIza[0-9A-Za-z_-]{30,})\b/g, "[redacted]") };
      }),
    }));
    return true;
  } catch (error) {
    console.warn("[DevStudio] Could not save local Agent history:", error);
    return false;
  }
}
