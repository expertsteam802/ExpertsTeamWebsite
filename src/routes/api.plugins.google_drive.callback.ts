import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { pluginOAuthRedirect, verifyPluginOAuthState } from "@/lib/plugin-oauth.server";
import { assertPluginConnectionAllowed } from "@/lib/plugin-access-policy.server";

function popup(url: URL, result: { success: boolean; error?: string }) {
  const payload = JSON.stringify({ type: "experts-plugin-oauth", provider: "google_drive", ...result }).replace(/</g, "\\u003c");
  const origin = JSON.stringify(url.origin);
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Google Drive connection</title></head><body><p>Finishing Google Drive connection…</p><script>(function(){var r=${payload};if(window.opener&&!window.opener.closed){window.opener.postMessage(r,${origin});window.close();}else{window.location.replace(r.success?"/devstudio?plugin_connected=google_drive":"/devstudio?plugin_error="+encodeURIComponent(r.error||"Google Drive connection failed"));}})();</script></body></html>`;
  return new Response(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; script-src 'unsafe-inline'; base-uri 'none'",
    },
  });
}

export const Route = createFileRoute("/api/plugins/google_drive/callback")({
  server: { handlers: { GET: async ({ request }) => {
    const url = new URL(request.url);
    const providerError = url.searchParams.get("error");
    if (providerError) return popup(url, { success: false, error: providerError });
    const code = url.searchParams.get("code") ?? "";
    const state = url.searchParams.get("state") ?? "";
    if (!code || !state) return popup(url, { success: false, error: "Google did not return an authorization code." });

    try {
      const signed = verifyPluginOAuthState(state, "google_drive");
      await assertPluginConnectionAllowed("google_drive", signed.userId);
      const clientId = process.env["GOOGLE_DRIVE_OAUTH_CLIENT_ID"];
      const clientSecret = process.env["GOOGLE_DRIVE_OAUTH_CLIENT_SECRET"];
      if (!clientId || !clientSecret) throw new Error("Google Drive OAuth is not configured on the server.");

      const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
        body: new URLSearchParams({
          code,
          client_id: clientId,
          client_secret: clientSecret,
          redirect_uri: pluginOAuthRedirect("google_drive"),
          grant_type: "authorization_code",
        }),
        signal: AbortSignal.timeout(20000),
      });
      const token = await tokenResponse.json() as {
        access_token?: string; refresh_token?: string; expires_in?: number; token_type?: string;
        scope?: string; error?: string; error_description?: string;
      };
      if (!tokenResponse.ok || !token.access_token) throw new Error(token.error_description || token.error || "Google token exchange failed.");

      const profileResponse = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
        headers: { Authorization: "Bearer " + token.access_token, Accept: "application/json" },
        signal: AbortSignal.timeout(15000),
      });
      if (!profileResponse.ok) throw new Error("Google authorized the connection, but account verification failed.");
      const profile = await profileResponse.json() as { sub?: string; email?: string; name?: string; picture?: string; email_verified?: boolean };
      if (!profile.sub || !profile.email || profile.email_verified !== true) throw new Error("Google did not return a verified account identity.");

      let refreshToken = token.refresh_token ?? null;
      if (!refreshToken) {
        const { data: existing } = await supabaseAdmin.from("user_plugin_connections")
          .select("id").eq("user_id", signed.userId).eq("provider", "google_drive")
          .eq("provider_account_id", profile.sub).maybeSingle();
        if (existing?.id) {
          const { data: saved } = await supabaseAdmin.rpc("get_user_plugin_connection_secret", {
            p_connection_id: existing.id, p_user_id: signed.userId,
          });
          const savedPayload = (saved as { token_payload?: Record<string, unknown> } | null)?.token_payload;
          if (typeof savedPayload?.refresh_token === "string") refreshToken = savedPayload.refresh_token;
        }
      }
      if (!refreshToken) throw new Error("Google did not issue offline access. Remove ExpertsTeam from your Google Account connections, then reconnect and approve access again.");
      await assertPluginConnectionAllowed("google_drive", signed.userId, profile.sub);

      const { error } = await supabaseAdmin.rpc("store_plugin_oauth_connection", {
        p_user_id: signed.userId,
        p_provider: "google_drive",
        p_display_name: profile.name || profile.email,
        p_provider_account_id: profile.sub,
        p_provider_username: profile.email,
        p_scopes: (token.scope || "").split(/[ ,]+/).filter(Boolean),
        p_token_payload: {
          access_token: token.access_token,
          refresh_token: refreshToken,
          token_type: token.token_type || "Bearer",
          expires_at: token.expires_in ? Date.now() + token.expires_in * 1000 : null,
          email: profile.email,
          account_id: profile.sub,
        },
      });
      if (error) throw new Error("Could not securely save Google Drive credentials: " + error.message);

      if (profile.picture) {
        const { error: avatarError } = await supabaseAdmin.from("user_plugin_connections")
          .update({ provider_avatar_url: profile.picture })
          .eq("user_id", signed.userId).eq("provider", "google_drive").eq("provider_account_id", profile.sub);
        if (avatarError) console.warn("[Plugin OAuth] Google Drive avatar metadata could not be saved:", avatarError.message);
      }
      return popup(url, { success: true });
    } catch (error) {
      console.error("[Plugin OAuth] Google Drive callback failed:", error);
      return popup(url, { success: false, error: error instanceof Error ? error.message : "Google Drive connection failed" });
    }
  } } },
});
