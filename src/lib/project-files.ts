import { supabase } from "@/integrations/supabase/client";
import type { ProjectFiles } from "@/lib/sandbox";
import { isInternalRuntimeProjectPath, isSensitiveProjectPath } from "@/lib/agent-project-paths";
import { loadProjectFilesFromGitHub, saveProjectFilesToGitHub } from "@/lib/github-import.functions";
import { createCoalescingQueue } from "@/lib/coalescing-queue";
import { diffProjectFiles } from "@/lib/project-file-merge";

type LocalProjectSnapshot = {
  user_id: string;
  files: Record<string, string> | null;
  file_storage_ready_at: string | null;
};

async function readLocalProjectFiles(projectId: string): Promise<{ files: ProjectFiles; ready: boolean; userId: string }> {
  const { data: project, error: projectError } = await supabase
    .from("agent_projects")
    .select("user_id,files,file_storage_ready_at")
    .eq("id", projectId)
    .maybeSingle();
  if (projectError) throw new Error("Could not read the saved project record: " + projectError.message);
  if (!project) throw new Error("Project not found or access denied.");

  const snapshot = project as unknown as LocalProjectSnapshot;
  const files: ProjectFiles = {};
  if (snapshot.file_storage_ready_at) {
    for (let offset = 0; ; offset += 500) {
      const { data: rows, error } = await supabase
        .from("agent_project_files")
        .select("file_path,content")
        .eq("project_id", projectId)
        .eq("user_id", snapshot.user_id)
        .order("file_path", { ascending: true })
        .range(offset, offset + 499);
      if (error) throw new Error("Could not restore the saved project files: " + error.message);
      for (const row of rows ?? []) {
        if (!isInternalRuntimeProjectPath(row.file_path)) files[row.file_path] = row.content;
      }
      if (!rows || rows.length < 500) break;
    }
    return { files, ready: true, userId: snapshot.user_id };
  }

  const legacyFiles = snapshot.files && typeof snapshot.files === "object"
    ? snapshot.files
    : {};
  for (const [path, content] of Object.entries(legacyFiles)) {
    if (typeof content === "string" && !isInternalRuntimeProjectPath(path)) files[path] = content;
  }
  return { files, ready: Object.keys(files).length > 0, userId: snapshot.user_id };
}

/**
 * Files the database refuses by constraint (any .env* name, .git, node_modules
 * and malformed paths). One such file used to make every save of the whole
 * project fail, so they are left out of the cloud copy instead.
 */
const CLOUD_UNSUPPORTED_PATH = /^\/|(?:^|\/)\.\.?(?:\/|$)|(?:^|\/)\.env(?:$|\.)|(?:^|\/)node_modules(?:\/|$)|(?:^|\/)\.git(?:\/|$)|\\/;

export function isCloudStorableProjectPath(path: string) {
  return path.length >= 1 && path.length <= 1024 && !CLOUD_UNSUPPORTED_PATH.test(path) && !isInternalRuntimeProjectPath(path);
}

function storableFiles(files: ProjectFiles): ProjectFiles {
  return Object.fromEntries(Object.entries(files).filter(([path, content]) =>
    typeof content === "string" && isCloudStorableProjectPath(path)));
}

// The last snapshot this tab knows to be in Supabase, used to send only what changed.
const committedSnapshots = new Map<string, ProjectFiles>();
const MAX_INCREMENTAL_FILES = 60;
const MAX_INCREMENTAL_BYTES = 3_000_000;

/** Write only the changed files. Returns false when a complete staged save is needed instead. */
async function persistChangedProjectFiles(projectId: string, userId: string, next: ProjectFiles): Promise<boolean> {
  const previous = committedSnapshots.get(projectId);
  if (!previous) return false;
  const { changed, deleted } = diffProjectFiles(previous, next);
  const changedEntries = Object.entries(changed);
  if (!changedEntries.length && !deleted.length) return true;
  if (changedEntries.length > MAX_INCREMENTAL_FILES || deleted.length > MAX_INCREMENTAL_FILES) return false;
  const encoder = new TextEncoder();
  if (changedEntries.reduce((total, [, content]) => total + encoder.encode(content).byteLength, 0) > MAX_INCREMENTAL_BYTES) return false;

  // Reserve a revision first so an older complete save from another tab cannot
  // finalize over these rows afterwards.
  const { error: revisionError } = await supabase.rpc("begin_agent_project_file_staging", { p_project_id: projectId });
  if (revisionError) throw new Error("Could not reserve a safe project save: " + revisionError.message);
  const now = new Date().toISOString();
  if (changedEntries.length) {
    const { error } = await supabase.from("agent_project_files").upsert(
      changedEntries.map(([filePath, content]) => ({ project_id: projectId, user_id: userId, file_path: filePath, content, updated_at: now })),
      { onConflict: "project_id,file_path" },
    );
    if (error) throw new Error("Could not save project files: " + error.message);
  }
  if (deleted.length) {
    const { error } = await supabase.from("agent_project_files").delete()
      .eq("project_id", projectId).eq("user_id", userId).in("file_path", deleted);
    if (error) throw new Error("Could not remove deleted project files: " + error.message);
  }
  const { error: projectError } = await supabase.from("agent_projects").update({ updated_at: now }).eq("id", projectId);
  if (projectError) console.warn("[DevStudio] Files were saved, but the project date could not be updated:", projectError.message);
  return true;
}

