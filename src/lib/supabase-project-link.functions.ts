import { createServerFn } from "@tanstack/react-start";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { encryptProjectSecret } from "@/lib/project-secrets.server";

type RpcClient = {
  rpc: (
    name: string,
    args?: Record<string, unknown>,
  ) => Promise<{ data: unknown; error: { message: string } | null }>;
};

type ManagementProject = {
  id: string;
  name: string;
  region?: string;
  status?: string;
};

type ManagementApiKey = {
  name: string;
  api_key: string;
};

async function resolveProjectOwner(db: SupabaseClient, viewerUserId: string, projectId: string): Promise<string> {
  const { data: project, error } = await db.from("agent_projects")
    .select("id,user_id").eq("id", projectId).maybeSingle();
  if (error || !project) throw new Error("ExpertsTeam project not found or access denied.");
  if (project.user_id !== viewerUserId) {
    const { data: isCreator, error: roleError } = await db.rpc("has_role", {
      _user_id: viewerUserId,
      _role: "creator",
    });
    if (roleError || !isCreator) throw new Error("ExpertsTeam project not found or access denied.");
  }
  return project.user_id;
}

async function management<T>(url: string, token: string): Promise<T> {
  const response = await fetch(url, {
    headers: {
      Authorization: "Bearer " + token,
      Accept: "application/json",
    },
    signal: AbortSignal.timeout(25000),
  });
  const body = await response.json().catch(() => ({})) as { message?: string };
  if (!response.ok) {
    throw new Error(
      "Supabase Management API " + response.status + ": " + (body.message || "Request failed"),
    );
  }
  return body as T;
}

type SupabaseManagementConnection = {
  id: string;
  display_name: string;
  provider_account_id: string;
  provider_username: string | null;
  scopes: string[] | null;
};

async function getManagementToken(connection: SupabaseManagementConnection, userId: string): Promise<string> {
  const db = supabaseAdmin as unknown as RpcClient;
  const { data, error } = await db.rpc("get_user_plugin_connection_secret", {
    p_connection_id: connection.id,
    p_user_id: userId,
  });
  if (error) throw new Error("Could not read the encrypted Supabase connection.");
  if (!data || typeof data !== "object") {
    throw new Error("Supabase Management credential unavailable. Reconnect Supabase.");
  }
  const payload = data as Record<string, unknown>;
  const tokenPayload = payload.token_payload && typeof payload.token_payload === "object"
    ? payload.token_payload as Record<string, unknown>
    : payload;
  if (typeof tokenPayload.access_token !== "string" || !tokenPayload.access_token) {
    throw new Error("Supabase Management credential unavailable. Reconnect Supabase.");
  }

  // Supabase Management OAuth access tokens expire. Rotate them before they
  // expire so project listing and attachment keep working after the first hour.
  const expiresAt = Number(tokenPayload.expires_at ?? 0);
  if (expiresAt > 0 && expiresAt <= Date.now() + 60_000) {
    const refreshToken = typeof tokenPayload.refresh_token === "string" ? tokenPayload.refresh_token : "";
    const clientId = process.env["SUPABASE_OAUTH_CLIENT_ID"];
    const clientSecret = process.env["SUPABASE_OAUTH_CLIENT_SECRET"];
    if (!refreshToken || !clientId || !clientSecret) {
      throw new Error("Your Supabase authorization expired. Reconnect Supabase in Connections.");
    }
    const refreshed = await fetch("https://api.supabase.com/v1/oauth/token", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: "Basic " + Buffer.from(clientId + ":" + clientSecret).toString("base64"),
      },
      body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: refreshToken }),
      signal: AbortSignal.timeout(15000),
    });
    const refreshedData = await refreshed.json().catch(() => ({})) as Record<string, unknown>;
    if (!refreshed.ok || typeof refreshedData.access_token !== "string") {
      throw new Error("Supabase authorization expired. Reconnect your Supabase account.");
    }
    tokenPayload.access_token = refreshedData.access_token;
    tokenPayload.refresh_token = typeof refreshedData.refresh_token === "string"
      ? refreshedData.refresh_token
      : refreshToken;
    tokenPayload.expires_at = Date.now() + Number(refreshedData.expires_in ?? 3600) * 1000;
    const { error: saveError } = await db.rpc("store_plugin_oauth_connection", {
      p_user_id: userId,
      p_provider: "supabase",
      p_display_name: connection.display_name,
      p_provider_account_id: connection.provider_account_id,
      p_provider_username: connection.provider_username ?? "Supabase Management",
      p_scopes: connection.scopes ?? [],
      p_token_payload: tokenPayload,
    });
    if (saveError) throw new Error("Supabase token was refreshed but could not be securely saved.");
  }
  return String(tokenPayload.access_token);
}

