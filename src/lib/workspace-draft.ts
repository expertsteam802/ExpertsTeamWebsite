import { containsCredentialMaterial, isSafeLocalProjectPath } from "./browser-project-storage";
import { diffProjectFiles, fingerprint, type ProjectFileMap } from "./project-file-merge";

/**
 * Crash and tab-close recovery for editor changes that have not reached
 * Supabase yet. Only the unsaved difference is stored, never the whole project,
 * and never environment files or anything that looks like a credential.
 */
const PREFIX = "devstudio.unsaved:";
const MAX_DRAFT_CHARACTERS = 2_000_000;
const MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;

export interface WorkspaceDraft {
  savedAt: number;
  changed: ProjectFileMap;
  deleted: string[];
  /** Fingerprint of each touched file as last saved; null when it was new. */
  base: Record<string, string | null>;
}

type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function storageKey(userId: string, projectId: string) {
  return PREFIX + userId + ":" + projectId;
}

/** Returns false when the draft could not be stored completely. */
export function writeWorkspaceDraft(
  storage: DraftStorage,
  userId: string,
  projectId: string,
  persisted: ProjectFileMap,
  files: ProjectFileMap,
  now = Date.now(),
): boolean {
  const difference = diffProjectFiles(persisted, files);
  const storable = (path: string) => isSafeLocalProjectPath(path);
  const changed = Object.fromEntries(
    Object.entries(difference.changed).filter(([path, content]) => storable(path) && !containsCredentialMaterial(content)),
  );
  const deleted = difference.deleted.filter(storable);
  const complete = Object.keys(changed).length === Object.keys(difference.changed).length;
  if (!Object.keys(changed).length && !deleted.length) {
    clearWorkspaceDraft(storage, userId, projectId);
    return complete;
  }
  const base: WorkspaceDraft["base"] = {};
  for (const path of [...Object.keys(changed), ...deleted]) {
    const saved = persisted[path];
    base[path] = saved === undefined ? null : fingerprint(saved);
  }
  const serialized = JSON.stringify({ savedAt: now, changed, deleted, base } satisfies WorkspaceDraft);
  if (serialized.length > MAX_DRAFT_CHARACTERS) return false;
  try {
    storage.setItem(storageKey(userId, projectId), serialized);
    return complete;
  } catch {
    return false;
  }
}

export function clearWorkspaceDraft(storage: DraftStorage, userId: string, projectId: string) {
  try { storage.removeItem(storageKey(userId, projectId)); } catch { /* storage may be disabled */ }
}

export function readWorkspaceDraft(storage: DraftStorage, userId: string, projectId: string, now = Date.now()): WorkspaceDraft | null {
  try {
    const raw = storage.getItem(storageKey(userId, projectId));
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<WorkspaceDraft>;
    if (typeof value.savedAt !== "number" || now - value.savedAt > MAX_AGE_MS) return null;
    if (!value.changed || typeof value.changed !== "object" || !Array.isArray(value.deleted) || !value.base) return null;
    return value as WorkspaceDraft;
  } catch {
    return null;
  }
}

/**
 * Reapply a draft on top of the freshly loaded project. A file that was changed
 * elsewhere since the draft was written is left alone and reported as stale.
 */
export function applyWorkspaceDraft(saved: ProjectFileMap, draft: WorkspaceDraft) {
  const files: ProjectFileMap = { ...saved };
  const restored: string[] = [];
  const stale: string[] = [];
  const matchesBase = (path: string) => {
    const current = saved[path];
    return (current === undefined ? null : fingerprint(current)) === (draft.base[path] ?? null);
  };
  for (const [path, content] of Object.entries(draft.changed)) {
    if (typeof content !== "string" || saved[path] === content) continue;
    if (!matchesBase(path)) { stale.push(path); continue; }
    files[path] = content;
    restored.push(path);
  }
  for (const path of draft.deleted) {
    if (!(path in saved)) continue;
    if (!matchesBase(path)) { stale.push(path); continue; }
    delete files[path];
    restored.push(path);
  }
  return { files, restored, stale };
}
