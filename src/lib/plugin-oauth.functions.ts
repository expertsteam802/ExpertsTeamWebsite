import { randomBytes } from "node:crypto";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { assertPluginConnectionAllowed } from "@/lib/plugin-access-policy.server";

export const beginGitHubPluginOAuth = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({ projectId: z.string().uuid().optional() }).parse(input))
  .handler(async ({ data, context }) => {
    await assertPluginConnectionAllowed("github", context.userId);
    const clientId = process.env["GITHUB_APP_CLIENT_ID"] || process.env["GITHUB_OAUTH_CLIENT_ID"];
    if (!clientId) throw new Error("GitHub plugin is not configured yet. Add GITHUB_APP_CLIENT_ID and GITHUB_APP_CLIENT_SECRET (or the legacy GitHub OAuth credentials) to the production server environment.");
    if (!(process.env["GITHUB_APP_CLIENT_SECRET"] || process.env["GITHUB_OAUTH_CLIENT_SECRET"])) throw new Error("GitHub App client secret is missing. Add GITHUB_APP_CLIENT_SECRET to enable project ownership transfer.");
    const { createPluginOAuthState, pluginOAuthRedirect } = await import("@/lib/plugin-oauth.server");
    const state = createPluginOAuthState("github", context.userId, undefined, data.projectId ? "/studio/" + data.projectId : "/devstudio");
    const url = new URL("https://github.com/login/oauth/authorize");
    url.searchParams.set("client_id", clientId);
    url.searchParams.set("redirect_uri", pluginOAuthRedirect("github"));
    if (!process.env["GITHUB_APP_CLIENT_ID"]) url.searchParams.set("scope", "repo workflow delete_repo admin:repo_hook read:org read:user user:email offline_access");
    url.searchParams.set("state", state);
    return { url: url.toString() };
  });

export const beginSupabasePluginOAuth = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({ organizationSlug: z.string().trim().max(100).optional(), projectId: z.string().uuid().optional() }).parse(input))
  .handler(async ({ data, context }) => {
    await assertPluginConnectionAllowed("supabase", context.userId);
    const clientId = process.env["SUPABASE_OAUTH_CLIENT_ID"];
    if (!clientId) throw new Error("Supabase Management OAuth is not configured yet. Register the ExpertsTeam integration in Supabase and add SUPABASE_OAUTH_CLIENT_ID and SUPABASE_OAUTH_CLIENT_SECRET.");
    if (!process.env["SUPABASE_OAUTH_CLIENT_SECRET"]) throw new Error("Supabase OAuth client secret is missing.");
    const { createPluginOAuthState, pluginOAuthRedirect, supabaseOAuthChallenge } = await import("@/lib/plugin-oauth.server");
    const verifier = randomBytes(48).toString("base64url");
    const state = createPluginOAuthState("supabase", context.userId, verifier, data.projectId ? "/studio/" + data.projectId : "/devstudio");
    const url = new URL("https://api.supabase.com/v1/oauth/authorize");
    url.searchParams.set("client_id", clientId);
    url.searchParams.set("redirect_uri", pluginOAuthRedirect("supabase"));
    url.searchParams.set("response_type", "code");
    url.searchParams.set("state", state);
    url.searchParams.set("code_challenge", supabaseOAuthChallenge(verifier));
    url.searchParams.set("code_challenge_method", "S256");
    if (data.organizationSlug) url.searchParams.set("organization_slug", data.organizationSlug);
    return { url: url.toString() };
  });

