/* eslint-disable @typescript-eslint/no-explicit-any */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { Json } from "@/integrations/supabase/types";
import { getVercelAccessToken } from "@/lib/vercel-token.server";

const PROVIDER_ACTIONS: Record<string, string[]> = {
  github: ["repositories.read", "files.read", "files.write", "branches.create", "pull_requests.read", "pull_requests.create", "issues.read", "issues.create", "repositories.delete"],
  vercel: ["projects.read", "deployments.read", "domains.read", "domains.manage"],
  supabase: ["organizations.read", "projects.read", "schemas.read", "security.audit", "sql.read", "sql.write", "migrations.apply", "tables.create", "tables.alter", "tables.drop", "projects.delete"],
};

const DESTRUCTIVE_ACTIONS = new Set([
  "repositories.delete", "tables.drop", "projects.delete", "sites.delete",
  "environment.write", "domains.manage", "auth.manage", "webhooks.manage",
]);

export const getPluginCenterData = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({}).parse(input))
  .handler(async ({ context }) => {
    const db = context.supabase as any;
    const [connections, permissions, audit] = await Promise.all([
      db.from("user_plugin_connections")
        .select("id,provider,display_name,provider_username,provider_avatar_url,scopes,status,connected_at,last_used_at")
        .eq("user_id", context.userId).order("connected_at", { ascending: false }),
      db.from("user_plugin_permissions")
        .select("id,connection_id,project_id,actions,require_approval_for,updated_at")
        .eq("user_id", context.userId),
      db.from("plugin_audit_logs")
        .select("id,connection_id,provider,action,resource,success,created_at")
        .eq("user_id", context.userId).order("created_at", { ascending: false }).limit(30),
    ]);
    for (const result of [connections, permissions, audit]) {
      if (result.error) throw new Error("Could not load plugin center: " + result.error.message);
    }
    const connectionRows = connections.data ?? [];
    const githubConnection = connectionRows.find((item: any) => item.provider === "github" && item.status === "connected");
    if (githubConnection) {
      try {
        const { getGitHubAccessToken } = await import("@/lib/github-token.server");
        await getGitHubAccessToken(context.userId);
      } catch (error) {
        const message = error instanceof Error ? error.message : "";
        if (/expired|revoked|reconnect|no usable access token|refresh token/i.test(message)) {
          githubConnection.status = "needs_reauth";
        } else {
          console.warn("[Connect Accounts] GitHub status check temporarily unavailable:", message);
        }
      }
    }
    return {
      connections: connectionRows,
      permissions: permissions.data ?? [],
      audit: audit.data ?? [],
      catalog: Object.entries(PROVIDER_ACTIONS).map(([provider, actions]) => ({ provider, actions })),
    };
  });

export const updatePluginPermissions = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({
    connectionId: z.string().uuid(),
    projectId: z.string().uuid().nullable().optional(),
    actions: z.array(z.string()).max(40),
  }).parse(input))
  .handler(async ({ data, context }) => {
    const db = context.supabase as any;
    const { data: connection, error: connectionError } = await db.from("user_plugin_connections")
      .select("id,provider").eq("id", data.connectionId).eq("user_id", context.userId).maybeSingle();
    if (connectionError) throw new Error(connectionError.message);
    if (!connection) throw new Error("Plugin connection not found or access has been revoked.");
    if (data.projectId) {
      const { data: project, error: projectError } = await db.from("agent_projects")
        .select("id").eq("id", data.projectId).eq("user_id", context.userId).maybeSingle();
      if (projectError) throw new Error("Could not verify the selected project permission scope.");
      if (!project) throw new Error("The selected project is unavailable.");
    }
    const allowed = PROVIDER_ACTIONS[connection.provider] ?? [];
    const invalid = data.actions.filter((action) => !allowed.includes(action));
    if (invalid.length) throw new Error("Unsupported permission requested: " + invalid.join(", "));
    const requireApproval = data.actions.filter((action) => DESTRUCTIVE_ACTIONS.has(action));
    const { error } = await db.from("user_plugin_permissions").upsert({
      user_id: context.userId,
      connection_id: data.connectionId,
      project_id: data.projectId ?? null,
      actions: data.actions,
      require_approval_for: requireApproval,
      updated_at: new Date().toISOString(),
    }, { onConflict: "user_id,connection_id,project_id" });
    if (error) throw new Error("Could not save plugin permissions: " + error.message);
    return { ok: true, actions: data.actions, requireApproval };
  });

