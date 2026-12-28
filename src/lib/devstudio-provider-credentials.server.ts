/* eslint-disable @typescript-eslint/no-explicit-any */
import { supabaseAdmin } from "@/integrations/supabase/client.server";

export type DevStudioProviderCredential = {
  apiKey?: string;
  restUrl?: string;
  restToken?: string;
};

export async function getUserDevStudioProviderCredential(
  userId: string,
  provider: "daytona" | "upstash",
): Promise<DevStudioProviderCredential | null> {
  // Prefer the server-managed Daytona key so the same managed API is available to every signed-in user.
  // The key remains server-only; per-user keys are used only when no shared key is configured.
  if (provider === "daytona" && process.env.DAYTONA_API_KEY?.trim()) {
    return { apiKey: process.env.DAYTONA_API_KEY.trim() };
  }
  const { data, error } = await (supabaseAdmin as any).rpc("get_user_devstudio_provider_credential", {
    p_user_id: userId,
    p_provider: provider,
  });
  if (error) throw new Error("Could not securely load your " + provider + " connection.");
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    // A server-managed Daytona key can be shared across signed-in DevStudio users.
    // It never leaves the server; every user still receives an isolated, disposable sandbox.
    if (provider === "daytona" && process.env.DAYTONA_API_KEY?.trim()) return { apiKey: process.env.DAYTONA_API_KEY.trim() };
    return null;
  }
  const value = data as Record<string, unknown>;
  if (provider === "daytona") {
    if (typeof value.apiKey === "string") return { apiKey: value.apiKey };
    if (process.env.DAYTONA_API_KEY?.trim()) return { apiKey: process.env.DAYTONA_API_KEY.trim() };
  }
  if (provider === "upstash" && typeof value.restUrl === "string" && typeof value.restToken === "string") {
    return { restUrl: value.restUrl, restToken: value.restToken };
  }
  throw new Error("Your saved " + provider + " connection is incomplete. Reconnect it.");
}