export const beginVercelPluginOAuth = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({ installationId: z.string().regex(/^icfg_[A-Za-z0-9]+$/).optional() }).parse(input))
  .handler(async ({ data, context }) => {
    await assertPluginConnectionAllowed("vercel", context.userId, data.installationId);
    let installationId = data.installationId;
    if (!installationId) {
      // Vercel permits one integration installation per account/team scope.
      // Reuse the latest known installation for subsequent ExpertsTeam users
      // instead of forcing Vercel to create a duplicate installation.
      const { data: existing } = await supabaseAdmin.from("user_plugin_connections")
        .select("provider_account_id").eq("provider", "vercel").eq("status", "connected")
        .like("provider_account_id", "icfg_%").order("updated_at", { ascending: false }).limit(1).maybeSingle();
      if (existing?.provider_account_id?.startsWith("icfg_")) installationId = existing.provider_account_id;
    }
    await assertPluginConnectionAllowed("vercel", context.userId, installationId);
    const clientId = process.env["VERCEL_INTEGRATION_CLIENT_ID"];
    if (!clientId || !process.env["VERCEL_INTEGRATION_CLIENT_SECRET"]) {
      throw new Error("Vercel integration is not configured. Add VERCEL_INTEGRATION_CLIENT_ID and VERCEL_INTEGRATION_CLIENT_SECRET.");
    }
    const { createPluginOAuthState, pluginOAuthRedirect } = await import("@/lib/plugin-oauth.server");
    const state = createPluginOAuthState("vercel", context.userId, undefined, undefined, installationId);
    const slug = process.env["VERCEL_INTEGRATION_SLUG"];
    if (!slug) throw new Error("Add VERCEL_INTEGRATION_SLUG from your Vercel integration settings.");
    const url = new URL("https://vercel.com/integrations/" + encodeURIComponent(slug) + "/new");
    url.searchParams.set("state", state);
    return { url: url.toString(), reusedInstallation: Boolean(installationId) };
  });

export const beginNetlifyPluginOAuth = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({}).parse(input))
  .handler(async ({ context }) => {
    await assertPluginConnectionAllowed("netlify", context.userId);
    const clientId = process.env["NETLIFY_OAUTH_CLIENT_ID"];
    if (!clientId || !process.env["NETLIFY_OAUTH_CLIENT_SECRET"]) {
      throw new Error("Netlify OAuth is not configured. Add NETLIFY_OAUTH_CLIENT_ID and NETLIFY_OAUTH_CLIENT_SECRET to the production server environment.");
    }
    const { createPluginOAuthState, pluginOAuthRedirect } = await import("@/lib/plugin-oauth.server");
    const state = createPluginOAuthState("netlify", context.userId);
    const url = new URL("https://app.netlify.com/authorize");
    url.searchParams.set("client_id", clientId);
    url.searchParams.set("response_type", "token");
    url.searchParams.set("redirect_uri", pluginOAuthRedirect("netlify"));
    url.searchParams.set("state", state);
    return { url: url.toString() };
  });


export const beginInstaBoxPluginOAuth = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({ projectId: z.string().uuid().optional() }).parse(input))
  .handler(async ({ data, context }) => {
    await assertPluginConnectionAllowed("instabox", context.userId);
    const clientId = process.env["INSTABOX_OAUTH_CLIENT_ID"];
    if (!clientId) throw new Error("InstaBox OAuth is not configured yet. Publish the DevStudio OAuth app in InstaBox and add INSTABOX_OAUTH_CLIENT_ID to the production server environment.");
    const { createPluginOAuthState, pluginOAuthRedirect, supabaseOAuthChallenge } = await import("@/lib/plugin-oauth.server");
    const verifier = randomBytes(48).toString("base64url");
    const state = createPluginOAuthState("instabox", context.userId, verifier, data.projectId ? "/studio/" + data.projectId : "/devstudio");
    const url = new URL("https://api.instabox.sh/oauth/authorize");
    url.searchParams.set("response_type", "code");
    url.searchParams.set("client_id", clientId);
    url.searchParams.set("redirect_uri", pluginOAuthRedirect("instabox"));
    url.searchParams.set("scope", "machines:read machines:write machines:delete");
    url.searchParams.set("state", state);
    url.searchParams.set("code_challenge", supabaseOAuthChallenge(verifier));
    url.searchParams.set("code_challenge_method", "S256");
    return { url: url.toString() };
  });

