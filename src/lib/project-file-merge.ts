/**
 * Three-way merge between the editor and a remote runtime (agent machine).
 *
 * `base` is the last state both sides agreed on, `local` is what the user has
 * in the editor right now and `incoming` is the runtime's current snapshot.
 * The editor wins when both sides changed the same file, because unsaved typing
 * cannot be recovered from anywhere else. Those paths are reported as conflicts.
 */
export type ProjectFileMap = Record<string, string>;

export interface ProjectFileMergeResult {
  files: ProjectFileMap;
  conflicts: string[];
  updated: string[];
  removed: string[];
}

const has = (files: ProjectFileMap, path: string) => Object.prototype.hasOwnProperty.call(files, path);

export function mergeProjectFiles(input: {
  base: ProjectFileMap;
  local: ProjectFileMap;
  incoming: ProjectFileMap;
  /** Only an explicit user sync may propagate deletions made by the runtime. */
  applyIncomingDeletes?: boolean;
}): ProjectFileMergeResult {
  const { base, local, incoming, applyIncomingDeletes = false } = input;
  const files: ProjectFileMap = { ...local };
  const conflicts: string[] = [];
  const updated: string[] = [];
  const removed: string[] = [];

  for (const [path, content] of Object.entries(incoming)) {
    if (has(local, path) && local[path] === content) continue;
    const incomingChanged = !has(base, path) || base[path] !== content;
    // The runtime still holds the last agreed version, so the difference is a
    // newer editor change (an edit or a deletion) that has not reached it yet.
    if (!incomingChanged) continue;
    const localChanged = has(local, path) ? !has(base, path) || base[path] !== local[path] : has(base, path);
    if (localChanged) {
      conflicts.push(path);
      continue;
    }
    files[path] = content;
    updated.push(path);
  }

  if (applyIncomingDeletes) {
    for (const path of Object.keys(base)) {
      if (has(incoming, path) || !has(local, path)) continue;
      if (local[path] !== base[path]) {
        conflicts.push(path);
        continue;
      }
      delete files[path];
      removed.push(path);
    }
  }

  return { files, conflicts, updated, removed };
}

/** What has to be written or deleted to turn `previous` into `next`. */
export function diffProjectFiles(previous: ProjectFileMap, next: ProjectFileMap) {
  const changed: ProjectFileMap = {};
  for (const [path, content] of Object.entries(next)) {
    if (!has(previous, path) || previous[path] !== content) changed[path] = content;
  }
  return { changed, deleted: Object.keys(previous).filter((path) => !has(next, path)) };
}

/** Small non-cryptographic content fingerprint, only used to detect changes. */
export function fingerprint(value: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  return value.length + "-" + (a >>> 0).toString(36) + (b >>> 0).toString(36);
}

export type ProjectFingerprints = Record<string, string>;

export function fingerprintProject(files: ProjectFileMap): ProjectFingerprints {
  return Object.fromEntries(Object.entries(files).map(([path, content]) => [path, fingerprint(content)]));
}

/**
 * Rebuild the common ancestor after a reload, when only fingerprints of the
 * last synced state are left. Without it, an edit made while the machine was
 * disconnected would look like an agent change and be reverted.
 */
export function restoreMergeBase(saved: ProjectFileMap, incoming: ProjectFileMap, known: ProjectFingerprints | null): ProjectFileMap {
  if (!known) return saved;
  const base: ProjectFileMap = { ...saved };
  for (const [path, content] of Object.entries(incoming)) {
    const last = known[path];
    if (last === undefined) continue;
    if (fingerprint(content) === last) base[path] = content;
    else if (!has(saved, path) || fingerprint(saved[path] ?? "") !== last) {
      // Both sides moved on. Any value different from both marks a conflict.
      base[path] = "\u0000changed-on-both-sides";
    }
  }
  return base;
}
