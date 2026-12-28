import { supabase } from "@/integrations/supabase/client";
import type { ProjectFiles } from "@/lib/sandbox";
import { isInternalRuntimeProjectPath, isSensitiveProjectPath } from "@/lib/agent-project-paths";
import { loadProjectFilesFromGitHub, saveProjectFilesToGitHub } from "@/lib/github-import.functions";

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

async function persistLocalProjectFiles(projectId: string, userId: string, files: ProjectFiles): Promise<void> {
  const entries = Object.entries(files).filter(([path, content]) =>
    !isInternalRuntimeProjectPath(path) && typeof content === "string",
  );
  if (entries.length > 2_000 || entries.reduce((total, [, content]) => total + new TextEncoder().encode(content).byteLength, 0) > 100_000_000) {
    throw new Error("This project exceeds the 100 MB project storage limit.");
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
    const { error: finalizeError } = await supabase.rpc("finalize_agent_project_file_staging", {
      p_project_id: projectId,
      p_import_id: importId,
      p_revision: revision,
    });
    if (finalizeError) throw new Error("Could not finalize the project save: " + finalizeError.message);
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
  const local = await readLocalProjectFiles(projectId);
  if (local.ready) return local.files;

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

// Serialize complete snapshots per project so overlapping saves cannot finalize
// out of order. Persist locally first; GitHub synchronization is best-effort.
const projectSaveQueues = new Map<string, Promise<void>>();

export function saveProjectFiles(projectId: string, _userId: string, files: ProjectFiles, _skipDrive = false) {
  const previous = projectSaveQueues.get(projectId) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(async () => {
    const { data: project, error: projectError } = await supabase
      .from("agent_projects").select("id,user_id").eq("id", projectId).maybeSingle();
    if (projectError || !project) throw new Error("Project ownership could not be verified. Your files were not changed.");

    // This commit to Supabase completes before any optional provider request.
    await persistLocalProjectFiles(projectId, project.user_id, files);

    try {
      const githubResult = await saveProjectFilesToGitHub({ data: { projectId, files } });
      if (githubResult.handled) return;
    } catch (error) {
      console.warn("[DevStudio] Local project save succeeded; GitHub sync is pending:", error);
    }
  });
  projectSaveQueues.set(projectId, next);
  return next.finally(() => {
    if (projectSaveQueues.get(projectId) === next) projectSaveQueues.delete(projectId);
  });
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
    for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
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
  const blob = new Blob([...localParts, ...centralParts, end], { type: "application/zip" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = safeName + ".zip";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
