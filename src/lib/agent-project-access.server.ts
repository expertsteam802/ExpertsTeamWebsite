type AppSupabase = typeof import("@/integrations/supabase/client").supabase;

/** Server-only project ownership check shared by Agent Studio server actions. */
export async function assertProjectOwnership(
  supabase: AppSupabase,
  projectId: string,
  userId: string,
): Promise<string> {
  const { data, error } = await supabase
    .from("agent_projects")
    .select("id,user_id")
    .eq("id", projectId)
    .maybeSingle();
  if (error) throw new Error("Could not verify project access.");
  if (!data) throw new Error("This project is not available in your account.");
  if (data.user_id === userId) return data.user_id;
  const { data: creatorRole, error: roleError } = await supabase.rpc("has_role", {
    _user_id: userId,
    _role: "creator",
  });
  if (roleError || !creatorRole) throw new Error("This project is not available in your account.");
  return data.user_id;
}
