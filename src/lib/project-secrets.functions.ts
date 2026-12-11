/* eslint-disable @typescript-eslint/no-explicit-any -- generated Supabase types do not include the project environment secrets migration yet. */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const projectIdSchema = z.string().uuid();
const publicBuildKeys = new Set([
  "VITE_SUPABASE_URL",
  "VITE_SUPABASE_PUBLISHABLE_KEY",
  "VITE_SUPABASE_ANON_KEY",
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
]);
const envKeySchema = z.string().regex(/^[A-Z][A-Z0-9_]{0,127}$/).refine(
  (key) => (!key.startsWith("VITE_") && !key.startsWith("NEXT_PUBLIC_")) || publicBuildKeys.has(key),
  "Only the public Supabase URL and publishable/anon key may use VITE_ or NEXT_PUBLIC_ names. Never expose a secret key in a browser build.",
);

async function resolveProjectOwner(supabase: any, viewerUserId: string, projectId: string): Promise<string> {
  const { data, error } = await supabase.from("agent_projects")
    .select("id,user_id").eq("id", projectId).maybeSingle();
  if (error) throw new Error("Could not verify project access: " + error.message);
  if (!data) throw new Error("Project not found or access denied.");
  if (data.user_id !== viewerUserId) {
    const { data: isCreator, error: roleError } = await supabase.rpc("has_role", {
      _user_id: viewerUserId,
      _role: "creator",
    });
    if (roleError || !isCreator) throw new Error("Project not found or access denied.");
  }
  return data.user_id;
}

export const listProjectEnvironmentKeys = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({ projectId: projectIdSchema }).parse(input))
  .handler(async ({ data, context }) => {
    const ownerUserId = await resolveProjectOwner(context.supabase, context.userId, data.projectId);
    const { data: rows, error } = await (context.supabase as any).from("agent_project_env_vars")
      .select("key, updated_at").eq("project_id", data.projectId).eq("user_id", ownerUserId)
      .order("key", { ascending: true });
    if (error) throw new Error("Could not list environment variable names: " + error.message);
    return { variables: (rows ?? []).map((row: { key: string; updated_at: string }) => ({
      key: row.key, updatedAt: row.updated_at, configured: true,
    })) };
  });

export const saveProjectEnvironmentVariable = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({
    projectId: projectIdSchema,
    key: envKeySchema,
    value: z.string().min(1).max(32_768),
  }).parse(input))
  .handler(async ({ data, context }) => {
    const ownerUserId = await resolveProjectOwner(context.supabase, context.userId, data.projectId);
    const { encryptProjectSecret } = await import("./project-secrets.server");
    const encrypted = encryptProjectSecret(data.value);
    const { error } = await (context.supabase as any).from("agent_project_env_vars").upsert({
      project_id: data.projectId, user_id: ownerUserId, key: data.key, ...encrypted,
      updated_at: new Date().toISOString(),
    }, { onConflict: "project_id,user_id,key" });
    if (error) throw new Error("Could not save the environment variable: " + error.message);
    return { ok: true, key: data.key };
  });

export const deleteProjectEnvironmentVariable = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({
    projectId: projectIdSchema, key: envKeySchema,
  }).parse(input))
  .handler(async ({ data, context }) => {
    const ownerUserId = await resolveProjectOwner(context.supabase, context.userId, data.projectId);
    const { error } = await (context.supabase as any).from("agent_project_env_vars")
      .delete().eq("project_id", data.projectId).eq("user_id", ownerUserId).eq("key", data.key);
    if (error) throw new Error("Could not delete the environment variable: " + error.message);
    return { ok: true, key: data.key };
  });