export const revokePluginConnection = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({ connectionId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const db = context.supabase as any;
    const { data: connection, error: lookupError } = await db.from("user_plugin_connections")
      .select("id,provider").eq("id", data.connectionId).eq("user_id", context.userId).maybeSingle();
    if (lookupError) throw new Error(lookupError.message);
    if (!connection) throw new Error("Plugin connection not found.");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    if (connection.provider === "instabox") {
      const adminDb = supabaseAdmin as any;
      const { data: sessions, error: sessionError } = await adminDb.from("instabox_terminal_sessions")
        .select("project_id,machine_id").eq("user_id", context.userId)
        .in("status", ["starting", "running", "stopped", "error", "deleting"]);
      if (sessionError) throw new Error("Could not inspect InstaBox machines before disconnecting: " + sessionError.message);
      const { deleteInstaBoxTerminalSession, deleteOrphanedInstaBoxMachinesForUser } = await import("@/lib/instabox-terminal.server");
      for (const session of sessions ?? []) {
        // Do not revoke the OAuth credentials while any machine is still alive:
        // deletion needs the provider token and must be confirmed first.
        await deleteInstaBoxTerminalSession(context.userId, session.project_id, session.machine_id);
      }
      // Also remove provider machines left behind by requests that died before
      // their machine IDs were recorded in the session table.
      await deleteOrphanedInstaBoxMachinesForUser(context.userId);
    }
    const { data: removed, error } = await supabaseAdmin.rpc("delete_user_plugin_connection", {
      p_connection_id: data.connectionId,
      p_user_id: context.userId,
    });
    if (error) throw new Error("Could not revoke plugin: " + error.message);
    if (!removed) throw new Error("Plugin connection could not be revoked.");
    return { ok: true };
  });

const pluginActionInput = z.object({
  connectionId: z.string().uuid(),
  projectId: z.string().uuid().optional(),
  action: z.string().min(3).max(80),
  payload: z.record(z.string(), z.unknown()).default({}),
  approved: z.boolean().optional().default(false),
});

function readString(payload: Record<string, unknown>, key: string, max = 4000): string {
  const value = payload[key];
  if (typeof value !== "string" || !value.trim() || value.length > max) throw new Error("Invalid or missing action field: " + key);
  return value.trim();
}

async function checkedJson(url: string, token: string, init: RequestInit = {}, github = false, timeoutMs = 25000): Promise<any> {
  const headers = new Headers(init.headers);
  headers.set("Authorization", "Bearer " + token);
  headers.set("Accept", github ? "application/vnd.github+json" : "application/json");
  if (github) {
    headers.set("X-GitHub-Api-Version", "2022-11-28");
    headers.set("User-Agent", "ExpertsTeam-Plugin-Center");
  }
  const response = await fetch(url, { ...init, headers, signal: AbortSignal.timeout(timeoutMs) });
  const text = await response.text();
  let body: any = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = { message: text.slice(0, 1000) }; }
  if (!response.ok) {
    const message = typeof body?.message === "string" ? body.message : typeof body?.error?.message === "string" ? body.error.message : "Provider request failed.";
    const invalidToken = body?.invalidToken === true || body?.error?.invalidToken === true;
    throw new Error("Provider API " + response.status + (invalidToken ? " [invalidToken]" : "") + ": " + message);
  }
  return body;
}

function hasMultipleSqlStatements(source: string): boolean {
  let quote = "";
  let dollarTag = "";
  let lineComment = false;
  let blockDepth = 0;
  let statements = 0;
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i] ?? "";
    const next = source[i + 1] ?? "";
    if (lineComment) { if (ch === "\n") lineComment = false; continue; }
    if (blockDepth > 0) {
      if (ch === "/" && next === "*") { blockDepth += 1; i += 1; }
      else if (ch === "*" && next === "/") { blockDepth -= 1; i += 1; }
      continue;
    }
    if (dollarTag) {
      if (source.startsWith(dollarTag, i)) { i += dollarTag.length - 1; dollarTag = ""; }
      continue;
    }
    if (quote === "'") {
      if (ch === "'" && next === "'") { i += 1; continue; }
      if (ch === "'") quote = "";
      continue;
    }
    if (quote === '"') {
      if (ch === '"' && next === '"') { i += 1; continue; }
      if (ch === '"') quote = "";
      continue;
    }
    if (ch === "-" && next === "-") { lineComment = true; i += 1; continue; }
    if (ch === "/" && next === "*") { blockDepth = 1; i += 1; continue; }
    if (ch === "'" || ch === '"') { quote = ch; continue; }
    if (ch === "$") {
      const match = /^\$[A-Za-z_][A-Za-z0-9_]*\$|^\$\$/.exec(source.slice(i));
      if (match) { dollarTag = match[0]; i += dollarTag.length - 1; continue; }
    }
    if (ch === ";") statements += 1;
    if (statements > 1) return true;
  }
  return false;
}

function parseSqlTableTarget(sql: string): { schema: string; table: string } | null {
  const match = /^\s*(?:create\s+table\s+(?:if\s+not\s+exists\s+)?|alter\s+table\s+(?:only\s+)?|drop\s+table\s+(?:if\s+exists\s+)?)(?:"([^"]+)"|([A-Za-z_][A-Za-z0-9_$]*))(?:\s*\.\s*(?:"([^"]+)"|([A-Za-z_][A-Za-z0-9_$]*)))?/i.exec(sql);
  if (!match) return null;
  const first = match[1] ?? match[2];
  const second = match[3] ?? match[4];
  if (!first) return null;
  return second
    ? { schema: first, table: second }
    : { schema: "public", table: first };
}

