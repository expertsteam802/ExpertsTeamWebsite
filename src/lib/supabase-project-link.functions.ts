import { createServerFn } from "@tanstack/react-start";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { encryptProjectSecret } from "@/lib/project-secrets.server";
import { analyzeSupabaseRlsSnapshot, normalizeSupabaseAdvisorFindings } from "@/lib/supabase-security-scan";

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

export const getOwnSupabaseProjectLink = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({ projectId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const ownerUserId = await resolveProjectOwner(context.supabase, context.userId, data.projectId);
    const { data: link, error } = await supabaseAdmin
      .from("project_supabase_links")
      .select("user_id,supabase_project_ref,supabase_project_name,project_url,updated_at")
      .eq("project_id", data.projectId)
      .maybeSingle();
    if (error) throw new Error("Could not load this project's saved Supabase attachment.");
    if (!link) return null;
    if (link.user_id !== context.userId && link.user_id !== ownerUserId) {
      throw new Error("This Supabase attachment is not authorized for this project.");
    }
    return {
      projectRef: String(link.supabase_project_ref),
      projectName: String(link.supabase_project_name),
      projectUrl: String(link.project_url),
      updatedAt: String(link.updated_at ?? ""),
    };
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

    // Attaching a Supabase project is explicit consent for DevStudio Agent
    // access to that database. Seed least-privilege permissions once without
    // overwriting any permission choices the user has already saved.
    const defaultSupabaseActions = [
      "organizations.read", "projects.read", "schemas.read", "security.audit", "sql.read",
      "sql.write", "migrations.apply", "tables.create", "tables.alter",
    ];
    const legacyDefaultSupabaseActions = [
      "organizations.read", "projects.read", "schemas.read", "security.audit", "sql.read",
      "sql.write", "tables.create", "tables.alter",
    ];
    const { data: existingPermissions, error: permissionLookupError } = await supabaseAdmin
      .from("user_plugin_permissions")
      .select("id,actions,require_approval_for")
      .eq("user_id", context.userId)
      .eq("connection_id", connection.id)
      .eq("project_id", data.projectId)
      .maybeSingle();
    if (permissionLookupError) {
      throw new Error("Supabase is linked, but Agent permissions could not be checked: " + permissionLookupError.message);
    }
    if (!existingPermissions) {
      const { error: permissionSaveError } = await supabaseAdmin
        .from("user_plugin_permissions")
        .insert({
          user_id: context.userId,
          connection_id: connection.id,
          project_id: data.projectId,
          actions: defaultSupabaseActions,
          require_approval_for: [],
          updated_at: new Date().toISOString(),
        });
      if (permissionSaveError) {
        throw new Error("Supabase is linked, but DevStudio Agent permissions could not be initialized: " + permissionSaveError.message);
      }
    } else {
      // Earlier releases seeded this exact default set without migrations.apply.
      // Upgrade only that untouched legacy default; never override custom choices.
      const savedActions = Array.isArray(existingPermissions.actions)
        ? existingPermissions.actions.filter((action: unknown): action is string => typeof action === "string")
        : [];
      const savedApprovals = Array.isArray(existingPermissions.require_approval_for)
        ? existingPermissions.require_approval_for
        : [];
      const isLegacyDefault =
        savedActions.length === legacyDefaultSupabaseActions.length &&
        legacyDefaultSupabaseActions.every((action) => savedActions.includes(action)) &&
        savedApprovals.length === 0;
      if (isLegacyDefault) {
        const { data: upgradedPermissions, error: permissionUpgradeError } = await supabaseAdmin
          .from("user_plugin_permissions")
          .update({
            actions: defaultSupabaseActions,
            updated_at: new Date().toISOString(),
          })
          .eq("id", existingPermissions.id)
          .eq("user_id", context.userId)
          .select("actions")
          .maybeSingle();
        if (permissionUpgradeError || !upgradedPermissions?.actions?.includes("migrations.apply")) {
          throw new Error("Supabase is linked, but the Agent's migration permission could not be safely enabled. Reopen the connection settings and retry.");
        }
      }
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

async function managementPost<T>(url: string, token: string, body: Record<string, unknown>): Promise<T> {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: "Bearer " + token,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30000),
  });
  const payload = await response.json().catch(() => ({})) as { message?: string };
  if (!response.ok) {
    throw new Error(
      "Supabase Management API " + response.status + ": " + (payload.message || "Request failed"),
    );
  }
  return payload as T;
}

