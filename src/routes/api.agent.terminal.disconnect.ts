import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { deleteInstaBoxTerminalSession } from "@/lib/instabox-terminal.server";

const inputSchema = z.object({
  projectId: z.string().uuid(),
  machineId: z.string().trim().min(3).max(128).regex(/^[A-Za-z0-9_-]+$/),
});

export const Route = createFileRoute("/api/agent/terminal/disconnect")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const authorization = request.headers.get("authorization") ?? "";
        const bearer = /^Bearer\s+(.+)$/i.exec(authorization)?.[1]?.trim() ?? "";
        if (!bearer) return Response.json({ error: "Sign in to disconnect the terminal." }, { status: 401 });

        const { data: auth, error: authError } = await supabaseAdmin.auth.getUser(bearer);
        if (authError || !auth.user) {
          return Response.json({ error: "Your session expired. Sign in again." }, { status: 401 });
        }

        let body: unknown;
        try {
          body = await request.json();
        } catch {
          return Response.json({ error: "Invalid terminal disconnect request." }, { status: 400 });
        }
        const parsed = inputSchema.safeParse(body);
        if (!parsed.success) return Response.json({ error: "Invalid terminal disconnect request." }, { status: 400 });

        const { projectId, machineId } = parsed.data;
        const { data: project, error: projectError } = await supabaseAdmin
          .from("agent_projects")
          .select("id,user_id")
          .eq("id", projectId)
          .maybeSingle();
        if (projectError) {
          return Response.json({ error: "Could not verify project access." }, { status: 503 });
        }
        if (!project) return Response.json({ error: "Project not found or access denied." }, { status: 404 });

        if (project.user_id !== auth.user.id) {
          const { data: roles, error: roleError } = await supabaseAdmin
            .from("user_roles")
            .select("role")
            .eq("user_id", auth.user.id);
          if (roleError) return Response.json({ error: "Could not verify workspace permissions." }, { status: 503 });
          const allowed = (roles ?? []).some((row) => ["admin", "creator", "developer"].includes(String(row.role)));
          if (!allowed) return Response.json({ error: "Project not found or access denied." }, { status: 404 });
        }

        const { data: session, error: sessionError } = await supabaseAdmin
          .from("instabox_terminal_sessions")
          .select("machine_id")
          .eq("user_id", auth.user.id)
          .eq("project_id", projectId)
          .eq("machine_id", machineId)
          .maybeSingle();
        if (sessionError) return Response.json({ error: "Could not verify terminal ownership." }, { status: 503 });
        // The server-side delete helper also verifies immutable user/project labels
        // when a database row was lost, so an orphaned machine can still be removed.
        void session;

        try {
          const result = await deleteInstaBoxTerminalSession(auth.user.id, projectId, machineId);
          return Response.json({ ok: true, deleted: result.deleted });
        } catch (error) {
          console.error("[Agent Studio] Page-exit terminal cleanup failed:", {
            projectId,
            machineId,
            error: error instanceof Error ? error.message : String(error),
          });
          return Response.json({ error: "The terminal could not be fully deleted. Automatic cleanup will retry." }, { status: 502 });
        }
      },
    },
  },
});
