import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { downloadPlatformDriveFile, uploadPlatformDriveFile } from "@/lib/platform-storage.server";

const projectInput = z.object({
  projectId: z.string().uuid(),
  files: z.record(z.string(), z.string()).optional(),
});

async function isPrivileged(userId: string) {
  const { data, error } = await supabaseAdmin.from("user_roles").select("role").eq("user_id", userId);
  if (error) throw new Error("Could not verify project storage permissions.");
  return (data ?? []).some((row) => row.role === "admin" || row.role === "developer");
}

async function ownedProject(projectId: string, userId: string) {
  const { data, error } = await supabaseAdmin.from("agent_projects")
    .select("id,user_id").eq("id", projectId).eq("user_id", userId).maybeSingle();
  if (error || !data) throw new Error("Project not found or access denied.");
}

function projectObjectPath(userId: string, projectId: string) {
  return "Users/" + userId + "/Projects/" + projectId + "/project-files.json";
}

export const saveNormalUserProjectFilesToDrive = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => projectInput.extend({ files: z.record(z.string(), z.string()).default({}) }).parse(input))
  .handler(async ({ data, context }) => {
    await ownedProject(data.projectId, context.userId);
    if (await isPrivileged(context.userId)) return { handled: false as const };
    const safeFiles = Object.fromEntries(Object.entries(data.files).filter(([path]) =>
      typeof path === "string" && path.length > 0 && !path.startsWith("/") && !path.split("/").some((part) => part === "." || part === ".."),
    ));
    const bytes = new TextEncoder().encode(JSON.stringify(safeFiles));
    await uploadPlatformDriveFile({
      objectPath: projectObjectPath(context.userId, data.projectId),
      bytes,
      mimeType: "application/json",
      category: "builder-project-files",
      ownerUserId: context.userId,
      projectId: data.projectId,
      visibility: "private",
    });
    return { handled: true as const, fileCount: Object.keys(safeFiles).length };
  });

export const loadNormalUserProjectFilesFromDrive = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => projectInput.pick({ projectId: true }).parse(input))
  .handler(async ({ data, context }) => {
    await ownedProject(data.projectId, context.userId);
    if (await isPrivileged(context.userId)) return { handled: false as const, files: null };
    try {
      const result = await downloadPlatformDriveFile(projectObjectPath(context.userId, data.projectId));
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
