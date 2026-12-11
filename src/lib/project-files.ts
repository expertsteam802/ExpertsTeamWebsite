import { supabase } from "@/integrations/supabase/client";
import type { ProjectFiles } from "@/lib/sandbox";
import { isInternalRuntimeProjectPath } from "@/lib/agent-project-paths";

const FILE_READ_PAGE_SIZE = 500;

async function readProjectFileRows(projectId: string) {
  const rows: { file_path: string; content: string }[] = [];
  for (let offset = 0; ; offset += FILE_READ_PAGE_SIZE) {
    const { data, error } = await supabase
      .from("agent_project_files")
      .select("file_path,content")
      .eq("project_id", projectId)
      .order("file_path", { ascending: true })
      .range(offset, offset + FILE_READ_PAGE_SIZE - 1);
    if (error) throw error;
    rows.push(...(data ?? []));
    if (!data || data.length < FILE_READ_PAGE_SIZE) break;
  }
  return rows;
}

export async function loadProjectFiles(projectId: string, skipDrive = false): Promise<ProjectFiles> {
  const loadDriveFallback = async (): Promise<ProjectFiles | null> => {
    const driveResult = await (await import("@/lib/platform-storage.functions"))
      .loadNormalUserProjectFilesFromDrive({ data: { projectId } });
    return driveResult.handled && driveResult.files ? driveResult.files : null;
  };

  if (!skipDrive) {
    const driveFiles = await loadDriveFallback();
    if (driveFiles) return driveFiles;
  }

  const { data: project, error: projectError } = await supabase
    .from("agent_projects")
    .select("file_storage_ready_at")
    .eq("id", projectId)
    .maybeSingle();
  if (projectError) throw projectError;

  // Creator workspaces prefer their owner-scoped Supabase snapshot, but some
  // existing user projects still have their only copy in Drive. Try Drive
  // only when the Supabase snapshot has no usable rows, so Creator edits stay
  // authoritative without hiding legacy Drive-backed projects.
  if (!project?.file_storage_ready_at) {
    const { data: legacy, error: legacyError } = await supabase
      .from("agent_projects")
      .select("files")
      .eq("id", projectId)
      .maybeSingle();
    if (legacyError) throw legacyError;
    const snapshot = legacy?.files;
    const recoveredSnapshot =
      snapshot && typeof snapshot === "object" && !Array.isArray(snapshot)
        ? Object.fromEntries(
            Object.entries(snapshot).filter((entry): entry is [string, string] =>
              typeof entry[1] === "string" && !isInternalRuntimeProjectPath(entry[0]),
            ),
          )
        : {};
    if (Object.keys(recoveredSnapshot).length) return recoveredSnapshot;

    const recoveredRows = await readProjectFileRows(projectId);
    if (recoveredRows.length) {
      return Object.fromEntries(recoveredRows
        .filter((row) => !isInternalRuntimeProjectPath(row.file_path))
        .map((row) => [row.file_path, row.content]));
    }
    if (skipDrive) return (await loadDriveFallback()) ?? {};
    return {};
  }

  const rows = await readProjectFileRows(projectId);
  if (rows.length) {
    return Object.fromEntries(rows
      .filter((row) => !isInternalRuntimeProjectPath(row.file_path))
      .map((row) => [row.file_path, row.content]));
  }
  if (skipDrive) return (await loadDriveFallback()) ?? {};
  return {};
}

export async function saveProjectFile(projectId: string, userId: string, filePath: string, content: string) {
  if (isInternalRuntimeProjectPath(filePath)) return;
  const current = await loadProjectFiles(projectId);
  current[filePath] = content;
  const driveResult = await (await import("@/lib/platform-storage.functions")).saveNormalUserProjectFilesToDrive({ data: { projectId, files: current } });
  if (driveResult.handled) return;
  const { error } = await supabase.from("agent_project_files").upsert({
    project_id: projectId,
    user_id: userId,
    file_path: filePath,
    content,
    updated_at: new Date().toISOString(),
  }, { onConflict: "project_id,file_path" });
  if (error) throw error;
}

export async function deleteProjectFile(projectId: string, filePath: string) {
  if (isInternalRuntimeProjectPath(filePath)) return;
  // Keep the Drive manifest authoritative for normal-user projects.
  const current = await loadProjectFiles(projectId);
  if (Object.prototype.hasOwnProperty.call(current, filePath)) {
    delete current[filePath];
    const driveResult = await (await import("@/lib/platform-storage.functions")).saveNormalUserProjectFilesToDrive({
      data: { projectId, files: current },
    });
    if (driveResult.handled) return;
  }
  const { error } = await supabase
    .from("agent_project_files")
    .delete()
    .eq("project_id", projectId)
    .eq("file_path", filePath);
  if (error) throw error;
}

/**
 * Upload the next file tree in bounded batches, then atomically swap it into
 * the live table. A failed upload leaves the previous saved project untouched.
 */
async function persistProjectFiles(projectId: string, userId: string, files: ProjectFiles) {
  const entries = Object.entries(files).filter(([filePath]) => !isInternalRuntimeProjectPath(filePath));

  // Reserve a database-ordered revision before uploading. This protects
  // against a slower save from another browser tab finalizing after a newer one.
  const { data: revision, error: revisionError } = await supabase.rpc("begin_agent_project_file_staging", {
    p_project_id: projectId,
  });
  if (revisionError || revision === null) {
    throw new Error("Could not reserve a safe project save revision: " + (revisionError?.message ?? "no revision returned"));
  }

  const importId = crypto.randomUUID();
  let batch: {
    import_id: string;
    project_id: string;
    user_id: string;
    file_path: string;
    content: string;
  }[] = [];
  let batchBytes = 0;

  const flush = async () => {
    if (!batch.length) return;
    const { error } = await supabase.from("agent_project_file_staging").insert(batch);
    if (error) throw error;
    batch = [];
    batchBytes = 0;
  };

  try {
    for (const [filePath, content] of entries) {
      const bytes = new TextEncoder().encode(content).byteLength;
      if (batch.length && (batch.length >= 100 || batchBytes + bytes > 4_000_000)) {
        await flush();
      }
      batch.push({
        import_id: importId,
        project_id: projectId,
        user_id: userId,
        file_path: filePath,
        content,
      });
      batchBytes += bytes;
    }
    await flush();

    const { error } = await supabase.rpc("finalize_agent_project_file_staging", {
      p_project_id: projectId,
      p_import_id: importId,
      p_revision: revision,
    });
    if (error) throw error;
  } catch (error) {
    await supabase
      .from("agent_project_file_staging")
      .delete()
      .eq("import_id", importId)
      .eq("project_id", projectId)
      .eq("user_id", userId);
    throw error;
  }
}

// Serialize full-tree replacements per project. The staging/finalize RPC is
// atomic per call, but overlapping calls can otherwise finalize out of order
// and let an older snapshot replace a newer edit.
const projectSaveQueues = new Map<string, Promise<void>>();

export function saveProjectFiles(projectId: string, userId: string, files: ProjectFiles, skipDrive = false) {
  const previous = projectSaveQueues.get(projectId) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(async () => {
    if (!skipDrive) {
      const driveResult = await (await import("@/lib/platform-storage.functions")).saveNormalUserProjectFilesToDrive({ data: { projectId, files } });
      if (driveResult.handled) return;
    }
    await persistProjectFiles(projectId, userId, files);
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