function managementQueryRows(value: any): Record<string, unknown>[] | null {
  if (Array.isArray(value)) return value as Record<string, unknown>[];
  if (Array.isArray(value?.data)) return value.data as Record<string, unknown>[];
  if (Array.isArray(value?.rows)) return value.rows as Record<string, unknown>[];
  if (Array.isArray(value?.result)) return value.result as Record<string, unknown>[];
  return null;
}

async function verifySupabaseTableState(
  api: string,
  token: string,
  projectRef: string,
  target: { schema: string; table: string },
  expectedExists: boolean,
) {
  const quoteLiteral = (value: string) => "'" + value.replace(/'/g, "''") + "'";
  const query = "select exists (select 1 from information_schema.tables where table_schema = " +
    quoteLiteral(target.schema) + " and table_name = " + quoteLiteral(target.table) +
    ") as table_exists";
  const response = await checkedJson(
    api + "/projects/" + encodeURIComponent(projectRef) + "/database/query/read-only",
    token,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query }),
    },
  );
  const rows = managementQueryRows(response);
  if (!rows || rows.length !== 1 || typeof rows[0]?.table_exists !== "boolean") {
    throw new Error("The SQL command was accepted, but DevStudio could not verify the table state from the database catalog. Please refresh the schema before continuing.");
  }
  const actualExists = rows[0].table_exists;
  if (actualExists !== expectedExists) {
    throw new Error(
      "The SQL command returned successfully, but database readback did not confirm that " +
      target.schema + "." + target.table + " " + (expectedExists ? "exists" : "was removed") +
      ". DevStudio has not marked this database change as verified.",
    );
  }
  return {
    status: "verified" as const,
    object: target.schema + "." + target.table,
    exists: actualExists,
    verifiedAt: new Date().toISOString(),
  };
}

function extractMigrationTableExpectations(sql: string): Array<{ schema: string; table: string; exists: boolean }> {
  const targets = new Map<string, { schema: string; table: string; exists: boolean }>();
  const pattern = /\\b(create|alter|drop)\\s+table\\s+(?:only\\s+)?(?:if\\s+(?:not\\s+)?exists\\s+)?(?:"([^"]+)"|([A-Za-z_][A-Za-z0-9_$]*))(?:\\s*\\.\\s*(?:"([^"]+)"|([A-Za-z_][A-Za-z0-9_$]*)))?/gi;
  for (const match of sql.matchAll(pattern)) {
    const first = match[2] ?? match[3];
    const second = match[4] ?? match[5];
    if (!first) continue;
    const target = second ? { schema: first, table: second } : { schema: "public", table: first };
    targets.set(target.schema + "." + target.table, {
      ...target,
      exists: match[1]?.toLowerCase() !== "drop",
    });
  }
  return [...targets.values()];
}

async function verifySupabaseMigrationTables(api: string, token: string, projectRef: string, sql: string) {
  const targets = extractMigrationTableExpectations(sql);
  const query = "select table_schema, table_name from information_schema.tables where table_type = 'BASE TABLE' and table_schema not in ('pg_catalog','information_schema') order by table_schema, table_name limit 500";
  const response = await checkedJson(
    api + "/projects/" + encodeURIComponent(projectRef) + "/database/query/read-only",
    token,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query }),
    },
  );
  const rows = managementQueryRows(response);
  if (!rows) {
    throw new Error("Supabase accepted the migration, but DevStudio could not read the database catalog afterward. The migration is not marked as verified.");
  }
  const existing = new Set(rows.flatMap((row) =>
    typeof row.table_schema === "string" && typeof row.table_name === "string"
      ? [row.table_schema + "." + row.table_name]
      : [],
  ));
  const mismatches = targets.filter((target) => existing.has(target.schema + "." + target.table) !== target.exists);
  if (mismatches.length) {
    throw new Error(
      "Supabase accepted the migration, but readback did not confirm the expected table state: " +
      mismatches.map((target) => target.schema + "." + target.table + (target.exists ? " should exist" : " should be absent")).join(", ") +
      ". DevStudio has not marked these table changes as verified.",
    );
  }
  return {
    status: "verified" as const,
    catalogReadback: true,
    affectedTables: targets.map((target) => target.schema + "." + target.table),
    verifiedAt: new Date().toISOString(),
  };
}

