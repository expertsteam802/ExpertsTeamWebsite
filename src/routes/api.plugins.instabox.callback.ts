import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { pluginOAuthRedirect, verifyPluginOAuthState } from "@/lib/plugin-oauth.server";

function popup(url: URL, result: { success: boolean; error?: string }) {
  const payload = JSON.stringify({ type: "experts-plugin-oauth", provider: "instabox", ...result }).replace(/</g, "\\u003c");
  const origin = JSON.stringify(url.origin);
  const fallback = JSON.stringify(result.success
    ? "/connections?plugin_connected=instabox"
    : "/connections?plugin_error=" + encodeURIComponent(result.error || "InstaBox connection failed"));
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>InstaBox connection</title></head><body><p>Finishing InstaBox connection…</p><script>(function(){var r=${payload};if(window.opener&&!window.opener.closed){window.opener.postMessage(r,${origin});window.close();}else{window.location.replace(${fallback});}})();</script></body></html>`;
  return new Response(html, { headers: {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; script-src 'unsafe-inline'; base-uri 'none'",
  }});
}

export const Route = createFileRoute("/api/plugins/instabox/callback")({
  server: { handlers: { GET: async ({ request }) => {
    const url = new URL(request.url);
    const state = url.searchParams.get("state") ?? "";
    const code = url.searchParams.get("code") ?? "";
    const issuer = url.searchParams.get("iss") ?? "";
    const providerError = url.searchParams.get("error");
    if (!state) return popup(url, { success: false, error: "InstaBox did not return OAuth state." });

    try {
      const signed = verifyPluginOAuthState(state, "instabox");
      if (issuer !== "https://api.instabox.sh") throw new Error("InstaBox OAuth issuer did not match the expected API.");
      if (providerError) throw new Error(url.searchParams.get("error_description") || providerError);
      if (!code || !signed.codeVerifier) throw new Error("InstaBox did not return an authorization code or PKCE verifier.");

      const clientId = process.env["INSTABOX_OAUTH_CLIENT_ID"];
      const clientSecret = process.env["INSTABOX_OAUTH_CLIENT_SECRET"];
      if (!clientId || !clientSecret) throw new Error("InstaBox OAuth is not configured on ExpertsTeam yet.");

      const tokenResponse = await fetch("https://api.instabox.sh/oauth/token", {
        method: "POST",
        headers: {
          Authorization: "Basic " + Buffer.from(clientId + ":" + clientSecret).toString("base64"),
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
        },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code,
          redirect_uri: pluginOAuthRedirect("instabox"),
          code_verifier: signed.codeVerifier,
        }),
        signal: AbortSignal.timeout(15000),
      });
      const token = await tokenResponse.json().catch(() => ({})) as {
        access_token?: string; refresh_token?: string; expires_in?: number;
        token_type?: string; scope?: string; error?: string; error_description?: string;
      };
      if (!tokenResponse.ok || !token.access_token || !token.refresh_token) {
        throw new Error(token.error_description || token.error || "InstaBox token exchange failed.");
      }

      const meResponse = await fetch("https://api.instabox.sh/v1/me", {
        headers: { Authorization: "Bearer " + token.access_token, Accept: "application/json" },
        signal: AbortSignal.timeout(15000),
      });
      const me = await meResponse.json().catch(() => ({})) as { orgId?: string; orgName?: string; name?: string; email?: string };
      if (!meResponse.ok || !me.orgId) throw new Error("InstaBox connected, but its workspace identity could not be verified.");
      const approvedScopes = (token.scope || "").split(/\\s+/).filter(Boolean);
      const requiredScopes = ["machines:read", "machines:write", "machines:delete"];
      const missing = requiredScopes.filter((scope) => !approvedScopes.includes(scope));
      if (missing.length) throw new Error("InstaBox authorization is missing required permissions: " + missing.join(", ") + ". Reconnect and approve them.");

      const { error } = await supabaseAdmin.rpc("store_plugin_oauth_connection", {
        p_user_id: signed.userId,
        p_provider: "instabox",
        p_display_name: me.orgName || me.name || "InstaBox workspace",
        p_provider_account_id: me.orgId,
        p_provider_username: me.email || me.orgId,
        p_scopes: approvedScopes,
        p_token_payload: {
          access_token: token.access_token,
          refresh_token: token.refresh_token,
          token_type: token.token_type || "Bearer",
          expires_at: Date.now() + Number(token.expires_in || 3600) * 1000,
          org_id: me.orgId,
          auth_method: "oauth_pkce",
        },
      });
      if (error) throw new Error("Could not securely save the InstaBox connection: " + error.message);
      return popup(url, { success: true });
    } catch (error) {
      const message = error instanceof Error ? error.message : "InstaBox connection failed.";
      console.error("[Plugin OAuth] InstaBox callback failed:", message);
      return popup(url, { success: false, error: message });
    }
  } } },
});
