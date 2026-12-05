import { createServerFn } from "@tanstack/react-start";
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

async function getManagementToken(connectionId: string, userId: string): Promise<string> {
  const db = supabaseAdmin as unknown as RpcClient;
  const { data, error } = await db.rpc("get_user_plugin_connection_secret", {
    p_connection_id: connectionId,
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
  return tokenPayload.access_token;
}

async function getConnectedManagementAccount(userId: string) {
  const { data: connection, error } = await supabaseAdmin
    .from("user_plugin_connections")
    .select("id")
    .eq("user_id", userId)
    .eq("provider", "supabase")
    .eq("status", "connected")
    .order("connected_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error("Could not load your Supabase connection.");
  if (!connection) throw new Error("Connect Supabase Management in Connections first.");
  return connection;
}

export const listOwnSupabaseProjects = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({}).parse(input))
  .handler(async ({ context }) => {
    const connection = await getConnectedManagementAccount(context.userId);
    const token = await getManagementToken(connection.id, context.userId);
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
    const { data: project, error: projectError } = await context.supabase
      .from("agent_projects")
      .select("id")
      .eq("id", data.projectId)
      .eq("user_id", context.userId)
      .single();
    if (projectError || !project) throw new Error("ExpertsTeam project not found.");

    const connection = await getConnectedManagementAccount(context.userId);
    const token = await getManagementToken(connection.id, context.userId);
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
      user_id: context.userId,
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