async function persistLocalProjectFiles(projectId: string, userId: string, files: ProjectFiles): Promise<void> {
  const entries = Object.entries(storableFiles(files));
  if (entries.length > 2_000 || entries.reduce((total, [, content]) => total + new TextEncoder().encode(content).byteLength, 0) > 100_000_000) {
    throw new Error("This project exceeds the 2,000 file or 100 MB project storage limit.");
  }

  const { data: revision, error: revisionError } = await supabase.rpc("begin_agent_project_file_staging", {
    p_project_id: projectId,
  });
  if (revisionError || revision === null) {
    throw new Error("Could not reserve a safe project save: " + (revisionError?.message ?? "revision missing"));
  }

  const importId = crypto.randomUUID();
  let batch: Array<{ import_id: string; project_id: string; user_id: string; file_path: string; content: string }> = [];
  let batchBytes = 0;
  const flush = async () => {
    if (!batch.length) return;
    const { error } = await supabase.from("agent_project_file_staging").insert(batch);
    if (error) throw new Error("Could not save project files: " + error.message);
    batch = [];
    batchBytes = 0;
  };

  try {
    for (const [filePath, content] of entries) {
      const bytes = new TextEncoder().encode(content).byteLength;
      if (batch.length && (batch.length >= 100 || batchBytes + bytes > 4_000_000)) await flush();
      batch.push({ import_id: importId, project_id: projectId, user_id: userId, file_path: filePath, content });
      batchBytes += bytes;
    }
    await flush();
    const { data: savedCount, error: finalizeError } = await supabase.rpc("finalize_agent_project_file_staging", {
      p_project_id: projectId,
      p_import_id: importId,
      p_revision: revision,
    });
    if (finalizeError) throw new Error("Could not finalize the project save: " + finalizeError.message);
    // The database answers -1 when a newer save won the race. Nothing was written.
    if (typeof savedCount === "number" && savedCount < 0) {
      throw new Error("Another tab or the agent saved this project at the same moment. Your changes will be saved again.");
    }
  } catch (error) {
    await supabase.from("agent_project_file_staging").delete()
      .eq("project_id", projectId)
      .eq("import_id", importId);
    throw error;
  }
}

export async function loadProjectFiles(projectId: string, _skipDrive = false): Promise<ProjectFiles> {
  // Supabase is the durable workspace copy. GitHub is a sync target, never a
  // prerequisite for opening a project or recovering its saved source files.
  // A save that is still on its way must land first, otherwise reopening a
  // project right after leaving it would show (and later re-save) older files.
  await projectSaveQueue.idle(projectId);
  const local = await readLocalProjectFiles(projectId);
  if (local.ready) {
    committedSnapshots.set(projectId, storableFiles(local.files));
    return { ...local.files };
  }

  try {
    const result = await loadProjectFilesFromGitHub({ data: { projectId } });
    if (result.handled && result.files) {
      await persistLocalProjectFiles(projectId, local.userId, result.files);
      return Object.fromEntries(Object.entries(result.files).filter(([path]) => !isInternalRuntimeProjectPath(path)));
    }
  } catch (error) {
    // A disconnected GitHub account must not make a locally saved project
    // inaccessible. Preserve the last durable local snapshot and let the user
    // reconnect only when they want to sync with the remote repository.
    console.warn("[DevStudio] GitHub restore unavailable; using the saved local project snapshot:", error);
  }
  return local.files;
}

export async function saveProjectFile(projectId: string, userId: string, filePath: string, content: string) {
  if (isInternalRuntimeProjectPath(filePath)) return;
  const current = await loadProjectFiles(projectId);
  current[filePath] = content;
  await saveProjectFiles(projectId, userId, current);
}

