import { supabase } from "@/integrations/supabase/client";
import type { ProjectFiles } from "@/lib/sandbox";
import { isInternalRuntimeProjectPath } from "@/lib/agent-project-paths";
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

export function saveProjectFiles(projectId: string, userId: string, files: ProjectFiles, _skipDrive = false) {
  const previous = projectSaveQueues.get(projectId) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(async () => {
    const { data: project, error: projectError } = await supabase
      .from("agent_projects").select("id,user_id").eq("id", projectId).eq("user_id", userId).maybeSingle();
    if (projectError || !project) throw new Error("Project ownership could not be verified. Your files were not changed.");

    // This commit to Supabase completes before any optional provider request.
    await persistLocalProjectFiles(projectId, userId, files);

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
