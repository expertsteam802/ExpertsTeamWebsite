import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { pluginOAuthRedirect, verifyPluginOAuthState } from "@/lib/plugin-oauth.server";
import { assertPluginConnectionAllowed } from "@/lib/plugin-access-policy.server";

function popup(url: URL, result: { success: boolean; error?: string }, fallback: string) {
  const payload = JSON.stringify({ type: "experts-plugin-oauth", provider: "instabox", ...result }).replace(/</g, "\\u003c");
  const origin = JSON.stringify(url.origin);
  const target = JSON.stringify(fallback);
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>InstaBox connection</title></head><body><p>Finishing InstaBox connection…</p><script>(function(){var r=${payload};if(window.opener&&!window.opener.closed){window.opener.postMessage(r,${origin});window.close();}else{window.location.replace(${target});}})();</script></body></html>`;
  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; script-src 'unsafe-inline'; base-uri 'none'" } });
}

export const Route = createFileRoute("/api/plugins/instabox/callback")({
  server: { handlers: { GET: async ({ request }) => {
    const url = new URL(request.url);
    const providerError = url.searchParams.get("error");
    const issuer = url.searchParams.get("iss");
    const errorDescription = url.searchParams.get("error_description") || providerError || "InstaBox authorization failed.";
    const code = url.searchParams.get("code") ?? "";
    const state = url.searchParams.get("state") ?? "";
    let fallback = "/devstudio";
    try {
      if (state) {
        const signed = verifyPluginOAuthState(state, "instabox");
      await assertPluginConnectionAllowed("instabox", signed.userId);
        if (signed.returnTo) fallback = signed.returnTo;
      }
    } catch { /* Invalid state is rejected below. */ }
    if (issuer !== "https://api.instabox.sh") return popup(url, { success: false, error: "InstaBox issuer validation failed. Please reconnect." }, fallback);
    if (providerError) {
      try { verifyPluginOAuthState(state, "instabox"); } catch { return popup(url, { success: false, error: "InstaBox OAuth state validation failed." }, fallback); }
      return popup(url, { success: false, error: errorDescription }, fallback + "?plugin_error=" + encodeURIComponent(errorDescription));
    }
    if (!code || !state) return popup(url, { success: false, error: "InstaBox did not return an authorization code and state." }, fallback);
    try {
      const signed = verifyPluginOAuthState(state, "instabox");
      if (!signed.codeVerifier) throw new Error("The InstaBox PKCE verifier is missing. Please connect again.");
      const clientId = process.env["INSTABOX_OAUTH_CLIENT_ID"];
      if (!clientId) throw new Error("InstaBox OAuth client ID is not configured.");
      const tokenResponse = await fetch("https://api.instabox.sh/oauth/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
        body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: pluginOAuthRedirect("instabox"), client_id: clientId, code_verifier: signed.codeVerifier }),
        signal: AbortSignal.timeout(15000),
      });
      const token = await tokenResponse.json() as { access_token?: string; refresh_token?: string; expires_in?: number; token_type?: string; scope?: string; error?: string; error_description?: string };
      if (!tokenResponse.ok || !token.access_token || !token.refresh_token) throw new Error(token.error_description || token.error || "InstaBox token exchange failed.");
      await assertPluginConnectionAllowed("instabox", signed.userId, "oauth-workspace-grant");
      // InstaBox binds the OAuth grant to the single workspace selected on its consent screen.
      // Do not call GET /v1/orgs here: OAuth grants cannot enumerate workspace membership.
      const { error } = await supabaseAdmin.rpc("store_plugin_oauth_connection", {
        p_user_id: signed.userId, p_provider: "instabox",
        p_display_name: "InstaBox workspace",
        p_provider_account_id: "oauth-workspace-grant",
        p_provider_username: "Connected workspace",
        p_scopes: token.scope ? token.scope.split(/\s+/).filter(Boolean) : ["machines:read", "machines:write", "machines:delete"],
        p_token_payload: { access_token: token.access_token, refresh_token: token.refresh_token, token_type: token.token_type || "Bearer", expires_at: Date.now() + Number(token.expires_in || 3600) * 1000, auth_method: "oauth_pkce" },
      });
      if (error) throw new Error("Could not securely save the InstaBox connection: " + error.message);
      return popup(url, { success: true }, fallback + "?plugin_connected=instabox");
    } catch (error) {
      console.error("[Plugin OAuth] InstaBox callback failed:", error);
      const message = error instanceof Error ? error.message : "InstaBox connection failed.";
      return popup(url, { success: false, error: message }, fallback + "?plugin_error=" + encodeURIComponent(message));
    }
  } } },
});