export async function deleteProjectFile(projectId: string, filePath: string) {
  if (isInternalRuntimeProjectPath(filePath)) return;
  const current = await loadProjectFiles(projectId);
  if (!Object.prototype.hasOwnProperty.call(current, filePath)) return;
  delete current[filePath];
  const { data: project, error } = await supabase.from("agent_projects")
    .select("user_id").eq("id", projectId).maybeSingle();
  if (error || !project?.user_id) throw new Error("Project owner could not be verified.");
  await saveProjectFiles(projectId, project.user_id, current);
}

// Projects whose next save must replace the whole stored snapshot.
const fullSaveRequested = new Set<string>();

// GitHub is a mirror. It is updated in the background so that saving in the
// editor costs one small Supabase write and not a complete repository push.
const githubSyncQueue = createCoalescingQueue<ProjectFiles>(async (projectId, files) => {
  try {
    await saveProjectFilesToGitHub({ data: { projectId, files } });
  } catch (error) {
    console.warn("[DevStudio] Local project save succeeded; GitHub sync is pending:", error);
  }
});
const githubSyncTimers = new Map<string, { timer: ReturnType<typeof setTimeout>; files: ProjectFiles }>();
const GITHUB_SYNC_DELAY_MS = 4_000;

function scheduleGitHubSync(projectId: string, files: ProjectFiles) {
  const waiting = githubSyncTimers.get(projectId);
  if (waiting) {
    // Keep the original deadline so continuous typing cannot postpone the mirror forever.
    waiting.files = files;
    return;
  }
  const entry = {
    files,
    timer: setTimeout(() => {
      githubSyncTimers.delete(projectId);
      void githubSyncQueue.push(projectId, entry.files);
    }, GITHUB_SYNC_DELAY_MS),
  };
  githubSyncTimers.set(projectId, entry);
}

/** Wait until the GitHub mirror has the newest saved files, for example before a deploy that reads the repository. */
export async function flushProjectGitHubSync(projectId: string): Promise<void> {
  await projectSaveQueue.idle(projectId);
  const waiting = githubSyncTimers.get(projectId);
  if (waiting) {
    clearTimeout(waiting.timer);
    githubSyncTimers.delete(projectId);
    void githubSyncQueue.push(projectId, waiting.files);
  }
  await githubSyncQueue.idle(projectId);
}

// One save at a time per project. While one is running only the newest waiting
// snapshot is kept, so saves can never finalize out of order or pile up.
const projectOwners = new Map<string, string>();
const projectSaveQueue = createCoalescingQueue<ProjectFiles>(async (projectId, files) => {
  let ownerId = projectOwners.get(projectId);
  if (!ownerId) {
    const { data: project, error: projectError } = await supabase
      .from("agent_projects").select("id,user_id").eq("id", projectId).maybeSingle();
    if (projectError || !project) throw new Error("Project ownership could not be verified. Your files were not changed.");
    ownerId = project.user_id;
    projectOwners.set(projectId, ownerId);
  }
  const next = storableFiles(files);
  const full = fullSaveRequested.delete(projectId);
  try {
    if (full || !(await persistChangedProjectFiles(projectId, ownerId, next))) {
      await persistLocalProjectFiles(projectId, ownerId, next);
    }
    committedSnapshots.set(projectId, next);
  } catch (error) {
    // The stored state is unknown now, so the next attempt writes everything.
    committedSnapshots.delete(projectId);
    throw error;
  }
  scheduleGitHubSync(projectId, files);
});

/**
 * Save the project to Supabase. Resolves once the files are durable there; the
 * GitHub mirror follows in the background. Pass `full` to replace the stored
 * snapshot completely (checkpoint restore, generated projects).
 */
export function saveProjectFiles(projectId: string, _userId: string, files: ProjectFiles, options: { full?: boolean } = {}) {
  if (options.full) fullSaveRequested.add(projectId);
  return projectSaveQueue.push(projectId, { ...files });
}

/**
 * Restore binary project assets from Supabase Storage for local browser execution.
 * Binary bytes are independent of GitHub OAuth and remain available after disconnect.
 */
