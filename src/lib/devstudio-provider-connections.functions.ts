/* eslint-disable @typescript-eslint/no-explicit-any */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { parseUpstashRestUrl } from "@/lib/devstudio-provider-connections.utils";

const providerSchema = z.enum(["daytona", "upstash"]);

export const getDevStudioProviderConnections = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({}).parse(input))
  .handler(async ({ context }) => {
    const sharedKey = process.env.DAYTONA_API_KEY?.trim();
    let daytona: { provider: string; display_name: string; endpoint_host: string; managed: boolean } | null = null;
    let daytonaError: string | null = null;
    if (sharedKey) {
      const response = await fetch("https://app.daytona.io/api/api-keys/current", {
        headers: { Authorization: "Bearer " + sharedKey, Accept: "application/json" },
        redirect: "error",
        signal: AbortSignal.timeout(10000),
      }).catch(() => null);
      if (response?.ok) {
        daytona = { provider: "daytona", display_name: "ExpertsTeam shared Daytona", endpoint_host: "app.daytona.io", managed: true };
      } else {
        daytonaError = response?.status === 401 || response?.status === 403
          ? "The shared Daytona API key was rejected. Update DAYTONA_API_KEY in Vercel and redeploy."
          : "The shared Daytona API could not be reached. Check the Vercel environment and try again.";
      }
    } else {
      daytonaError = "Shared Daytona is not configured in the server environment.";
    }

    // Only retrieve this signed-in member's Redis credentials. Personal Daytona
    // credentials are intentionally ignored by the platform-managed runtime.
    const { data, error } = await (supabaseAdmin as any).from("user_devstudio_provider_credentials")
      .select("provider,display_name,endpoint_host,updated_at")
      .eq("user_id", context.userId)
      .eq("provider", "upstash")
      .maybeSingle();
    if (error) throw new Error("Could not load DevStudio connections.");
    return {
      daytona,
      daytonaError,
      upstash: data ?? null,
    };
  });
export const saveDevStudioProviderConnection = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.discriminatedUnion("provider", [
    z.object({ provider: z.literal("daytona"), apiKey: z.string().trim().min(12).max(4096) }),
    z.object({ provider: z.literal("upstash"), restUrl: z.string().trim().min(10).max(500), restToken: z.string().trim().min(8).max(4096) }),
  ]).parse(input))
  .handler(async ({ data, context }) => {
    if (data.provider === "daytona") throw new Error("Daytona is managed by ExpertsTeam. Configure DAYTONA_API_KEY in Vercel; personal Daytona keys are not accepted.");
    let displayName = "";
    let endpointHost = "";
    let credentials: Record<string, string>;
    if (data.provider === "daytona") {
      const response = await fetch("https://app.daytona.io/api/api-keys/current", {
        headers: { Authorization: "Bearer " + data.apiKey, Accept: "application/json" },
        redirect: "error",
        signal: AbortSignal.timeout(12000),
      }).catch(() => null);
      if (!response?.ok) throw new Error(response?.status === 401 ? "Daytona rejected this API key. Check it in your Daytona dashboard." : "Could not verify this Daytona API key. Try again.");
      const details = await response.json().catch(() => ({})) as Record<string, unknown>;
      displayName = typeof details.name === "string" ? details.name : "Daytona API key";
      endpointHost = "app.daytona.io";
      credentials = { apiKey: data.apiKey };
    } else {
      const restUrl = parseUpstashRestUrl(data.restUrl);
      const response = await fetch(restUrl + "/ping", {
        method: "POST",
        headers: { Authorization: "Bearer " + data.restToken, Accept: "application/json" },
        redirect: "error",
        signal: AbortSignal.timeout(12000),
      }).catch(() => null);
      if (!response?.ok) throw new Error(response?.status === 401 ? "Upstash rejected this REST token." : "Could not reach your Upstash Redis database. Check the REST URL and token.");
      const result = await response.json().catch(() => ({})) as { result?: unknown };
      if (typeof result.result !== "string" || result.result.toUpperCase() !== "PONG") {
        throw new Error("Upstash responded, but its Redis PING check did not return PONG.");
      }
      const parsed = new URL(restUrl);
      displayName = parsed.hostname.split(".")[0] || "Upstash Redis";
      endpointHost = parsed.hostname;
      credentials = { restUrl, restToken: data.restToken };
    }
    const { error } = await (supabaseAdmin as any).rpc("save_user_devstudio_provider_credential", {
      p_user_id: context.userId,
      p_provider: data.provider,
      p_display_name: displayName,
      p_endpoint_host: endpointHost,
      p_credentials: credentials,
    });
    if (error) throw new Error("Connection verified but could not be saved securely: " + error.message);
    return { provider: data.provider, displayName, endpointHost, verified: true };
  });

export const disconnectDevStudioProvider = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({ provider: providerSchema }).parse(input))
  .handler(async ({ data, context }) => {
    if (data.provider === "daytona") return { disconnected: false, managed: true };
    const { data: removed, error } = await (supabaseAdmin as any).rpc("delete_user_devstudio_provider_credential", {
      p_user_id: context.userId,
      p_provider: data.provider,
    });
    if (error) throw new Error("Could not disconnect " + data.provider + ": " + error.message);
    if (!removed) return { disconnected: false };
    return { disconnected: true };
  });

export const attachUpstashToProject = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({ projectId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { assertProjectOwnership } = await import("@/lib/agent-project-access.server");
    const ownerUserId = await assertProjectOwnership(context.supabase, data.projectId, context.userId);
    if (ownerUserId !== context.userId) throw new Error("Only the project owner can attach their Upstash database.");
    const { getUserDevStudioProviderCredential } = await import("./devstudio-provider-credentials.server");
    const credential = await getUserDevStudioProviderCredential(context.userId, "upstash");
    if (!credential?.restUrl || !credential.restToken) throw new Error("Connect Upstash before adding it to this project.");
    const { saveProjectEnvironmentVariable } = await import("./project-secrets.server");
    const secretsDb = context.supabase as any;
    await saveProjectEnvironmentVariable(secretsDb, ownerUserId, data.projectId, "UPSTASH_REDIS_REST_URL", credential.restUrl);
    await saveProjectEnvironmentVariable(secretsDb, ownerUserId, data.projectId, "UPSTASH_REDIS_REST_TOKEN", credential.restToken);
    return { attached: true, variables: ["UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN"] };
  });

export const detachUpstashFromProject = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({ projectId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { assertProjectOwnership } = await import("@/lib/agent-project-access.server");
    const ownerUserId = await assertProjectOwnership(context.supabase, data.projectId, context.userId);
    if (ownerUserId !== context.userId) throw new Error("Only the project owner can remove Upstash from this project.");
    const { deleteProjectEnvironmentVariable } = await import("./project-secrets.server");
    const secretsDb = context.supabase as any;
    await deleteProjectEnvironmentVariable(secretsDb, ownerUserId, data.projectId, "UPSTASH_REDIS_REST_URL");
    await deleteProjectEnvironmentVariable(secretsDb, ownerUserId, data.projectId, "UPSTASH_REDIS_REST_TOKEN");
    return { detached: true };
  });
