/* eslint-disable @typescript-eslint/no-explicit-any */
import { supabaseAdmin } from "@/integrations/supabase/client.server";

export type DevStudioProviderCredential = {
  apiKey?: string;
  restUrl?: string;
  restToken?: string;
};

export async function getUserDevStudioProviderCredential(
  _userId: string,
  provider: "daytona" | "upstash",
): Promise<DevStudioProviderCredential | null> {
  // Daytona is platform-managed. Never read a member's stored Daytona key:
  // every member uses the server-only Vercel secret, with per-user/project
  // sandbox names and ownership checks enforced by the terminal actions.
  if (provider === "daytona") {
    const apiKey = process.env.DAYTONA_API_KEY?.trim();
    if (!apiKey) throw new Error("The shared Daytona runtime is not configured. Add DAYTONA_API_KEY to the Vercel server environment and redeploy.");
    return { apiKey };
  }

  const { data, error } = await (supabaseAdmin as any).rpc("get_user_devstudio_provider_credential", {
    p_user_id: userId,
    p_provider: provider,
  });
  if (error) throw new Error("Could not securely load your " + provider + " connection.");
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const value = data as Record<string, unknown>;
  if (provider === "upstash" && typeof value.restUrl === "string" && typeof value.restToken === "string") {
    return { restUrl: value.restUrl, restToken: value.restToken };
  }
  throw new Error("Your saved " + provider + " connection is incomplete. Reconnect it.");
}
