import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { pluginOAuthRedirect, verifyPluginOAuthState } from "@/lib/plugin-oauth.server";
import { assertPluginConnectionAllowed } from "@/lib/plugin-access-policy.server";

function popup(url: URL, result: { success: boolean; error?: string }, returnTo = "/devstudio") {
  const payload = JSON.stringify({ type: "experts-plugin-oauth", provider: "vercel", ...result }).replace(/</g, "\\u003c");
  const origin = JSON.stringify(url.origin);
  const fallback = JSON.stringify(result.success
    ? returnTo + "?plugin_connected=vercel"
    : returnTo + "?plugin_error=" + encodeURIComponent(result.error || "Vercel connection failed"));
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Vercel connection</title></head><body><p>Finishing Vercel connection…</p><script>(function(){var r=${payload};if(window.opener&&!window.opener.closed){window.opener.postMessage(r,${origin});window.close();}else{window.location.replace(${fallback});}})();</script></body></html>`;
  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; script-src 'unsafe-inline'; base-uri 'none'" } });
}

export const Route = createFileRoute("/api/plugins/vercel/callback")({
  server: { handlers: { GET: async ({ request }) => {
    const url = new URL(request.url);
    const providerError = url.searchParams.get("error");
    if (providerError) return popup(url, { success: false, error: url.searchParams.get("error_description") || providerError });
    const code = url.searchParams.get("code") ?? "";
    const state = url.searchParams.get("state") ?? "";
    if (!code || !state) return popup(url, { success: false, error: "Vercel did not return an authorization code and state." });
    let returnTo = "/devstudio";
    try {
      const signed = verifyPluginOAuthState(state, "vercel");
      returnTo = signed.returnTo ?? returnTo;
      const clientId = process.env["VERCEL_INTEGRATION_CLIENT_ID"];
      const clientSecret = process.env["VERCEL_INTEGRATION_CLIENT_SECRET"];
      if (!clientId || !clientSecret) throw new Error("Vercel OAuth is not configured.");
      const response = await fetch("https://api.vercel.com/v2/oauth/access_token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
        body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, code, redirect_uri: pluginOAuthRedirect("vercel") }),
        signal: AbortSignal.timeout(20000),
      });
      const token = await response.json() as { access_token?: string; token_type?: string; expires_in?: number; installation_id?: string; user_id?: string; team_id?: string | null; scope?: string; error?: string; message?: string; error_description?: string };
      if (!response.ok || !token.access_token) throw new Error(token.error_description || token.message || token.error || "Vercel token exchange failed.");
      const returnedConfigurationId = url.searchParams.get("configurationId");
      const installationId = token.installation_id || returnedConfigurationId || signed.installationId;
      if (!installationId || !installationId.startsWith("icfg_")) {
        throw new Error("Vercel did not return an installation ID. Check that this is the correct Vercel integration callback and reconnect after fixing its configuration.");
      }
      if (signed.installationId && installationId !== signed.installationId) {
        throw new Error("Vercel returned a different installation than the one selected. Please reconnect and choose the correct account.");
      }
      if (returnedConfigurationId && returnedConfigurationId !== installationId) {
        throw new Error("Vercel configuration ID did not match the authorized installation.");
      }
      await assertPluginConnectionAllowed("vercel", signed.userId, installationId);
      // Never use the deprecated authorization-code token for Vercel API calls.
      // Mint the supported short-lived installation token immediately.
      const shortTokenResponse = await fetch("https://api.vercel.com/v2/oauth/access_token", {
        method: "POST",
        headers: {
          Authorization: "Basic " + Buffer.from(clientId + ":" + clientSecret).toString("base64"),
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
        },
        body: new URLSearchParams({
          grant_type: "client_credentials",
          installation_id: installationId,
        }),
        signal: AbortSignal.timeout(15000),
      });
      const shortToken = await shortTokenResponse.json() as {
        access_token?: string;
        token_type?: string;
        expires_in?: number;
        installation_id?: string;
        user_id?: string;
        team_id?: string | null;
        scope?: string;
        error?: { code?: string; message?: string };
      };
      if (!shortTokenResponse.ok || !shortToken.access_token) {
        const code = shortToken.error?.code ?? "";
        const message = shortToken.error?.message ?? "Vercel could not issue a short-lived installation token.";
        if (code === "unauthorized_client") {
          throw new Error("Enable short-lived Access Tokens for the ExpertsTeam integration in Vercel, then reconnect. Vercel rejected the client_credentials grant.");
        }
        throw new Error("Vercel installation token setup failed (" + (code || shortTokenResponse.status) + "): " + message);
      }
      if (shortToken.installation_id && shortToken.installation_id !== installationId) {
        throw new Error("Vercel returned a token for a different installation. Please reconnect.");
      }
      if (!Number.isFinite(Number(shortToken.expires_in)) || Number(shortToken.expires_in) <= 0) {
        throw new Error("Vercel returned an invalid short-lived token lifetime.");
      }

      const profileResponse = await fetch("https://api.vercel.com/v2/user", { headers: { Authorization: "Bearer " + shortToken.access_token, Accept: "application/json" }, signal: AbortSignal.timeout(15000) });
      if (!profileResponse.ok) throw new Error("Vercel authorized the installation, but account verification failed.");
      const profile = await profileResponse.json() as { user?: { id?: string; username?: string; name?: string; email?: string } };
      const user = profile.user;
      if (!user?.id) throw new Error("Vercel returned an incomplete account profile.");
      const { data: connectionId, error } = await supabaseAdmin.rpc("store_plugin_oauth_connection", {
        p_user_id: signed.userId, p_provider: "vercel",
        p_display_name: (user.name || user.username || "Vercel") + ((shortToken.team_id ?? token.team_id) ? " · Team" : " · Personal"),
        // Vercel can issue a separate installation for each team/personal account.
        // Key by installation ID so connecting another team never overwrites this grant.
        p_provider_account_id: installationId,
        p_provider_username: user.username ?? user.email ?? user.id,
        p_scopes: (shortToken.scope || token.scope || "").split(/[ ,]+/).filter(Boolean),
        p_token_payload: {
          access_token: shortToken.access_token,
          token_type: shortToken.token_type ?? "Bearer",
          expires_at: Date.now() + Number(shortToken.expires_in) * 1000,
          team_id: shortToken.team_id ?? token.team_id ?? null,
          installation_id: installationId,
          user_id: shortToken.user_id ?? token.user_id ?? user.id,
          auth_method: "vercel_client_credentials",
        },
      });
      if (error || !connectionId) throw new Error("Could not securely save the Vercel connection: " + (error?.message || "No connection ID was returned."));
      // If Vercel issued a new installation ID after reinstalling or
      // reauthorizing, move existing Studio projects for this exact account/team
      // to the new connection. Never move projects belonging to another team.
      let relinkQuery = supabaseAdmin.from("project_vercel_links")
        .update({ connection_id: connectionId, updated_at: new Date().toISOString() })
        .eq("user_id", signed.userId)
        .neq("connection_id", connectionId);
      const relinkTeamId = shortToken.team_id ?? token.team_id ?? null;
      relinkQuery = relinkTeamId
        ? relinkQuery.eq("team_id", relinkTeamId)
        : relinkQuery.is("team_id", null);
      const { error: relinkError } = await relinkQuery;
      if (relinkError) {
        throw new Error("Vercel is connected, but existing Studio project links could not be moved to this installation. Open each affected project and reconnect its Vercel link.");
      }
      return popup(url, { success: true }, returnTo);
    } catch (error) {
      console.error("[Plugin OAuth] Vercel callback failed:", error);
      return popup(url, { success: false, error: error instanceof Error ? error.message : "Vercel connection failed" }, returnTo);
    }
  } } },
});