const PROJECT_RLS_SCAN_SQL = `
SELECT
  n.nspname AS schema_name,
  c.relname AS table_name,
  c.relrowsecurity AS rls_enabled,
  c.relforcerowsecurity AS rls_forced,
  COALESCE(
    pg_catalog.json_agg(
      pg_catalog.json_build_object(
        'name', p.polname,
        'command', CASE p.polcmd
          WHEN 'r' THEN 'SELECT'
          WHEN 'a' THEN 'INSERT'
          WHEN 'w' THEN 'UPDATE'
          WHEN 'd' THEN 'DELETE'
          WHEN '*' THEN 'ALL'
          ELSE p.polcmd::text
        END,
        'roles', ARRAY(
          SELECT CASE WHEN role_list.role_oid = 0
            THEN 'public'
            ELSE pg_catalog.pg_get_userbyid(role_list.role_oid)
          END
          FROM pg_catalog.unnest(p.polroles) AS role_list(role_oid)
        ),
        'using', pg_catalog.pg_get_expr(p.polqual, p.polrelid),
        'with_check', pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid)
      )
    ) FILTER (WHERE p.oid IS NOT NULL),
    '[]'::json
  ) AS policies
FROM pg_catalog.pg_class AS c
JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
LEFT JOIN pg_catalog.pg_policy AS p ON p.polrelid = c.oid
WHERE n.nspname = 'public'
  AND c.relkind IN ('r', 'p')
  AND c.relpersistence <> 't'
GROUP BY n.nspname, c.relname, c.relrowsecurity, c.relforcerowsecurity
ORDER BY n.nspname, c.relname
LIMIT 500;
`;

function extractManagementRows(payload: unknown): unknown[] {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== "object") return [];
  const record = payload as Record<string, unknown>;
  if (Array.isArray(record.data)) return record.data;
  if (Array.isArray(record.result)) return record.result;
  if (Array.isArray(record.rows)) return record.rows;
  return [];
}

export const scanProjectSupabaseSecurity = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({ projectId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const ownerUserId = await resolveProjectOwner(context.supabase, context.userId, data.projectId);
    const { data: link, error: linkError } = await supabaseAdmin
      .from("project_supabase_links")
      .select("user_id,plugin_connection_id,supabase_project_ref,supabase_project_name")
      .eq("project_id", data.projectId)
      .maybeSingle();
    if (linkError) throw new Error("Could not read the project's Supabase link.");
    if (!link) {
      return {
        status: "not_connected" as const,
        message: "Connect this project to Supabase Management to scan its live database policies.",
        projectName: "",
        projectRef: "",
        tablesScanned: 0,
        findings: [],
        counts: { critical: 0, high: 0, medium: 0, low: 0 },
        checkedAt: new Date().toISOString(),
      };
    }
    if (link.user_id !== context.userId && link.user_id !== ownerUserId) {
      throw new Error("The linked Supabase account is not authorized for this project.");
    }

    const { data: connection, error: connectionError } = await supabaseAdmin
      .from("user_plugin_connections")
      .select("id,display_name,provider_account_id,provider_username,scopes")
      .eq("id", link.plugin_connection_id)
      .eq("user_id", link.user_id)
      .eq("provider", "supabase")
      .eq("status", "connected")
      .maybeSingle();
    if (connectionError || !connection) {
      throw new Error("The linked Supabase Management connection is unavailable. Reconnect Supabase in Connections.");
    }
    const managementConnection = connection as SupabaseManagementConnection;
    const token = await getManagementToken(managementConnection, link.user_id);
    const projectRef = String(link.supabase_project_ref);
    const baseUrl = "https://api.supabase.com/v1/projects/" + encodeURIComponent(projectRef);

    const [advisorResult, rlsResult] = await Promise.allSettled([
      management<{ lints?: unknown[] }>(baseUrl + "/advisors/security?lint_type=sql", token),
      managementPost<unknown>(baseUrl + "/database/query/read-only", token, { query: PROJECT_RLS_SCAN_SQL }),
    ]);

    const advisorFindings = advisorResult.status === "fulfilled"
      ? normalizeSupabaseAdvisorFindings(advisorResult.value)
      : [];
    const rlsRows = rlsResult.status === "fulfilled" ? extractManagementRows(rlsResult.value) : [];
    const rlsReport = analyzeSupabaseRlsSnapshot(rlsRows);
    const findings = [...advisorFindings, ...rlsReport.findings];
    const counts = {
      critical: findings.filter((item) => item.severity === "critical").length,
      high: findings.filter((item) => item.severity === "high").length,
      medium: findings.filter((item) => item.severity === "medium").length,
      low: findings.filter((item) => item.severity === "low").length,
    };
    const errors = [
      ...(advisorResult.status === "rejected" ? ["Security Advisor: " + (advisorResult.reason instanceof Error ? advisorResult.reason.message : String(advisorResult.reason))] : []),
      ...(rlsResult.status === "rejected" ? ["RLS catalog query: " + (rlsResult.reason instanceof Error ? rlsResult.reason.message : String(rlsResult.reason))] : []),
    ];
    if (advisorResult.status === "rejected" && rlsResult.status === "rejected") {
      throw new Error("Supabase security scan could not access database:read. Reconnect Supabase with database read permissions. " + errors.join(" "));
    }
    return {
      status: errors.length ? "partial" as const : "complete" as const,
      message: errors.length
        ? "Some Supabase checks could not run. Review the permission or API error below."
        : "Live Supabase Security Advisor and public-schema RLS policies checked in read-only mode.",
      projectName: String(link.supabase_project_name ?? ""),
      projectRef,
      tablesScanned: rlsReport.tablesScanned,
      findings,
      counts,
      errors,
      checkedAt: new Date().toISOString(),
    };
  });
