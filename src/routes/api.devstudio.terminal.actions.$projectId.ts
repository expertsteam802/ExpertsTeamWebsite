/* eslint-disable @typescript-eslint/no-explicit-any */
import { timingSafeEqual } from "node:crypto";
import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { executePluginActionForTerminal } from "@/lib/plugin-center.functions";
import { deployProjectToVercelForTerminal } from "@/lib/vercel-deploy.functions";
import { readInstaBoxTerminalFiles } from "@/lib/instabox-terminal.server";
import { authenticateUpstashBoxTerminalSession, readUpstashBoxTerminalFiles, touchUpstashBoxTerminalSession } from "@/lib/upstash-box-terminal.server";
import { readGitHubCodespaceProjectFiles } from "@/lib/github-codespaces.functions";
import { deriveCodespaceActionToken } from "@/lib/github-codespaces-secrets.server";

const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("supabase.sql.read"), sql: z.string().trim().min(1).max(50_000), requestId: z.string().uuid() }),
  z.object({ action: z.literal("supabase.sql.write"), sql: z.string().trim().min(1).max(50_000), requestId: z.string().uuid() }),
  z.object({ action: z.literal("supabase.migrations.apply"), sql: z.string().trim().min(1).max(800_000), name: z.string().regex(/^[a-z0-9]+(?:_[a-z0-9]+)*$/).max(120), requestId: z.string().uuid() }),
  z.object({ action: z.literal("supabase.tables.create"), sql: z.string().trim().min(1).max(50_000), requestId: z.string().uuid() }),
  z.object({ action: z.literal("supabase.tables.alter"), sql: z.string().trim().min(1).max(50_000), requestId: z.string().uuid() }),
  z.object({ action: z.literal("supabase.tables.drop"), sql: z.string().trim().min(1).max(50_000), requestId: z.string().uuid() }),
  z.object({ action: z.literal("supabase.schemas.read"), requestId: z.string().uuid() }),
  z.object({ action: z.literal("devstudio.health"), requestId: z.string().uuid() }),
  z.object({ action: z.literal("vercel.deploy"), requestId: z.string().uuid() }),
]);

function bearerToken(request: Request) {
  const match = /^Bearer\s+(.+)$/i.exec(request.headers.get("authorization") ?? "");
  return match?.[1]?.trim() ?? "";
}

function sameSecret(left: string, right: string) {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && a.length > 0 && timingSafeEqual(a, b);
}