export async function loadProjectBinaryAssets(projectId: string, userId: string, _skipDrive = false): Promise<Record<string, Uint8Array>> {
  if (!projectId || projectId === "undefined" || !userId || userId === "undefined") {
    throw new Error("Cannot load project assets: the project ID or signed-in user ID is missing. Your saved project files are unchanged.");
  }
  const driveResult = await (await import("@/lib/platform-storage.functions")).loadNormalUserProjectBinaryAssetsFromDrive({ data: { projectId } });
  if (driveResult.handled) {
    return Object.fromEntries(driveResult.assets.map((asset) => [asset.filePath, Uint8Array.from(atob(asset.base64), (char) => char.charCodeAt(0))]));
  }
  const { data: assets, error } = await supabase
    .from("agent_project_assets")
    .select("file_path,storage_path")
    .eq("project_id", projectId)
    .eq("user_id", userId);
  if (error) throw error;
  const restored: Record<string, Uint8Array> = {};
  const downloads = await Promise.all((assets ?? []).map(async (asset) => {
    if (isInternalRuntimeProjectPath(asset.file_path)) return null;
    const { data: blob, error: downloadError } = await supabase.storage.from("builder-project-assets").download(asset.storage_path);
    if (downloadError || !blob) throw new Error("Could not restore project asset " + asset.file_path + ": " + (downloadError?.message ?? "asset is missing"));
    return [asset.file_path, new Uint8Array(await blob.arrayBuffer())] as const;
  }));
  for (const item of downloads) if (item) restored[item[0]] = item[1];
  return restored;
}


/** Download the complete saved project as a portable ZIP archive. */
export async function downloadProjectArchive(projectId: string, userId: string, projectName: string): Promise<void> {
  const [textFiles, binaryFiles] = await Promise.all([
    loadProjectFiles(projectId),
    loadProjectBinaryAssets(projectId, userId),
  ]);
  const entries = new Map<string, Uint8Array>();
  const encoder = new TextEncoder();
  for (const [path, content] of Object.entries(textFiles)) {
    if (!isInternalRuntimeProjectPath(path) && !isSensitiveProjectPath(path)) entries.set(path.replace(/\\/g, "/"), encoder.encode(content));
  }
  for (const [path, bytes] of Object.entries(binaryFiles)) {
    if (!isInternalRuntimeProjectPath(path) && !isSensitiveProjectPath(path)) entries.set(path.replace(/\\/g, "/"), bytes);
  }
  if (!entries.size) throw new Error("This project has no saved files to download.");

  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    crcTable[n] = c >>> 0;
  }
  const crc32 = (bytes: Uint8Array) => {
    let crc = 0xffffffff;
    for (const byte of bytes) crc = (crcTable[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
  };
  const u16 = (view: DataView, offset: number, value: number) => view.setUint16(offset, value, true);
  const u32 = (view: DataView, offset: number, value: number) => view.setUint32(offset, value >>> 0, true);
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let localOffset = 0;
  const stamp = new Date();
  const dosTime = (stamp.getHours() << 11) | (stamp.getMinutes() << 5) | Math.floor(stamp.getSeconds() / 2);
  const dosDate = ((Math.max(1980, stamp.getFullYear()) - 1980) << 9) | ((stamp.getMonth() + 1) << 5) | stamp.getDate();
  for (const [path, data] of entries) {
    const name = encoder.encode(path);
    const crc = crc32(data);
    const local = new Uint8Array(30 + name.length);
    const lv = new DataView(local.buffer);
    u32(lv, 0, 0x04034b50); u16(lv, 4, 20); u16(lv, 6, 0x0800); u16(lv, 8, 0);
    u16(lv, 10, dosTime); u16(lv, 12, dosDate); u32(lv, 14, crc);
    u32(lv, 18, data.length); u32(lv, 22, data.length); u16(lv, 26, name.length); u16(lv, 28, 0);
    local.set(name, 30);
    localParts.push(local, data);
    const central = new Uint8Array(46 + name.length);
    const cv = new DataView(central.buffer);
    u32(cv, 0, 0x02014b50); u16(cv, 4, 20); u16(cv, 6, 20); u16(cv, 8, 0x0800); u16(cv, 10, 0);
    u16(cv, 12, dosTime); u16(cv, 14, dosDate); u32(cv, 16, crc);
    u32(cv, 20, data.length); u32(cv, 24, data.length); u16(cv, 28, name.length); u16(cv, 30, 0);
    u16(cv, 32, 0); u16(cv, 34, 0); u32(cv, 36, 0); u32(cv, 42, localOffset);
    central.set(name, 46);
    centralParts.push(central);
    localOffset += local.length + data.length;
  }
  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  u32(ev, 0, 0x06054b50); u16(ev, 4, 0); u16(ev, 6, 0);
  u16(ev, 8, entries.size); u16(ev, 10, entries.size);
  u32(ev, 12, centralSize); u32(ev, 16, localOffset); u16(ev, 20, 0);
  const safeName = (projectName || "devstudio-project").trim().replace(/[^a-z0-9._-]+/gi, "-").replace(/^-+|-+$/g, "") || "devstudio-project";
  const blob = new Blob([...localParts, ...centralParts, end] as BlobPart[], { type: "application/zip" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = safeName + ".zip";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
