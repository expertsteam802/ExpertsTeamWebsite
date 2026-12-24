import { supabaseAdmin } from "@/integrations/supabase/client.server";

export type PluginProvider = "github" | "supabase" | "vercel" | "netlify" | "stripe" | "figma" | "google_drive" | "instabox";

export async function assertPluginConnectionAllowed(provider: PluginProvider, userId: string, accountId?: string | null) {
  const { data, error } = await supabaseAdmin.from("plugin_connection_blocks")
    .select("scope,target_id,reason").eq("provider", provider);
  if (error) throw new Error("Could not verify integration access policy. Please retry.");
  const blocks = data ?? [];
  const blocked = blocks.find((item) =>
    (item.scope === "provider" && item.target_id == null) ||
    (item.scope === "user" && item.target_id === userId) ||
    (item.scope === "account" && Boolean(accountId) && item.target_id === accountId)
  );
  if (blocked) {
    const reason = typeof blocked.reason === "string" && blocked.reason.trim() ? " Reason: " + blocked.reason.trim() : "";
    throw new Error("This " + provider + " connection is currently restricted by ExpertsTeam administration." + reason);
  }
}

export async function requireIntegrationManager(userId: string) {
  const { data, error } = await supabaseAdmin.from("user_roles").select("role").eq("user_id", userId);
  if (error) throw new Error("Could not verify dashboard permissions.");
  if (!(data ?? []).some((row) => row.role === "admin" || row.role === "creator")) {
    throw new Error("Only an admin or creator can manage integration access.");
  }
}
