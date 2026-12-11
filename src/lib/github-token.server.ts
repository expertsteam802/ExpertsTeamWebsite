import { supabaseAdmin } from "@/integrations/supabase/client.server";

type GitHubOAuthPayload = {
  access_token?: unknown;
  refresh_token?: unknown;
  expires_at?: unknown;
  refresh_token_expires_at?: unknown;
  token_type?: unknown;
  scope?: unknown;
};

type GitHubTokenResponse = {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  refresh_token_expires_in?: number;
  token_type?: string;
  scope?: string;
  error?: string;
  error_description?: string;
};

function timestamp(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value < 10_000_000_000 ? value * 1000 : value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

async function markGitHubNeedsReauth(userId: string, connectionId: string): Promise<void> {
  await supabaseAdmin.from("user_plugin_connections")
    .update({ status: "needs_reauth", updated_at: new Date().toISOString() })
    .eq("id", connectionId).eq("user_id", userId).eq("provider", "github");
}

async function verifyGitHubToken(token: string): Promise<Response> {
  return fetch("https://api.github.com/user", {
    headers: {
      Authorization: "Bearer " + token,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "ExpertsTeam-GitHub-Connection",
    },
    signal: AbortSignal.timeout(12000),
  });
}

async function refreshGitHubToken(
  userId: string,
  connection: { id: string; provider_account_id: string | null; provider_username: string | null; display_name: string; scopes: string[] | null },
  payload: GitHubOAuthPayload,
): Promise<string> {
  const refreshToken = typeof payload.refresh_token === "string" ? payload.refresh_token : "";
  const clientId = process.env["GITHUB_OAUTH_CLIENT_ID"];
  const clientSecret = process.env["GITHUB_OAUTH_CLIENT_SECRET"];
  if (!refreshToken || !clientId || !clientSecret || !connection.provider_account_id) {
    await markGitHubNeedsReauth(userId, connection.id);
    throw new Error("Your GitHub authorization expired and has no refresh token. Reconnect GitHub once to restore automatic renewal.");
  }

  const response = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: "refresh_token",
      refresh_token: refreshToken,
    }),
    signal: AbortSignal.timeout(15000),
  });
  const refreshed = await response.json().catch(() => ({})) as GitHubTokenResponse;
  if (!response.ok || !refreshed.access_token) {
    if (refreshed.error === "bad_refresh_token" || response.status === 400 || response.status === 401) {
      await markGitHubNeedsReauth(userId, connection.id);
      throw new Error("Your GitHub refresh token expired or was revoked. Reconnect GitHub to continue.");
    }
    throw new Error("GitHub token renewal failed. Please try again shortly.");
  }

  const now = Date.now();
  const nextPayload = {
    access_token: refreshed.access_token,
    refresh_token: refreshed.refresh_token ?? refreshToken,
    token_type: refreshed.token_type ?? "bearer",
    ...(refreshed.scope ? { scope: refreshed.scope } : {}),
    ...(typeof refreshed.expires_in === "number" ? {
      expires_in: refreshed.expires_in,
      expires_at: new Date(now + refreshed.expires_in * 1000).toISOString(),
    } : {}),
    ...(typeof refreshed.refresh_token_expires_in === "number" ? {
      refresh_token_expires_in: refreshed.refresh_token_expires_in,
      refresh_token_expires_at: new Date(now + refreshed.refresh_token_expires_in * 1000).toISOString(),
    } : {}),
  };

  const { error: storeError } = await supabaseAdmin.rpc("store_plugin_oauth_connection", {
    p_user_id: userId,
    p_provider: "github",
    p_display_name: connection.display_name,
    p_provider_account_id: connection.provider_account_id,
    p_provider_username: connection.provider_username ?? connection.provider_account_id,
    p_scopes: connection.scopes ?? [],
    p_token_payload: nextPayload,
  });
  if (storeError) throw new Error("GitHub renewed the token, but ExpertsTeam could not securely save it. Please retry.");

  return refreshed.access_token;
}

export async function getGitHubAccessToken(userId: string): Promise<string> {
  const { data: connection, error: connectionError } = await supabaseAdmin
    .from("user_plugin_connections")
    .select("id,provider_account_id,provider_username,display_name,scopes,status")
    .eq("user_id", userId)
    .eq("provider", "github")
    .eq("status", "connected")
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (connectionError) throw new Error("Could not load your GitHub connection: " + connectionError.message);
  if (!connection) throw new Error("Connect GitHub first from Connections.");

  const { data, error } = await supabaseAdmin.rpc("get_user_plugin_oauth_secret", {
    p_user_id: userId,
    p_provider: "github",
  });
  if (error) throw new Error("Could not read your saved GitHub credential: " + error.message);

  const payload = data as GitHubOAuthPayload | null;
  if (!payload || typeof payload.access_token !== "string" || !payload.access_token) {
    await markGitHubNeedsReauth(userId, connection.id);
    throw new Error("Your GitHub connection has no usable access token. Reconnect GitHub.");
  }

  let token = payload.access_token;
  const accessExpiresAt = timestamp(payload.expires_at);
  if (accessExpiresAt !== null && accessExpiresAt <= Date.now() + 5 * 60 * 1000) {
    token = await refreshGitHubToken(userId, connection, payload);
  }

  const validation = await verifyGitHubToken(token);
  if (validation.status === 401) {
    await markGitHubNeedsReauth(userId, connection.id);
    throw new Error("Your GitHub authorization was revoked or expired. Reconnect GitHub and try again.");
  }
  if (!validation.ok) {
    throw new Error("GitHub could not verify the connection right now (HTTP " + validation.status + "). Try again shortly.");
  }

  if (connection.status !== "connected") {
    await supabaseAdmin.from("user_plugin_connections")
      .update({ status: "connected", updated_at: new Date().toISOString() })
      .eq("id", connection.id).eq("user_id", userId);
  }

  return token;
}
