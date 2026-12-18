type AppSupabase = typeof import("@/integrations/supabase/client").supabase;

/** Server-only project ownership check shared by Agent Studio server actions. */
export async function assertProjectOwnership(
  supabase: AppSupabase,
  projectId: string,
  _userId: string,
): Promise<string> {
  // Owner and creator authorization are checked inside one SECURITY DEFINER RPC.
  // This avoids a project SELECT followed by a separate has_role request for
  // every server action while preserving the same access rules.
  const { data: ownerId, error } = await supabase.rpc("get_agent_project_owner", {
    p_project_id: projectId,
  });
  if (error || !ownerId) {
    throw new Error("This project is not available in your account.");
  }
  return ownerId;
}