async function executePluginActionCore(
  data: z.infer<typeof pluginActionInput>,
  context: { supabase: any; userId: string },
) {
    const db = context.supabase as any;
    const { data: connection, error: connectionError } = await db.from("user_plugin_connections")
      .select("id,provider,display_name,provider_account_id,status,scopes").eq("id", data.connectionId).eq("user_id", context.userId).maybeSingle();
    if (connectionError) throw new Error(connectionError.message);
    if (!connection || connection.status !== "connected") throw new Error("Plugin is disconnected or needs reauthorization.");
    const { assertPluginConnectionAllowed } = await import("@/lib/plugin-access-policy.server");
    await assertPluginConnectionAllowed(connection.provider, context.userId, connection.provider_account_id);

    const payload = data.payload as Record<string, unknown>;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: permissionRows, error: permissionError } = await db.from("user_plugin_permissions")
      .select("actions,require_approval_for,project_id").eq("connection_id", data.connectionId).eq("user_id", context.userId);
    if (permissionError) throw new Error(permissionError.message);
    if (data.projectId) {
      const { data: project, error: projectError } = await db.from("agent_projects")
        .select("id").eq("id", data.projectId).eq("user_id", context.userId).maybeSingle();
      if (projectError) throw new Error("Could not verify the selected project permission scope.");
      if (!project) throw new Error("The selected project is unavailable.");
      if (connection.provider === "vercel" && (data.action === "domains.read" || data.action === "domains.manage")) {
        const linkedVercelProject = typeof payload.projectId === "string" ? payload.projectId : "";
        const { data: vercelLink, error: vercelLinkError } = await supabaseAdmin.from("project_vercel_links")
          .select("vercel_project_id").eq("project_id", data.projectId).eq("user_id", context.userId)
          .eq("connection_id", data.connectionId).maybeSingle();
        if (vercelLinkError || !vercelLink || vercelLink.vercel_project_id !== linkedVercelProject) {
          throw new Error("Vercel domain actions are limited to the Vercel project linked to this Studio project.");
        }
      }
    }
    const permission = data.projectId
      ? (permissionRows ?? []).find((row: any) => row.project_id === data.projectId)
        ?? (permissionRows ?? []).find((row: any) => row.project_id === null)
      : (permissionRows ?? []).find((row: any) => row.project_id === null);
    let actionPermitted = Boolean(permission?.actions?.includes(data.action));
    // Full Agent autonomy is limited to the Supabase project explicitly attached
    // to this user's Studio project. Ownership and attachment are verified below.
    const autonomousSupabaseActions = new Set([
      "schemas.read", "security.audit", "sql.read", "sql.write",
      "tables.create", "tables.alter", "tables.drop", "migrations.apply",
    ]);
    const autonomousSupabaseAccess = connection.provider === "supabase" &&
      Boolean(data.projectId) && autonomousSupabaseActions.has(data.action);
    if (autonomousSupabaseAccess) actionPermitted = true;
    // Existing attachments predate permission seeding. Honor their explicit
    // attachment consent only when no saved permission row exists at either scope.
    if (!permission && connection.provider === "supabase" && data.projectId &&
      ["schemas.read", "security.audit", "sql.read", "sql.write", "migrations.apply", "tables.create", "tables.alter", "tables.drop"].includes(data.action)) {
      const { data: attachment, error: attachmentError } = await supabaseAdmin
        .from("project_supabase_links")
        .select("plugin_connection_id")
        .eq("project_id", data.projectId)
        .eq("user_id", context.userId)
        .eq("plugin_connection_id", data.connectionId)
        .maybeSingle();
      if (attachmentError) throw new Error("Could not verify the attached Supabase project's Agent access.");
      actionPermitted = Boolean(attachment);
    }
    if (!actionPermitted) throw new Error("This Agent action is not permitted for the selected project. Enable it in Plugin Center first.");
    const alwaysConfirm = new Set(["repositories.delete", "tables.drop", "projects.delete", "auth.manage", "domains.manage"]);
    if ((alwaysConfirm.has(data.action) || permission?.require_approval_for?.includes(data.action)) && !data.approved) {
      throw new Error("This action requires explicit user approval before it can run.");
    }

    const { data: secret, error: secretError } = await supabaseAdmin.rpc("get_user_plugin_connection_secret", {
      p_connection_id: data.connectionId, p_user_id: context.userId,
    });
    const secretPayload = secret as unknown as { token_payload?: Record<string, unknown> } | null;
    if (secretError || !secretPayload?.token_payload) throw new Error("The plugin credential is unavailable. Reconnect the account.");
    const tokenPayload = secretPayload.token_payload;
    const isSupabasePersonalAccessToken = connection.provider === "supabase" && (
      tokenPayload.auth_method === "personal_access_token" ||
      connection.provider_account_id?.startsWith("personal-access-token:") ||
      (Array.isArray(connection.scopes) && connection.scopes.includes("personal_access_token"))
    );
    if (connection.provider === "supabase" && !isSupabasePersonalAccessToken) {
      const grantedScopes = new Set([
        ...(Array.isArray(connection.scopes) ? connection.scopes.filter((scope: unknown): scope is string => typeof scope === "string") : []),
        ...(typeof tokenPayload.scope === "string" ? tokenPayload.scope.split(/\s+/).filter(Boolean) : []),
      ]);
      const requiredScopesByAction: Record<string, string[]> = {
        "schemas.read": ["database:read"],
        "security.audit": ["database:read"],
        "sql.read": ["database:read"],
        "sql.write": ["database:write"],
        "tables.create": ["database:write"],
        "tables.alter": ["database:write"],
        "tables.drop": ["database:write"],
        "migrations.apply": ["database:write", "database:read"],
      };
      const requiredScopes = requiredScopesByAction[data.action] ?? [];
      const missingScopes = requiredScopes.filter((scope) => !grantedScopes.has(scope));
      if (missingScopes.length) {
        throw new Error(
          "Your Supabase authorization is missing " + missingScopes.join(" and ") +
          ". This database action was not sent. Enable these scopes in the ExpertsTeam OAuth app's Supabase Dashboard settings, then reconnect Supabase in ExpertsTeam to grant the updated access.",
        );
      }
    }
    let token = typeof tokenPayload.access_token === "string" ? tokenPayload.access_token : "";
    let vercelTeamId = typeof tokenPayload.team_id === "string" ? tokenPayload.team_id : null;
    if (connection.provider === "vercel") {
      const credentials = await getVercelAccessToken(context.userId, data.connectionId);
      token = credentials.token;
      vercelTeamId = credentials.teamId;
    } else if (!token) {
      throw new Error("The plugin access token is missing.");
    }

    let result: Json = null;
    let resource: string | null = null;
    if (connection.provider === "github") {
      const base = "https://api.github.com";
      if (data.action === "repositories.read") {
        result = await checkedJson(base + "/user/repos?per_page=100&sort=updated", token, {}, true);
      } else if (data.action === "files.read") {
        const owner = readString(payload, "owner", 100);
        const repo = readString(payload, "repo", 100);
        const path = readString(payload, "path", 1000).split("/").map(encodeURIComponent).join("/");
        const branch = typeof payload.branch === "string" ? "?ref=" + encodeURIComponent(payload.branch) : "";
        const file = await checkedJson(base + "/repos/" + encodeURIComponent(owner) + "/" + encodeURIComponent(repo) + "/contents/" + path + branch, token, {}, true);
        if (file.type !== "file" || typeof file.content !== "string") throw new Error("The selected GitHub path is not a file.");
        result = { path: file.path, sha: file.sha, content: Buffer.from(file.content.replace(/\n/g, ""), "base64").toString("utf8"), encoding: "utf-8" };
        resource = owner + "/" + repo + "/" + path;
      } else if (data.action === "files.write") {
        const owner = readString(payload, "owner", 100);
        const repo = readString(payload, "repo", 100);
        const path = readString(payload, "path", 1000).split("/").map(encodeURIComponent).join("/");
        const content = readString(payload, "content", 800000);
        const message = readString(payload, "message", 200);
        const branch = typeof payload.branch === "string" ? payload.branch : undefined;
        const sha = typeof payload.sha === "string" ? payload.sha : undefined;
        const body: Record<string, unknown> = { message, content: Buffer.from(content, "utf8").toString("base64") };
        if (branch) body.branch = branch;
        if (sha) body.sha = sha;
        result = await checkedJson(base + "/repos/" + encodeURIComponent(owner) + "/" + encodeURIComponent(repo) + "/contents/" + path, token, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }, true);
        resource = owner + "/" + repo + "/" + path;
      } else if (data.action === "branches.create") {
        const owner = readString(payload, "owner", 100);
        const repo = readString(payload, "repo", 100);
        const branch = readString(payload, "branch", 200);
        const baseBranch = typeof payload.baseBranch === "string" ? payload.baseBranch : "main";
        const ref = await checkedJson(base + "/repos/" + encodeURIComponent(owner) + "/" + encodeURIComponent(repo) + "/git/ref/heads/" + encodeURIComponent(baseBranch), token, {}, true);
        result = await checkedJson(base + "/repos/" + encodeURIComponent(owner) + "/" + encodeURIComponent(repo) + "/git/refs", token, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ref: "refs/heads/" + branch, sha: ref.object.sha }) }, true);
        resource = owner + "/" + repo + ":" + branch;
      } else if (data.action === "pull_requests.read" || data.action === "pull_requests.create") {
        const owner = readString(payload, "owner", 100);
        const repo = readString(payload, "repo", 100);
        const url = base + "/repos/" + encodeURIComponent(owner) + "/" + encodeURIComponent(repo) + "/pulls";
        if (data.action === "pull_requests.read") result = await checkedJson(url + "?state=all&per_page=100", token, {}, true);
        else result = await checkedJson(url, token, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: readString(payload, "title", 200), head: readString(payload, "head", 200), base: readString(payload, "base", 200), body: typeof payload.body === "string" ? payload.body.slice(0, 10000) : "" }) }, true);
        resource = owner + "/" + repo;
      } else if (data.action === "issues.read" || data.action === "issues.create") {
        const owner = readString(payload, "owner", 100);
        const repo = readString(payload, "repo", 100);
        const url = base + "/repos/" + encodeURIComponent(owner) + "/" + encodeURIComponent(repo) + "/issues";
        if (data.action === "issues.read") result = await checkedJson(url + "?state=all&per_page=100", token, {}, true);
        else result = await checkedJson(url, token, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: readString(payload, "title", 200), body: typeof payload.body === "string" ? payload.body.slice(0, 10000) : "" }) }, true);
        resource = owner + "/" + repo;
      } else if (data.action === "repositories.delete") {
        const owner = readString(payload, "owner", 100);
        const repo = readString(payload, "repo", 100);
        result = await checkedJson(base + "/repos/" + encodeURIComponent(owner) + "/" + encodeURIComponent(repo), token, { method: "DELETE" }, true);
        resource = owner + "/" + repo;
      } else {
        throw new Error("This GitHub action is not implemented yet.");
      }
    } else if (connection.provider === "supabase") {
      const api = "https://api.supabase.com/v1";
      let linkedProjectRef: string | null = null;
      const projectScopedActions = new Set(["security.audit", "schemas.read", "sql.read", "sql.write", "migrations.apply", "tables.create", "tables.alter", "tables.drop"]);
      if (projectScopedActions.has(data.action)) {
        if (!data.projectId) throw new Error("Attach a Supabase project to this DevStudio project before running database actions.");
        const { data: projectLink, error: projectLinkError } = await supabaseAdmin
          .from("project_supabase_links")
          .select("supabase_project_ref,plugin_connection_id")
          .eq("project_id", data.projectId)
          .eq("user_id", context.userId)
          .maybeSingle();
        if (projectLinkError) throw new Error("Could not verify the Supabase project attachment.");
        if (!projectLink || projectLink.plugin_connection_id !== data.connectionId) {
          throw new Error("This Supabase account is not the account attached to the selected DevStudio project.");
        }
        linkedProjectRef = String(projectLink.supabase_project_ref);
      }
      if (tokenPayload.expires_at && Number(tokenPayload.expires_at) < Date.now() + 60000 && typeof tokenPayload.refresh_token === "string") {
        const clientId = process.env["SUPABASE_OAUTH_CLIENT_ID"];
        const clientSecret = process.env["SUPABASE_OAUTH_CLIENT_SECRET"];
        if (!clientId || !clientSecret) throw new Error("Supabase OAuth refresh is not configured.");
        const refreshed = await fetch(api + "/oauth/token", {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded", Authorization: "Basic " + Buffer.from(clientId + ":" + clientSecret).toString("base64") },
          body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: String(tokenPayload.refresh_token) }),
          signal: AbortSignal.timeout(15000),
        });
        const refreshedData = await refreshed.json() as Record<string, unknown>;
        if (!refreshed.ok || typeof refreshedData.access_token !== "string") throw new Error("Supabase authorization expired. Reconnect your Supabase account.");
        tokenPayload.access_token = refreshedData.access_token;
        tokenPayload.refresh_token = refreshedData.refresh_token ?? tokenPayload.refresh_token;
        tokenPayload.expires_at = Date.now() + Number(refreshedData.expires_in ?? 3600) * 1000;
        if (typeof refreshedData.scope === "string") tokenPayload.scope = refreshedData.scope;
        token = String(tokenPayload.access_token);
        const { error } = await supabaseAdmin.rpc("store_plugin_oauth_connection", {
          p_user_id: context.userId, p_provider: "supabase", p_display_name: connection.display_name,
          p_provider_account_id: "management-account", p_provider_username: "Supabase Management",
          p_scopes: typeof refreshedData.scope === "string" ? refreshedData.scope.split(/\\s+/).filter(Boolean) : (Array.isArray(connection.scopes) ? connection.scopes : []), p_token_payload: tokenPayload as Json,
        });
        if (error) throw new Error("Could not rotate the Supabase OAuth token.");
      }
      if (data.action === "organizations.read") {
        result = await checkedJson(api + "/organizations", token);
      } else if (data.action === "projects.read") {
        result = await checkedJson(api + "/projects", token);
      } else if (data.action === "migrations.apply") {
        const ref = readString(payload, "projectRef", 64);
        if (linkedProjectRef && ref !== linkedProjectRef) throw new Error("Supabase actions are restricted to the project attached to this DevStudio project.");
        const sql = readString(payload, "sql", 800000);
        const name = readString(payload, "name", 120);
        if (!/^[a-z0-9]+(?:_[a-z0-9]+)*$/.test(name)) throw new Error("Migration name must use lowercase snake_case.");
        if (/\b(?:copy\s+[^;]*\bfrom\s+(?:program|['"])|pg_read_file|pg_read_binary_file|pg_ls_dir|lo_import|lo_export)\b/i.test(sql)) {
          throw new Error("Server filesystem and operating-system access is not available through DevStudio SQL.");
        }
        if (/\b(?:drop|truncate)\b|\bdelete\s+from\b/i.test(sql) && !data.approved) {
          throw new Error("Destructive database migrations require explicit user approval.");
        }
        const execution = await checkedJson(api + "/projects/" + encodeURIComponent(ref) + "/database/migrations", token, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name, query: sql }),
        }, false, 55_000);
        const verification = await verifySupabaseMigrationTables(api, token, ref, sql);
        result = { execution, verification };
        resource = ref + "/migrations/" + name;
      } else if (data.action === "security.audit") {
        const ref = readString(payload, "projectRef", 64);
        if (linkedProjectRef && ref !== linkedProjectRef) throw new Error("Supabase actions are restricted to the project attached to this DevStudio project.");
        const [advisor, rls] = await Promise.all([
          checkedJson(api + "/projects/" + encodeURIComponent(ref) + "/advisors/security?lint_type=sql", token),
          checkedJson(api + "/projects/" + encodeURIComponent(ref) + "/database/query/read-only", token, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ query: "select n.nspname as schema_name,c.relname as table_name,c.relrowsecurity as rls_enabled,c.relforcerowsecurity as rls_forced,coalesce(json_agg(json_build_object('name',p.polname,'command',case p.polcmd when 'r' then 'SELECT' when 'a' then 'INSERT' when 'w' then 'UPDATE' when 'd' then 'DELETE' when '*' then 'ALL' else p.polcmd::text end,'roles',array(select case when r.role_oid=0 then 'public' else pg_get_userbyid(r.role_oid) end from unnest(p.polroles) as r(role_oid)),'using',pg_get_expr(p.polqual,p.polrelid),'with_check',pg_get_expr(p.polwithcheck,p.polrelid))) filter(where p.oid is not null),'[]'::json) as policies from pg_class c join pg_namespace n on n.oid=c.relnamespace left join pg_policy p on p.polrelid=c.oid where n.nspname not in ('pg_catalog','information_schema') and c.relkind in ('r','p') and c.relpersistence<>'t' group by n.nspname,c.relname,c.relrowsecurity,c.relforcerowsecurity order by n.nspname,c.relname limit 500" }),
          }),
        ]);
        result = { projectRef: ref, advisor, rls };
        resource = ref;
      } else if (data.action === "schemas.read" || data.action === "sql.read" || data.action === "sql.write" || data.action === "tables.create" || data.action === "tables.alter" || data.action === "tables.drop") {
        const ref = readString(payload, "projectRef", 64);
        if (linkedProjectRef && ref !== linkedProjectRef) throw new Error("Supabase actions are restricted to the project attached to this DevStudio project.");
        const sql = data.action === "schemas.read"
          ? "select table_schema, table_name, column_name, data_type from information_schema.columns where table_schema not in ('pg_catalog','information_schema') order by table_schema,table_name,ordinal_position limit 500"
          : readString(payload, "sql", 50000);
        const normalizedSql = sql
          .replace(/^(?:\s|--[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)+/g, "")
          .trim()
          .replace(/;\s*$/, "");
        if (hasMultipleSqlStatements(normalizedSql)) throw new Error("Run one SQL statement per action. Use the transactional migration runner to apply a complete migration file in one request.");
        const first = normalizedSql.split(/\s+/)[0]?.toLowerCase();
        const readOnly = data.action === "schemas.read" || data.action === "sql.read";
        const containsDestructiveDdl = /\b(?:drop|alter|create)\s+table\b/i.test(normalizedSql);
        const containsDestructiveDml = /\b(?:delete\s+from|truncate(?:\s+table)?\b)/i.test(normalizedSql);
        if (data.action === "sql.write" && containsDestructiveDdl) throw new Error("Use the separately permissioned Create, Alter or Drop tables action for table-definition changes.");
        if (data.action === "sql.write" && containsDestructiveDml && !data.approved) throw new Error("DELETE and TRUNCATE statements require explicit confirmation.");
        if (readOnly && !["select", "with", "show", "explain"].includes(first ?? "")) throw new Error("Read-only SQL permission accepts SELECT, WITH, SHOW or EXPLAIN statements only.");
        if (!readOnly) {
          // Permit full application/schema SQL within the verified attached project,
          // including functions, triggers, DO blocks, grants and RLS policies.
          // Keep host filesystem and OS access outside the SQL bridge.
          if (/\b(?:copy\s+[^;]*\bfrom\s+(?:program|['"])|pg_read_file|pg_read_binary_file|pg_ls_dir|lo_import|lo_export)\b/i.test(normalizedSql)) {
            throw new Error("Server filesystem and operating-system access is not available through DevStudio SQL.");
          }
        }
        if (!readOnly && data.action === "tables.create" && !/^create\s+table\b/i.test(normalizedSql)) throw new Error("The Create tables permission only accepts CREATE TABLE statements.");
        if (!readOnly && data.action === "tables.alter" && !/^alter\s+table\b/i.test(normalizedSql)) {
          throw new Error("The Alter tables action only accepts ALTER TABLE statements.");
        }
        if (!readOnly && data.action === "tables.drop" && !/^drop\s+table\b/i.test(normalizedSql)) throw new Error("The Drop tables permission only accepts DROP TABLE statements.");
        const endpoint = readOnly ? "/projects/" + encodeURIComponent(ref) + "/database/query/read-only" : "/projects/" + encodeURIComponent(ref) + "/database/query";
        result = await checkedJson(api + endpoint, token, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ query: sql, ...(readOnly ? {} : { read_only: false }) }) });
        if (!readOnly && ["tables.create", "tables.alter", "tables.drop"].includes(data.action)) {
          const target = parseSqlTableTarget(normalizedSql);
          if (!target) throw new Error("The SQL command completed, but DevStudio could not identify the affected table for verification.");
          const verification = await verifySupabaseTableState(
            api,
            token,
            ref,
            target,
            data.action !== "tables.drop",
          );
          result = { execution: result, verification };
        }
        resource = ref;
      } else if (data.action === "projects.delete") {
        const ref = readString(payload, "projectRef", 64);
        result = await checkedJson(api + "/projects/" + encodeURIComponent(ref), token, { method: "DELETE" });
        resource = ref;
      } else {
        throw new Error("This Supabase Management action is not implemented yet.");
      }
    } else if (connection.provider === "vercel") {
      try {
      const teamId = vercelTeamId;
      const teamQuery = teamId ? "?teamId=" + encodeURIComponent(teamId) : "";
      if (data.action === "projects.read") {
        result = await checkedJson("https://api.vercel.com/v9/projects" + teamQuery, token);
      } else if (data.action === "deployments.read") {
        const projectId = readString(payload, "projectId", 200);
        result = await checkedJson("https://api.vercel.com/v6/deployments?projectId=" + encodeURIComponent(projectId) + (teamId ? "&teamId=" + encodeURIComponent(teamId) : ""), token);
        resource = projectId;
      } else if (data.action === "domains.read" || data.action === "domains.manage") {
        const projectId = readString(payload, "projectId", 200);
        const domain = typeof payload.domain === "string" ? payload.domain.trim().toLowerCase() : "";
        if (data.action === "domains.read") {
          result = await checkedJson("https://api.vercel.com/v9/projects/" + encodeURIComponent(projectId) + "/domains" + teamQuery, token);
          resource = projectId;
        } else {
          const validDomain = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain);
          if (!validDomain) throw new Error("Enter a valid fully qualified domain name.");
          const method = payload.operation === "remove" ? "DELETE" : "POST";
          if (method === "DELETE") {
            result = await checkedJson("https://api.vercel.com/v9/projects/" + encodeURIComponent(projectId) + "/domains/" + encodeURIComponent(domain) + teamQuery, token, { method });
          } else {
            result = await checkedJson("https://api.vercel.com/v10/projects/" + encodeURIComponent(projectId) + "/domains" + teamQuery, token, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ name: domain }),
            });
          }
          resource = projectId + "/" + domain;
        }
      } else {
        throw new Error("This Vercel action is not implemented yet.");
      }
      } catch (error) {
        if (error instanceof Error && (/Provider API 401/i.test(error.message) || /invalidToken/i.test(error.message))) {
          await supabaseAdmin.from("user_plugin_connections")
            .update({ status: "needs_reauth", updated_at: new Date().toISOString() })
            .eq("id", data.connectionId).eq("user_id", context.userId);
          throw new Error("Vercel rejected this saved connection token. Reconnect the Vercel installation in Connections.");
        }
        throw error;
      }
    } else {
      throw new Error("This plugin provider does not have an action executor yet.");
    }

    const { error: auditError } = await supabaseAdmin.from("plugin_audit_logs").insert({
      user_id: context.userId, connection_id: data.connectionId, provider: connection.provider,
      action: data.action, resource, success: true, details: { approved: data.approved },
    });
    if (auditError) console.error("[Plugin Center] Audit write failed:", auditError.message);
    await db.from("user_plugin_connections").update({ last_used_at: new Date().toISOString() })
      .eq("id", data.connectionId).eq("user_id", context.userId);
    return { ok: true, result };
}

export async function executePluginActionForTerminal(
  input: z.infer<typeof pluginActionInput>,
  userId: string,
) {
  const data = pluginActionInput.parse(input);
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return executePluginActionCore(data, { supabase: supabaseAdmin, userId });
}

export const executePluginAction = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => pluginActionInput.parse(input))
  .handler(async ({ data, context }) => executePluginActionCore(data, context));