export const Route = createFileRoute("/api/devstudio/terminal/actions/$projectId")({
  server: {
    handlers: {
      POST: async ({ request, params }) => {
        try {
          const token = bearerToken(request);
          if (!token) return Response.json({ ok: false, error: "Missing terminal session credential." }, { status: 401 });
          const projectId = z.string().uuid().safeParse(params.projectId);
          if (!projectId.success) return Response.json({ ok: false, error: "Invalid project scope." }, { status: 400 });
          let raw: unknown;
          try {
            const body = await request.text();
            if (Buffer.byteLength(body, "utf8") > 950_000) return Response.json({ ok: false, error: "Action request is too large." }, { status: 413 });
            raw = JSON.parse(body);
          } catch { return Response.json({ ok: false, error: "Invalid action request JSON." }, { status: 400 }); }
          const parsed = actionSchema.safeParse(raw);
          if (!parsed.success) return Response.json({ ok: false, error: "Unsupported or invalid DevStudio action." }, { status: 400 });
          const legacyDdlAction = ["supabase.tables.create", "supabase.tables.alter", "supabase.tables.drop"].includes(parsed.data.action);
          const sqlWrite = parsed.data.action === "supabase.sql.write"
            ? parsed.data.sql.replace(/^(?:\s|--[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)+/g, "").trim()
            : "";
          const sqlWriteChangesSchema = parsed.data.action === "supabase.sql.write" &&
            /^(?:create|alter|drop|truncate|comment|grant|revoke|do|begin)\b/i.test(sqlWrite);
          if (legacyDdlAction || sqlWriteChangesSchema) {
            return Response.json({
              ok: false,
              error: "Schema changes must be combined into one SQL migration file and applied with devstudio supabase migrate --file <path>.",
            }, { status: 400 });
          }

          const db = supabaseAdmin as any;
          const [{ data: sessions, error: sessionError }, { data: codespace, error: codespaceError }] = await Promise.all([
            db.from("instabox_terminal_sessions")
              .select("user_id,project_id,machine_id,terminal_token")
              .eq("project_id", projectId.data)
              .eq("status", "running")
              .gt("expires_at", new Date().toISOString()),
            db.from("user_devstudio_codespaces")
              .select("user_id,codespace_name,state,kilo_runtime_version,codespace_access_token_ciphertext")
              .eq("project_id", projectId.data)
              .maybeSingle(),
          ]);
          if (sessionError || codespaceError) throw new Error("Could not validate the terminal session.");
          const instaBoxSession = (Array.isArray(sessions) ? sessions : []).find((row: any) =>
            typeof row.terminal_token === "string" && sameSecret(row.terminal_token, token),
          );
          const isCodespacesSession = Boolean(
            codespace?.state === "Available" &&
            Number(codespace.kilo_runtime_version) >= 3 &&
            codespace.codespace_access_token_ciphertext &&
            sameSecret(deriveCodespaceActionToken(projectId.data, codespace.codespace_name, codespace.user_id), token),
          );
          const upstashSession = !instaBoxSession && !isCodespacesSession
            ? await authenticateUpstashBoxTerminalSession(projectId.data, token)
            : null;
          const isUpstashSession = Boolean(upstashSession);
          const session = instaBoxSession ?? (isCodespacesSession
            ? { user_id: codespace.user_id, project_id: projectId.data, machine_id: codespace.codespace_name }
            : upstashSession
              ? { user_id: upstashSession.userId, project_id: projectId.data, machine_id: upstashSession.boxId }
              : null);
          if (!session) return Response.json({ ok: false, error: "Terminal session expired or unauthorized." }, { status: 401 });

          const now = new Date();
          if (isCodespacesSession) {
            const { error: activityError } = await db.from("user_devstudio_codespaces")
              .update({ updated_at: now.toISOString() })
              .eq("user_id", session.user_id).eq("project_id", projectId.data);
            if (activityError) throw new Error("Could not refresh the Codespaces terminal session.");
          } else if (isUpstashSession) {
            await touchUpstashBoxTerminalSession(session.user_id, projectId.data, session.machine_id);
          } else {
            const { error: activityError } = await db.from("instabox_terminal_sessions").update({
              last_activity_at: now.toISOString(),
              expires_at: new Date(now.getTime() + 10 * 60 * 1000).toISOString(),
            }).eq("user_id", session.user_id).eq("project_id", projectId.data).eq("machine_id", session.machine_id).eq("status", "running");
            if (activityError) throw new Error("Could not refresh the terminal session.");
          }

          let result: unknown;
          if (parsed.data.action === "devstudio.health") {
            const { data: link, error: linkError } = await db.from("project_supabase_links")
              .select("supabase_project_ref,plugin_connection_id")
              .eq("project_id", projectId.data)
              .eq("user_id", session.user_id)
              .maybeSingle();
            if (linkError) throw new Error("Authenticated terminal, but could not inspect the Supabase attachment.");
            let authorizedActions: string[] = [];
            let supabaseConnectionStatus = "not_connected";
            if (link?.supabase_project_ref && link?.plugin_connection_id) {
              const { data: connection, error: connectionError } = await db.from("user_plugin_connections")
                .select("id,status,scopes")
                .eq("id", link.plugin_connection_id)
                .eq("user_id", session.user_id)
                .eq("provider", "supabase")
                .maybeSingle();
              if (connectionError) throw new Error("Could not verify the attached Supabase Management connection.");
              supabaseConnectionStatus = connection?.status ?? "missing";
              if (connection?.status === "connected") {
                const { data: permissionRows, error: permissionError } = await db.from("user_plugin_permissions")
                  .select("actions,project_id")
                  .eq("connection_id", connection.id)
                  .eq("user_id", session.user_id);
                if (permissionError) throw new Error("Could not verify DevStudio Agent Supabase permissions.");
                const rows = Array.isArray(permissionRows) ? permissionRows : [];
                const scoped = rows.find((row: any) => row.project_id === projectId.data);
                const global = rows.find((row: any) => row.project_id === null);
                const permission = scoped ?? global;
                const allowedActions = new Set(["schemas.read", "sql.read", "sql.write", "migrations.apply"]);
                authorizedActions = Array.isArray(permission?.actions)
                  ? permission.actions.filter((action: unknown): action is string => typeof action === "string" && allowedActions.has(action))
                  : [];
              }
            }
            result = {
              authenticated: true,
              projectId: projectId.data,
              terminalSession: "active",
              supabaseAttached: Boolean(link?.supabase_project_ref && link?.plugin_connection_id),
              supabaseConnectionStatus,
              supabaseAuthorizedActions: authorizedActions,
              supportedActions: ["devstudio.health", "supabase.schemas.read", "supabase.sql.read", "supabase.sql.write", "supabase.migrations.apply", "vercel.deploy"],
              note: "supabaseAuthorizedActions lists the actions this project can actually execute; supportedActions lists bridge capabilities only.",
            };
          } else if (parsed.data.action === "vercel.deploy") {
            const workspaceSnapshot = isCodespacesSession
              ? await readGitHubCodespaceProjectFiles(session.user_id, projectId.data)
              : isUpstashSession
                ? await readUpstashBoxTerminalFiles(session.user_id, projectId.data, session.machine_id)
                : await readInstaBoxTerminalFiles(session.user_id, projectId.data, session.machine_id);
            result = await deployProjectToVercelForTerminal(session.user_id, projectId.data, workspaceSnapshot);
          } else {
            const { data: link, error: linkError } = await db.from("project_supabase_links")
              .select("supabase_project_ref,plugin_connection_id")
              .eq("project_id", projectId.data)
              .eq("user_id", session.user_id)
              .maybeSingle();
            if (linkError) throw new Error("Could not inspect the attached Supabase project.");
            if (!link?.plugin_connection_id || !link?.supabase_project_ref) {
              throw new Error("No Supabase project is attached to this DevStudio project.");
            }
            const action = parsed.data.action === "supabase.migrations.apply" ? "migrations.apply"
              : parsed.data.action === "supabase.sql.read" ? "sql.read"
              : parsed.data.action === "supabase.sql.write" ? "sql.write"
                : parsed.data.action === "supabase.tables.create" ? "tables.create"
                  : parsed.data.action === "supabase.tables.alter" ? "tables.alter"
                    : parsed.data.action === "supabase.tables.drop" ? "tables.drop" : "schemas.read";
            result = await executePluginActionForTerminal({
              connectionId: link.plugin_connection_id,
              projectId: projectId.data,
              action,
              payload: {
                projectRef: link.supabase_project_ref,
                ...(parsed.data.action === "supabase.schemas.read" ? {} : { sql: parsed.data.sql }),
                ...(parsed.data.action === "supabase.migrations.apply" ? { name: parsed.data.name } : {}),
              },
              // The terminal session authorizes access only to the attached project;
              // it is not explicit user approval for destructive SQL or table drops.
              approved: false,
            }, session.user_id);
          }
          return Response.json({ ok: true, requestId: parsed.data.requestId, action: parsed.data.action, result });
        } catch (error) {
          const message = error instanceof Error ? error.message : "DevStudio action failed.";
          const status = /requires explicit user approval|not permitted|not attached|not connected|permission/i.test(message) ? 403 : 502;
          console.error("[DevStudio terminal action]", { error: message });
          return Response.json({ ok: false, error: message }, { status });
        }
      },
    },
  },
});