async function getConnectedManagementAccount(userId: string): Promise<SupabaseManagementConnection> {
  const { data: connection, error } = await supabaseAdmin
    .from("user_plugin_connections")
    .select("id,display_name,provider_account_id,provider_username,scopes")
    .eq("user_id", userId)
    .eq("provider", "supabase")
    .eq("status", "connected")
    .order("connected_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error("Could not load your Supabase connection.");
  if (!connection) throw new Error("Connect Supabase Management in Connections first.");
  return connection as SupabaseManagementConnection;
}

export const listOwnSupabaseProjects = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({}).parse(input))
  .handler(async ({ context }) => {
    const connection = await getConnectedManagementAccount(context.userId);
    const token = await getManagementToken(connection, context.userId);
    const projects = await management<ManagementProject[]>(
      "https://api.supabase.com/v1/projects",
      token,
    );
    return projects.map((project) => ({
      id: project.id,
      name: project.name,
      region: project.region ?? "",
      status: project.status ?? "",
    }));
  });

export const attachOwnSupabaseProject = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({
    projectId: z.string().uuid(),
    supabaseProjectRef: z.string().regex(/^[a-z0-9]{20}$/),
  }).parse(input))
  .handler(async ({ data, context }) => {
    const ownerUserId = await resolveProjectOwner(context.supabase, context.userId, data.projectId);

    const connection = await getConnectedManagementAccount(context.userId);
    const token = await getManagementToken(connection, context.userId);
    const projectRef = data.supabaseProjectRef;
    const [details, keys] = await Promise.all([
      management<ManagementProject>(
        "https://api.supabase.com/v1/projects/" + encodeURIComponent(projectRef),
        token,
      ),
      management<ManagementApiKey[]>(
        "https://api.supabase.com/v1/projects/" + encodeURIComponent(projectRef) + "/api-keys",
        token,
      ),
    ]);
    const publishableKey = keys.find((key) =>
      key.name === "publishable" || key.name === "anon"
    )?.api_key;
    if (!publishableKey) {
      throw new Error("Supabase did not return a publishable/anon API key for this project.");
    }

    const projectUrl = "https://" + projectRef + ".supabase.co";
    const db = context.supabase as unknown as RpcClient;
    const { error: saveError } = await db.rpc("save_user_supabase_connection", {
      p_display_name: details.name,
      p_project_url: projectUrl,
      p_project_ref: projectRef,
      p_publishable_key: publishableKey,
      p_secret_key: null,
    });
    if (saveError) {
      throw new Error("Could not attach the Supabase runtime connection: " + saveError.message);
    }

    const { error: linkError } = await supabaseAdmin
      .from("project_supabase_links")
      .upsert({
        project_id: data.projectId,
        user_id: context.userId,
        plugin_connection_id: connection.id,
        supabase_project_ref: projectRef,
        supabase_project_name: details.name,
        project_url: projectUrl,
        updated_at: new Date().toISOString(),
      }, { onConflict: "project_id" });
    if (linkError) {
      throw new Error("Database connection saved, but project link failed: " + linkError.message);
    }

    const envValues = {
      VITE_SUPABASE_URL: projectUrl,
      VITE_SUPABASE_PUBLISHABLE_KEY: publishableKey,
      VITE_SUPABASE_ANON_KEY: publishableKey,
      NEXT_PUBLIC_SUPABASE_URL: projectUrl,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: publishableKey,
      NEXT_PUBLIC_SUPABASE_ANON_KEY: publishableKey,
    };
    const envRows = Object.entries(envValues).map(([key, value]) => ({
      project_id: data.projectId,
      user_id: ownerUserId,
      key,
      ...encryptProjectSecret(value),
      updated_at: new Date().toISOString(),
    }));
    const { error: envError } = await context.supabase
      .from("agent_project_env_vars")
      .upsert(envRows, { onConflict: "project_id,user_id,key" });
    if (envError) {
      throw new Error(
        "Supabase is linked, but its public runtime variables could not be saved: " + envError.message,
      );
    }

    return {
      projectName: details.name,
      projectUrl,
      projectRef,
      publishableKey,
      environmentVariablesAdded: Object.keys(envValues).length,
    };
  });
