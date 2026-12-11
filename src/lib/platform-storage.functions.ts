/* eslint-disable prettier/prettier */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { deletePlatformDriveFile, downloadPlatformDriveFile, uploadPlatformDriveFile } from "@/lib/platform-storage.server";
import { Buffer } from "node:buffer";


const projectInput = z.object({
  projectId: z.string().uuid(),
  files: z.record(z.string(), z.string()).optional(),
});

async function isPrivileged(userId: string) {
  const { data, error } = await supabaseAdmin.from("user_roles").select("role").eq("user_id", userId);
  if (error) throw new Error("Could not verify project storage permissions.");
  return (data ?? []).some((row) => row.role === "admin" || row.role === "developer" || row.role === "creator");
}

async function ownedProject(projectId: string, userId: string): Promise<string> {
  const { data, error } = await supabaseAdmin.from("agent_projects")
    .select("id,user_id").eq("id", projectId).maybeSingle();
  if (error || !data) throw new Error("Project not found or access denied.");
  if (data.user_id !== userId) {
    const { data: roles, error: roleError } = await supabaseAdmin.from("user_roles").select("role").eq("user_id", userId);
    if (roleError || !(roles ?? []).some((row) => row.role === "creator")) throw new Error("Project not found or access denied.");
  }
  return data.user_id;
}

function projectObjectPath(userId: string, projectId: string) {
  return "Users/" + userId + "/Projects/" + projectId + "/project-files.json";
}

export const saveNormalUserProjectFilesToDrive = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => projectInput.extend({ files: z.record(z.string(), z.string()).default({}) }).parse(input))
  .handler(async ({ data, context }) => {
    const ownerUserId = await ownedProject(data.projectId, context.userId);
    if (await isPrivileged(ownerUserId)) return { handled: false as const };
    const { data: projectMeta, error: projectMetaError } = await supabaseAdmin
      .from("agent_projects").select("file_storage_ready_at")
      .eq("id", data.projectId).eq("user_id", ownerUserId).maybeSingle();
    if (projectMetaError) throw new Error("Could not verify the saved project file snapshot.");
    // A Creator or prior migration may have moved this project to Supabase.
    // Keep that storage mode stable instead of writing a new Drive manifest
    // and deleting the now-authoritative Supabase rows.
    if (projectMeta?.file_storage_ready_at) return { handled: false as const };
    const safeFiles = Object.fromEntries(Object.entries(data.files).filter(([path]) =>
      typeof path === "string" && path.length > 0 && !path.startsWith("/") && !path.split("/").some((part) => part === "." || part === ".."),
    ));
    const bytes = new TextEncoder().encode(JSON.stringify(safeFiles));
    await uploadPlatformDriveFile({
      objectPath: projectObjectPath(ownerUserId, data.projectId),
      bytes,
      mimeType: "application/json",
      category: "builder-project-files",
      ownerUserId: ownerUserId,
      projectId: data.projectId,
      visibility: "private",
    });
    // The complete Drive snapshot is safely indexed; now remove duplicate
    // legacy text copies for normal users while preserving admin/dev storage.
    const { error: legacyRowsError } = await supabaseAdmin.from("agent_project_files")
      .delete().eq("project_id", data.projectId).eq("user_id", ownerUserId);
    if (legacyRowsError) throw new Error("Drive save succeeded, but legacy project rows could not be retired: " + legacyRowsError.message);
    const { error: legacySnapshotError } = await supabaseAdmin.from("agent_projects")
      .update({ files: {} }).eq("id", data.projectId).eq("user_id", ownerUserId);
    if (legacySnapshotError) throw new Error("Drive save succeeded, but the legacy snapshot could not be retired: " + legacySnapshotError.message);
    return { handled: true as const, fileCount: Object.keys(safeFiles).length };
  });