export const beginGoogleDrivePluginOAuth = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({}).parse(input))
  .handler(async ({ context }) => {
    await assertPluginConnectionAllowed("google_drive", context.userId);
    const clientId = process.env["GOOGLE_DRIVE_OAUTH_CLIENT_ID"];
    const clientSecret = process.env["GOOGLE_DRIVE_OAUTH_CLIENT_SECRET"];
    if (!clientId || !clientSecret) {
      throw new Error("Google Drive is not configured yet. Add GOOGLE_DRIVE_OAUTH_CLIENT_ID and GOOGLE_DRIVE_OAUTH_CLIENT_SECRET to the production server environment.");
    }
    const { createPluginOAuthState, pluginOAuthRedirect } = await import("@/lib/plugin-oauth.server");
    const state = createPluginOAuthState("google_drive", context.userId);
    const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    url.searchParams.set("client_id", clientId);
    url.searchParams.set("redirect_uri", pluginOAuthRedirect("google_drive"));
    url.searchParams.set("response_type", "code");
    url.searchParams.set("scope", "openid email profile https://www.googleapis.com/auth/drive.file");
    url.searchParams.set("access_type", "offline");
    url.searchParams.set("prompt", "consent");
    url.searchParams.set("include_granted_scopes", "true");
    url.searchParams.set("state", state);
    return { url: url.toString() };
  });

const pluginAccessTokenInput = z.object({
  provider: z.enum(["github", "supabase", "vercel"]),
  token: z.string().trim().min(20).max(5000),
  teamId: z.string().trim().max(100).optional(),
});

export const connectPluginAccessToken = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => pluginAccessTokenInput.parse(input))
  .handler(async ({ data, context }) => {
    await assertPluginConnectionAllowed(data.provider, context.userId);
    let providerAccountId = "personal-access-token";
    let displayName = "";
    let username: string | null = null;
    const teamId = data.teamId ?? null;

    if (data.provider === "github") {
      const response = await fetch("https://api.github.com/user", {
        headers: {
          Authorization: "Bearer " + data.token,
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
          "User-Agent": "ExpertsTeam-Plugin-Center",
        },
        signal: AbortSignal.timeout(20000),
      });
      const profile = await response.json().catch(() => ({})) as {
        id?: number;
        login?: string;
        name?: string | null;
        message?: string;
      };
      if (!response.ok || !profile.id || !profile.login) {
        throw new Error("GitHub token validation failed: " + (profile.message || "Check the token and its repository permissions."));
      }
      providerAccountId = String(profile.id);
      displayName = profile.name || profile.login;
      username = profile.login;
    } else if (data.provider === "supabase") {
      const response = await fetch("https://api.supabase.com/v1/projects", {
        headers: { Authorization: "Bearer " + data.token, Accept: "application/json" },
        signal: AbortSignal.timeout(20000),
      });
      const body = await response.json().catch(() => ({})) as unknown;
      if (!response.ok || !Array.isArray(body)) {
        const errorBody = body && typeof body === "object" ? body as Record<string, unknown> : {};
        throw new Error("Supabase Personal Access Token validation failed: " + (typeof errorBody.message === "string" ? errorBody.message : "Check the token."));
      }
      displayName = "Supabase Management API";
      username = "Personal Access Token";
    } else {
      const response = await fetch("https://api.vercel.com/v2/user", {
        headers: { Authorization: "Bearer " + data.token, Accept: "application/json" },
        signal: AbortSignal.timeout(20000),
      });
      const body = await response.json().catch(() => ({})) as {
        user?: { id?: string; username?: string; name?: string };
        error?: { message?: string };
      };
      if (!response.ok || !body.user?.id) {
        throw new Error("Vercel token validation failed: " + (body.error?.message || "Check the token."));
      }
      // Keep manually supplied PATs separate from Marketplace OAuth installations.
      providerAccountId = "personal-access-token:" + body.user.id + ":" + (teamId ?? "personal");
      displayName = body.user.name || body.user.username || "Vercel";
      username = body.user.username ?? null;
    }

    await assertPluginConnectionAllowed(data.provider, context.userId, providerAccountId);
    const { error } = await supabaseAdmin.rpc("store_plugin_oauth_connection", {
      p_user_id: context.userId,
      p_provider: data.provider,
      p_display_name: displayName,
      p_provider_account_id: providerAccountId,
      p_provider_username: username ?? providerAccountId,
      p_scopes: ["personal_access_token"],
      p_token_payload: {
        access_token: data.token,
        token_type: "Bearer",
        team_id: teamId,
        auth_method: "personal_access_token",
      },
    });
    if (error) throw new Error("Could not securely save this token in Supabase Vault: " + error.message);
    return { provider: data.provider, displayName, teamId };
  });
