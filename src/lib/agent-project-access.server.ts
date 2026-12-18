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

const userRoleCache = new WeakMap<object, Map<string, Promise<Set<string>>>>();

/**
 * Read all roles for one authenticated user in one query. Cache only against
 * this request's Supabase client instance so permissions never leak between
 * requests or remain stale across separate server-function calls.
 */
export async function getUserRoles(
  supabase: AppSupabase,
  userId: string,
): Promise<Set<string>> {
  const clientKey = supabase as object;
  let requestCache = userRoleCache.get(clientKey);
  if (!requestCache) {
    requestCache = new Map<string, Promise<Set<string>>>();
    userRoleCache.set(clientKey, requestCache);
  }

  const existing = requestCache.get(userId);
  if (existing) return existing;

  const pending = Promise.resolve(
    supabase.from("user_roles").select("role").eq("user_id", userId),
  )
    .then(({ data, error }) => {
      if (error) throw new Error("Could not verify your workspace permissions.");
      return new Set((data ?? []).map((row) => String(row.role)));
    })
    .catch((error: unknown) => {
      requestCache?.delete(userId);
      throw error;
    });

  requestCache.set(userId, pending);
  return pending;
}