export const loadNormalUserProjectFilesFromDrive = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => projectInput.pick({ projectId: true }).parse(input))
  .handler(async ({ data, context }) => {
    const ownerUserId = await ownedProject(data.projectId, context.userId);
    if (await isPrivileged(ownerUserId)) return { handled: false as const, files: null };
    const { data: projectMeta, error: projectMetaError } = await supabaseAdmin
      .from("agent_projects").select("file_storage_ready_at")
      .eq("id", data.projectId).eq("user_id", ownerUserId).maybeSingle();
    if (projectMetaError) throw new Error("Could not verify the saved project file snapshot.");
    // Once the Supabase readiness marker exists, the per-file rows are the
    // source of truth. Do not resurrect an older Drive manifest after edits
    // or an intentional empty-project save.
    if (projectMeta?.file_storage_ready_at) return { handled: false as const, files: null };
    try {
      const result = await downloadPlatformDriveFile(projectObjectPath(ownerUserId, data.projectId));
      const parsed: unknown = JSON.parse(new TextDecoder().decode(result.bytes));
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Stored project file manifest is invalid.");
      const files = Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
      return { handled: true as const, files };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Google Drive could not load this project.";
      if (/Drive file not found/i.test(message)) return { handled: false as const, files: null };
      throw new Error("Google Drive is unavailable. Your project was not loaded from Supabase. " + message);
    }
  });


const binaryAssetInput = z.object({ projectId: z.string().uuid(), assets: z.array(z.object({ filePath: z.string().min(1).max(1024), mimeType: z.string().max(255).default("application/octet-stream"), base64: z.string().max(30_000_000), sha256: z.string().regex(/^[a-f0-9]{64}$/) })).max(500) });

export const saveNormalUserProjectBinaryAssetsToDrive = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => binaryAssetInput.parse(input))
  .handler(async ({ data, context }) => {
    const ownerUserId = await ownedProject(data.projectId, context.userId);
    if (await isPrivileged(ownerUserId)) return { handled: false as const };
    const safe = data.assets.filter((asset) => !asset.filePath.startsWith("/") && !asset.filePath.split("/").some((part) => !part || part === "." || part === ".." || part.includes("\\")));
    const { data: previous, error } = await supabaseAdmin.from("agent_project_assets").select("file_path,storage_path").eq("project_id", data.projectId).eq("user_id", ownerUserId);
    if (error) throw new Error("Could not read existing project assets.");
    const keep = new Set(safe.map((asset) => asset.filePath));
    for (const asset of safe) {
      const objectPath = "Users/" + ownerUserId + "/Projects/" + data.projectId + "/Assets/" + asset.filePath;
      const bytes = Buffer.from(asset.base64, "base64");
      await uploadPlatformDriveFile({ objectPath, bytes, mimeType: asset.mimeType || "application/octet-stream", category: "builder-project-asset", ownerUserId: ownerUserId, projectId: data.projectId, visibility: "private" });
      const { error: upsertError } = await supabaseAdmin.from("agent_project_assets").upsert({ project_id: data.projectId, user_id: ownerUserId, file_path: asset.filePath, storage_path: objectPath, mime_type: asset.mimeType, size_bytes: bytes.byteLength, sha256: asset.sha256 }, { onConflict: "project_id,file_path" });
      if (upsertError) throw new Error("Could not index project asset " + asset.filePath + ": " + upsertError.message);
    }
    for (const old of previous ?? []) if (!keep.has(old.file_path) && old.storage_path.startsWith("Users/" + ownerUserId + "/Projects/" + data.projectId + "/Assets/")) {
      await deletePlatformDriveFile(old.storage_path);
      await supabaseAdmin.from("agent_project_assets").delete().eq("project_id", data.projectId).eq("user_id", ownerUserId).eq("file_path", old.file_path);
    }
    return { handled: true as const, count: safe.length };
  });

export const loadNormalUserProjectBinaryAssetsFromDrive = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({ projectId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const ownerUserId = await ownedProject(data.projectId, context.userId);
    if (await isPrivileged(ownerUserId)) return { handled: false as const, assets: [] };
    const { data: rows, error } = await supabaseAdmin.from("agent_project_assets").select("file_path,storage_path,mime_type,sha256").eq("project_id", data.projectId).eq("user_id", ownerUserId);
    if (error) throw new Error("Could not load project asset index.");
    const assets = await Promise.all((rows ?? []).map(async (row) => {
      if (row.storage_path.startsWith("Users/" + ownerUserId + "/Projects/" + data.projectId + "/Assets/")) {
        const result = await downloadPlatformDriveFile(row.storage_path);
        return { filePath: row.file_path, base64: Buffer.from(result.bytes).toString("base64") };
      }
      // Existing assets remain readable from their original Supabase location.
      const { data: blob, error: downloadError } = await supabaseAdmin.storage.from("builder-project-assets").download(row.storage_path);
      if (downloadError || !blob) throw new Error("Could not restore legacy project asset " + row.file_path + ".");
      return { filePath: row.file_path, base64: Buffer.from(await blob.arrayBuffer()).toString("base64") };
    }));
    return { handled: true as const, assets };
  });
