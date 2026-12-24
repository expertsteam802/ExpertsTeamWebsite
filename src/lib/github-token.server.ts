import { createPrivateKey, createSign } from "node:crypto";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { assertPluginConnectionAllowed } from "@/lib/plugin-access-policy.server";

type GitHubOAuthPayload = {
  client_kind?: unknown;
  access_token?: unknown;
  refresh_token?: unknown;
  expires_at?: unknown;
  refresh_token_expires_at?: unknown;
  expires_in?: unknown;
  refresh_token_expires_in?: unknown;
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

type GitHubConnection = {
  id: string;
  provider_account_id: string | null;
  provider_username: string | null;
  display_name: string;
  scopes: string[] | null;
};

function jsonScalar(value: unknown): string | number | null | undefined {
  return typeof value === "string" || typeof value === "number" || value === null
    ? value
    : undefined;
}

function timestamp(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value < 10_000_000_000 ? value * 1000 : value;
  }
  if (typeof value === "string" && value.trim()) {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

async function markGitHubNeedsReauth(userId: string, connectionId: string): Promise<void> {
  await supabaseAdmin
    .from("user_plugin_connections")
    .update({ status: "needs_reauth", updated_at: new Date().toISOString() })
    .eq("id", connectionId)
    .eq("user_id", userId)
    .eq("provider", "github");
}

async function readGitHubOAuthPayload(userId: string): Promise<GitHubOAuthPayload | null> {
  const { data, error } = await supabaseAdmin.rpc("get_user_plugin_oauth_secret", {
    p_user_id: userId,
    p_provider: "github",
  });
  if (error) throw new Error("Could not read your saved GitHub credential: " + error.message);
  return data as GitHubOAuthPayload | null;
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

async function handleRefreshFailure(
  userId: string,
  connection: GitHubConnection,
  originalPayload: GitHubOAuthPayload,
  reason: string,
): Promise<string> {
  // GitHub refresh tokens are single-use. Two serverless requests can race:
  // one rotates the token while the other receives bad_refresh_token. Re-read
  // Vault before changing connection state so the losing request cannot mark
  // the newly refreshed connection as expired.
  const latestPayload = await readGitHubOAuthPayload(userId);
  const latestToken =
    typeof latestPayload?.access_token === "string" ? latestPayload.access_token : "";
  if (!latestToken) {
    await markGitHubNeedsReauth(userId, connection.id);
    throw new Error("Your GitHub authorization expired. Reconnect GitHub to continue.");
  }

  const originalToken =
    typeof originalPayload.access_token === "string" ? originalPayload.access_token : "";
  const tokenWasRotated =
    latestToken !== originalToken ||
    (typeof latestPayload?.refresh_token === "string" &&
      latestPayload.refresh_token !== originalPayload.refresh_token);

  const validation = await verifyGitHubToken(latestToken);
  if (validation.ok) {
    if (tokenWasRotated) return latestToken;
    // The access token can remain valid briefly even if renewal failed. Do not
    // falsely mark the account disconnected; let a later request retry renewal.
    throw new Error("GitHub could not renew its authorization right now. Try again shortly.");
  }
  if (validation.status === 401) {
    await markGitHubNeedsReauth(userId, connection.id);
    throw new Error("Your GitHub authorization expired or was revoked. Reconnect GitHub and try again.");
  }
  throw new Error("GitHub could not verify the saved authorization right now. Try again shortly. (" + reason + ")");
}

async function refreshGitHubToken(
  userId: string,
  connection: GitHubConnection,
  payload: GitHubOAuthPayload,
): Promise<string> {
  const refreshToken = typeof payload.refresh_token === "string" ? payload.refresh_token : "";
  const clientKind = payload.client_kind === "github_app" ||
    (typeof payload.access_token === "string" && payload.access_token.startsWith("ghu_"))
    ? "github_app"
    : "oauth_app";
  const clientId = clientKind === "github_app"
    ? (process.env["GITHUB_APP_CLIENT_ID"] || process.env["GITHUB_OAUTH_CLIENT_ID"])
    : (process.env["GITHUB_OAUTH_CLIENT_ID"] || process.env["GITHUB_APP_CLIENT_ID"]);
  const clientSecret = clientKind === "github_app"
    ? (process.env["GITHUB_APP_CLIENT_SECRET"] || process.env["GITHUB_OAUTH_CLIENT_SECRET"])
    : (process.env["GITHUB_OAUTH_CLIENT_SECRET"] || process.env["GITHUB_APP_CLIENT_SECRET"]);
  if (!refreshToken || !clientId || !clientSecret || !connection.provider_account_id) {
    await markGitHubNeedsReauth(userId, connection.id);
    throw new Error("Your GitHub authorization expired and has no refresh token. Reconnect GitHub once to restore automatic renewal.");
  }

  let response: Response;
  try {
    response = await fetch("https://github.com/login/oauth/access_token", {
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
  } catch {
    throw new Error("GitHub token renewal is temporarily unavailable. Try again shortly.");
  }

  const refreshed = await response.json().catch(() => ({})) as GitHubTokenResponse;
  if (!response.ok || !refreshed.access_token) {
    if (response.status === 400 || response.status === 401 || refreshed.error === "bad_refresh_token") {
      return handleRefreshFailure(
        userId,
        connection,
        payload,
        refreshed.error_description || refreshed.error || "GitHub rejected the refresh token",
      );
    }
    throw new Error("GitHub token renewal failed. Please try again shortly.");
  }

  const now = Date.now();
  const accessExpiry =
    typeof refreshed.expires_in === "number"
      ? new Date(now + refreshed.expires_in * 1000).toISOString()
      : jsonScalar(payload.expires_at);
  const refreshExpiry =
    typeof refreshed.refresh_token_expires_in === "number"
      ? new Date(now + refreshed.refresh_token_expires_in * 1000).toISOString()
      : jsonScalar(payload.refresh_token_expires_at);
  const tokenType =
    typeof refreshed.token_type === "string"
      ? refreshed.token_type
      : typeof payload.token_type === "string"
        ? payload.token_type
        : "bearer";
  const scope =
    typeof refreshed.scope === "string"
      ? refreshed.scope
      : typeof payload.scope === "string"
        ? payload.scope
        : undefined;

  const nextPayload = {
    client_kind: clientKind,
    access_token: refreshed.access_token,
    refresh_token: refreshed.refresh_token ?? refreshToken,
    token_type: tokenType,
    ...(scope ? { scope } : {}),
    ...(typeof refreshed.expires_in === "number"
      ? { expires_in: refreshed.expires_in }
      : typeof payload.expires_in === "number"
        ? { expires_in: payload.expires_in }
        : {}),
    ...(accessExpiry !== undefined ? { expires_at: accessExpiry } : {}),
    ...(typeof refreshed.refresh_token_expires_in === "number"
      ? { refresh_token_expires_in: refreshed.refresh_token_expires_in }
      : typeof payload.refresh_token_expires_in === "number"
        ? { refresh_token_expires_in: payload.refresh_token_expires_in }
        : {}),
    ...(refreshExpiry !== undefined ? { refresh_token_expires_at: refreshExpiry } : {}),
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
  if (storeError) {
    throw new Error("GitHub renewed the token, but ExpertsTeam could not securely save it. Please retry.");
  }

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
  await assertPluginConnectionAllowed("github", userId, connection.provider_account_id);

  const payload = await readGitHubOAuthPayload(userId);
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

  return token;
}


/**
 * Creates a short-lived GitHub App installation token for the central
 * ExpertsTeam organization. The private key is read only on the server and
 * the installation token is deliberately never persisted.
 */
export async function getGitHubAppInstallationToken(): Promise<string> {
  const appId = process.env.GITHUB_APP_ID;
  const installationId = process.env.GITHUB_APP_INSTALLATION_ID;
  const configuredKey = process.env.GITHUB_APP_PRIVATE_KEY;
  if (!appId || !installationId || !configuredKey) {
    throw new Error("Central GitHub storage is not configured. Check the GitHub App server environment variables in Vercel.");
  }

  const privateKey = configuredKey
    .replace(/\\r\\n/g, "\n")
    .replace(/\\n/g, "\n")
    .replace(/\r\n?/g, "\n")
    .trim();
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const unsigned = encode({ alg: "RS256", typ: "JWT" }) + "." +
    encode({ iat: now - 30, exp: now + 540, iss: appId });
  const signer = createSign("RSA-SHA256");
  signer.update(unsigned);
  signer.end();
  const jwt = unsigned + "." + signer.sign(createPrivateKey(privateKey)).toString("base64url");

  const response = await fetch(
    "https://api.github.com/app/installations/" + encodeURIComponent(installationId) + "/access_tokens",
    {
      method: "POST",
      headers: {
        Authorization: "Bearer " + jwt,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "ExpertsTeam-DevStudio",
      },
      signal: AbortSignal.timeout(15000),
    },
  );
  const body = await response.json().catch(() => ({})) as { token?: string; message?: string };
  if (!response.ok || !body.token) {
    throw new Error("Could not obtain a central GitHub installation token (HTTP " + response.status + "). " +
      (body.message || "Check the GitHub App installation and repository permissions."));
  }
  return body.token;
}
