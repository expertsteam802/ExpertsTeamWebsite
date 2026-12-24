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

export function isSafeLocalProjectPath(path: string) {
  const normalized = path.replaceAll(String.fromCharCode(92), "/");
  const parts = normalized.split("/");
  const name = (parts[parts.length - 1] ?? "").toLowerCase();
  if (!normalized || normalized.startsWith("/") || parts.some((part) => part === ".." || part === ".")) return false;
  if (parts.some((part) => ["node_modules", ".git", ".next", "dist", "build", ".vercel"].includes(part))) return false;
  const safeEnvExamples = [".env.example", ".env.sample", ".env.template"];
  if (name === ".env" || (name.startsWith(".env.") && !safeEnvExamples.includes(name))) return false;
  if ([".npmrc", ".netrc", ".pypirc", ".git-credentials", ".dockerconfigjson", "id_rsa", "id_ed25519"].includes(name)) return false;
  if ([".pem", ".p12", ".pfx", ".key", ".keystore"].some((extension) => name.endsWith(extension))) return false;
  if (name.startsWith("credential") || name.startsWith("secret")) return false;
  if ((name.startsWith("service-account") || name.startsWith("firebase-adminsdk")) && name.endsWith(".json")) return false;
  return true;
}

export function containsCredentialMaterial(value: string) {
  const slash = String.fromCharCode(92);
  const token = new RegExp(slash + "b(?:sk-[A-Za-z0-9_-]{20,}|kilo_(?:pat|bot)_[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|xox[baprs]-[A-Za-z0-9-]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,})" + slash + "b");
  const quote = "[" + String.fromCharCode(34) + String.fromCharCode(39) + String.fromCharCode(96) + "]";
  const assignment = new RegExp("(?:api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|private[_-]?key|password)" + slash + "s*[:=]" + slash + "s*" + quote + "[^" + String.fromCharCode(34) + String.fromCharCode(39) + String.fromCharCode(96) + "]{8,}" + quote, "i");
  return token.test(value) || assignment.test(value) || value.includes("-----BEGIN PRIVATE KEY-----") || value.includes("-----BEGIN RSA PRIVATE KEY-----");
}

function openDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") return Promise.reject(new Error("IndexedDB is unavailable."));
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(PROJECT_STORE)) {
        database.createObjectStore(PROJECT_STORE, { keyPath: "projectId" });
      }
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

async function writeSnapshot(snapshot: BrowserProjectSnapshot): Promise<void> {
  const database = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(PROJECT_STORE, "readwrite");
      transaction.objectStore(PROJECT_STORE).put(snapshot);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error("Could not save local project recovery data."));
      transaction.onabort = () => reject(transaction.error ?? new Error("Local project recovery save was aborted."));
    });
    if (typeof navigator !== "undefined" && navigator.storage?.persist) {
      void navigator.storage.persist().catch(() => false);
    }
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

export async function saveBrowserProjectSnapshot(
  projectId: string,
  files: Record<string, string>,
): Promise<boolean> {
  try {
    const entries = Object.entries(files).filter(([path, value]) => isSafeLocalProjectPath(path) && typeof value === "string" && !containsCredentialMaterial(value));
    if (entries.length > MAX_FILES) return false;
    const total = entries.reduce((size, [, value]) => size + value.length, 0);
    if (total > MAX_TOTAL_CHARACTERS) return false;
    const previous = await readSnapshot(projectId);
    await writeSnapshot({
      projectId,
      savedAt: Date.now(),
      files: Object.fromEntries(entries),
      ...(previous?.messages ? { messages: previous.messages } : {}),
    });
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
    const previous = await readSnapshot(projectId);
    await writeSnapshot({
      projectId,
      savedAt: previous?.savedAt ?? Date.now(),
      files: previous?.files ?? {},
      messages: messages.slice(-60),
    });
    return true;
  } catch (error) {
    console.warn("[DevStudio] Could not save local Agent history:", error);
    return false;
  }
}
