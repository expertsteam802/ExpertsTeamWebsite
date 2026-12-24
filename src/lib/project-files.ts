import { supabase } from "@/integrations/supabase/client";
import type { ProjectFiles } from "@/lib/sandbox";
import { isInternalRuntimeProjectPath } from "@/lib/agent-project-paths";
import { loadProjectFilesFromGitHub, saveProjectFilesToGitHub } from "@/lib/github-import.functions";

export async function loadProjectFiles(projectId: string, _skipDrive = false): Promise<ProjectFiles> {
  // GitHub is the only source of truth for project source files. Do not
  // silently read stale copies from Drive or Supabase when a repository is
  // missing or unavailable.
  const result = await loadProjectFilesFromGitHub({ data: { projectId } });
  if (!result.handled || !result.files) {
    throw new Error("This project is not linked to its GitHub Project Store. Reconnect GitHub or restore the project's repository before opening or saving source files.");
  }
  return Object.fromEntries(Object.entries(result.files).filter(([path]) => !isInternalRuntimeProjectPath(path)));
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
  const { data: project } = await supabase.from("agent_projects").select("user_id").eq("id", projectId).maybeSingle();
  if (!project?.user_id) throw new Error("Project owner could not be verified.");
  await saveProjectFiles(projectId, project.user_id, current);
}

// Serialize full-tree replacements per project. The staging/finalize RPC is
// atomic per call, but overlapping calls can otherwise finalize out of order
// and let an older snapshot replace a newer edit.
const projectSaveQueues = new Map<string, Promise<void>>();

export function saveProjectFiles(projectId: string, userId: string, files: ProjectFiles, skipDrive = false) {
  const previous = projectSaveQueues.get(projectId) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(async () => {
    let githubResult = await saveProjectFilesToGitHub({ data: { projectId, files } });
    if (!githubResult.handled) {
      // Every project must have its own private GitHub repository before its
      // first source save. Never fall back to Supabase tables or Drive.
      const { createPrivateGitHubRepositoryForProject } = await import("@/lib/github-import.functions");
      await createPrivateGitHubRepositoryForProject({ data: { projectId } });
      githubResult = await saveProjectFilesToGitHub({ data: { projectId, files } });
    }
    if (!githubResult.handled) {
      throw new Error("GitHub did not accept this project save. No secondary source-file copy was written.");
    }
  });
  projectSaveQueues.set(projectId, next);
  return next.finally(() => {
    if (projectSaveQueues.get(projectId) === next) projectSaveQueues.delete(projectId);
  });
}

/**
 * Restore binary project assets from Supabase Storage for local browser execution.
 * Text source files remain in agent_project_files; binary bytes are never routed
 * through the AI prompt or the JSON project snapshot.
 */
export async function loadProjectBinaryAssets(projectId: string, userId: string, _skipDrive = false): Promise<Record<string, Uint8Array>> {
  if (!projectId || projectId === "undefined" || !userId || userId === "undefined") {
    throw new Error("Cannot load project assets: the project ID or signed-in user ID is missing. Your saved project files are unchanged.");
  }
  // Binary assets can predate Creator's Supabase-only text-file path. Resolve
  // mixed Drive/Supabase asset rows even when skipDrive is true; the server
  // helper only downloads Drive objects when their storage paths require it.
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
  const downloads = await Promise.all((assets ?? []).filter((asset) => !isInternalRuntimeProjectPath(asset.file_path)).map(async (asset) => {
    const { data: blob, error: downloadError } = await supabase.storage.from("builder-project-assets").download(asset.storage_path);
    if (downloadError || !blob) throw new Error("Could not restore project asset " + asset.file_path + ": " + (downloadError?.message ?? "asset is missing"));
    return [asset.file_path, new Uint8Array(await blob.arrayBuffer())] as const;
  }));
  for (const [path, bytes] of downloads) restored[path] = bytes;
  return restored;
}
