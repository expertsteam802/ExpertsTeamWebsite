import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { Json } from "@/integrations/supabase/types";
import { assertPluginConnectionAllowed } from "@/lib/plugin-access-policy.server";

type VercelTokenResponse = {
  access_token?: string;
  token_type?: string;
  expires_in?: number;
  installation_id?: string;
  user_id?: string;
  team_id?: string | null;
  scope?: string;
  error?: { code?: string; message?: string };
};

type VercelConnectionSecret = {
  provider?: string;
  provider_account_id?: string;
  provider_username?: string | null;
  scopes?: string[];
  token_payload?: Record<string, unknown>;
};

export async function getVercelAccessToken(
  userId: string,
  connectionId: string,
): Promise<{ token: string; teamId: string | null }> {
  const { data: connection, error: connectionError } = await supabaseAdmin
    .from("user_plugin_connections")
    .select("id,user_id,provider,display_name,provider_account_id,provider_username,scopes,status")
    .eq("id", connectionId)
    .eq("user_id", userId)
    .eq("provider", "vercel")
    .maybeSingle();

  if (connectionError || !connection || connection.status !== "connected") {
    throw new Error("This Vercel connection is unavailable. Reconnect Vercel in Connections.");
  }
  await assertPluginConnectionAllowed("vercel", userId, connection.provider_account_id);

  const { data: secret, error: secretError } = await supabaseAdmin.rpc(
    "get_user_plugin_connection_secret",
    { p_connection_id: connectionId, p_user_id: userId },
  );
  const record = secret && typeof secret === "object" ? secret as VercelConnectionSecret : null;
  const payload = record?.token_payload;
  if (secretError || !payload || typeof payload !== "object") {
    throw new Error("The encrypted Vercel installation details are unavailable. Reconnect Vercel.");
  }

  // A user-supplied Vercel personal access token is a separate supported
  // connection method. It is used as provided and is never sent to the
  // integration client_credentials endpoint.
  if (payload.auth_method === "personal_access_token") {
    const personalToken = typeof payload.access_token === "string" ? payload.access_token : "";
    if (!personalToken) throw new Error("The saved Vercel personal access token is missing. Update it in Connections.");
    return {
      token: personalToken,
      teamId: typeof payload.team_id === "string" ? payload.team_id : null,
    };
  }

  const installationId = typeof payload.installation_id === "string" ? payload.installation_id : "";
  if (!installationId.startsWith("icfg_")) {
    await supabaseAdmin.from("user_plugin_connections")
      .update({ status: "needs_reauth", updated_at: new Date().toISOString() })
      .eq("id", connectionId).eq("user_id", userId);
    throw new Error("This Vercel connection predates installation-token support. Reconnect Vercel once to securely update it.");
  }

  const cachedToken = typeof payload.access_token === "string" ? payload.access_token : "";
  const expiresAt = Number(payload.expires_at ?? 0);
  if (cachedToken && Number.isFinite(expiresAt) && expiresAt > Date.now() + 180_000) {
    return {
      token: cachedToken,
      teamId: typeof payload.team_id === "string" ? payload.team_id : null,
    };
  }

  const clientId = process.env["VERCEL_INTEGRATION_CLIENT_ID"];
  const clientSecret = process.env["VERCEL_INTEGRATION_CLIENT_SECRET"];
  if (!clientId || !clientSecret) {
    throw new Error("Vercel token renewal is not configured. Add the Vercel integration client ID and secret to the server environment.");
  }

  const getStillValidToken = () => cachedToken && Number.isFinite(expiresAt) && expiresAt > Date.now()
    ? {
      token: cachedToken,
      teamId: typeof payload.team_id === "string" ? payload.team_id : null,
    }
    : null;

  let response: Response;
  try {
    response = await fetch("https://api.vercel.com/v2/oauth/access_token", {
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
  } catch {
    const fallback = getStillValidToken();
    if (fallback) return fallback;
    throw new Error("Vercel's token service is temporarily unreachable. Your connection is saved; retry in a moment.");
  }
  const refreshed = await response.json().catch(() => ({})) as VercelTokenResponse;
  if (!response.ok || typeof refreshed.access_token !== "string" || !refreshed.access_token) {
    const code = refreshed.error?.code ?? "";
    const message = refreshed.error?.message ?? "Vercel could not issue a temporary access token.";
    if (code === "invalid_grant") {
      await supabaseAdmin.from("user_plugin_connections")
        .update({ status: "needs_reauth", updated_at: new Date().toISOString() })
        .eq("id", connectionId).eq("user_id", userId);
      throw new Error("Vercel reports that this installation was removed, disabled, or its authorization was revoked. Reconnect Vercel in Connections.");
    }
    if (code === "invalid_client" || response.status === 401) {
      throw new Error("Vercel rejected ExpertsTeam's integration credentials. The site administrator must check the Vercel integration client ID and secret.");
    }
    if (code === "unauthorized_client") {
      throw new Error("Vercel has not enabled short-lived Access Tokens for this integration. Enable the Access Tokens setting in the Vercel Integration Console.");
    }
    if (response.status === 429 || response.status >= 500) {
      const fallback = getStillValidToken();
      if (fallback) return fallback;
      if (response.status === 429) {
        throw new Error("Vercel is temporarily rate-limiting token requests. Your connection is still saved; wait briefly and retry.");
      }
      throw new Error("Vercel's token service is temporarily unavailable (HTTP " + response.status + "). Your connection is still saved; retry shortly.");
    }
    throw new Error("Could not renew the temporary Vercel access token (HTTP " + response.status + "): " + message);
  }

  const expiresIn = Number(refreshed.expires_in);
  if (!Number.isFinite(expiresIn) || expiresIn <= 0) {
    throw new Error("Vercel returned an invalid access-token lifetime. Please retry.");
  }

  const nextPayload: Record<string, unknown> = {
    ...payload,
    access_token: refreshed.access_token,
    token_type: refreshed.token_type ?? "Bearer",
    expires_at: Date.now() + expiresIn * 1000,
    installation_id: installationId,
    team_id: typeof refreshed.team_id === "string" ? refreshed.team_id : (payload.team_id ?? null),
    user_id: typeof refreshed.user_id === "string" ? refreshed.user_id : (payload.user_id ?? null),
    auth_method: "vercel_client_credentials",
  };

  const { data: saved, error: saveError } = await supabaseAdmin.rpc("update_user_plugin_connection_token_payload", {
    p_connection_id: connectionId,
    p_user_id: userId,
    p_token_payload: nextPayload as Json,
  });
  if (saveError) {
    console.error("[Vercel] Short-lived token cache could not be persisted:", saveError.message);
    throw new Error("Vercel issued a temporary token, but ExpertsTeam could not securely save it. No Vercel action was started; retry shortly.");
  }
  if (!saved) {
    throw new Error("This Vercel connection was disconnected while its token was renewing. Reconnect before continuing.");
  }

  return {
    token: refreshed.access_token,
    teamId: typeof nextPayload.team_id === "string" ? nextPayload.team_id : null,
  };
}
