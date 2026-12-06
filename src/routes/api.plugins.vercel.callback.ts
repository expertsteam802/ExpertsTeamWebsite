import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { pluginOAuthRedirect, verifyPluginOAuthState } from "@/lib/plugin-oauth.server";

function popup(url: URL, result: { success: boolean; error?: string }) {
  const payload = JSON.stringify({ type: "experts-plugin-oauth", provider: "vercel", ...result }).replace(/</g, "\\u003c");
  const origin = JSON.stringify(url.origin);
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Vercel connection</title></head><body><p>Finishing Vercel connection…</p><script>(function(){var r=${payload};if(window.opener&&!window.opener.closed){window.opener.postMessage(r,${origin});window.close();}else{window.location.replace("/connections?plugin_connected=vercel");}})();</script></body></html>`;
  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "Content-Security-Policy": "default-src 'none'; script-src 'unsafe-inline'; base-uri 'none'" } });
}

export const Route = createFileRoute("/api/plugins/vercel/callback")({
  server: { handlers: { GET: async ({ request }) => {
    const url = new URL(request.url);
    const code = url.searchParams.get("code") ?? "";
    const state = url.searchParams.get("state") ?? "";
    if (!code || !state) return popup(url, { success: false, error: "Vercel did not return an authorization code." });
    try {
      const signed = verifyPluginOAuthState(state, "vercel");
      const clientId = process.env["VERCEL_INTEGRATION_CLIENT_ID"];
      const clientSecret = process.env["VERCEL_INTEGRATION_CLIENT_SECRET"];
      if (!clientId || !clientSecret) throw new Error("Vercel OAuth is not configured.");
      const response = await fetch("https://api.vercel.com/v2/oauth/access_token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
        body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, code, redirect_uri: pluginOAuthRedirect("vercel") }),
        signal: AbortSignal.timeout(20000),
      });
      const token = await response.json() as { access_token?: string; token_type?: string; installation_id?: string; user_id?: string; team_id?: string | null; error?: string; message?: string };
      if (!response.ok || !token.access_token) throw new Error(token.message || token.error || "Vercel token exchange failed.");
      const profileResponse = await fetch("https://api.vercel.com/v2/user", { headers: { Authorization: "Bearer " + token.access_token, Accept: "application/json" }, signal: AbortSignal.timeout(15000) });
      if (!profileResponse.ok) throw new Error("Vercel authorized the connection, but account verification failed.");
      const profile = await profileResponse.json() as { user?: { id?: string; username?: string; name?: string; email?: string } };
      const user = profile.user;
      if (!user?.id) throw new Error("Vercel returned an incomplete account profile.");
      const { error } = await supabaseAdmin.rpc("store_plugin_oauth_connection", {
        p_user_id: signed.userId, p_provider: "vercel",
        p_display_name: user.name || user.username || "Vercel",
        p_provider_account_id: user.id, p_provider_username: user.username ?? user.email ?? user.id,
        p_scopes: ["projects.read", "projects.write", "deployments.create"],
        p_token_payload: { access_token: token.access_token, token_type: token.token_type ?? "Bearer", team_id: token.team_id ?? null, installation_id: token.installation_id ?? null, user_id: user.id },
      });
      if (error) throw new Error("Could not securely save the Vercel connection: " + error.message);
      return popup(url, { success: true });
    } catch (error) {
      console.error("[Plugin OAuth] Vercel callback failed:", error);
      return popup(url, { success: false, error: error instanceof Error ? error.message : "Vercel connection failed" });
    }
  } } },
});
