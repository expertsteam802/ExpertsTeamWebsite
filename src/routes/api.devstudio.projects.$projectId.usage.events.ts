/* eslint-disable @typescript-eslint/no-explicit-any */
import { timingSafeEqual } from "node:crypto";
import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

const eventSchema = z.object({
  type: z.literal("usage"),
  eventId: z.string().uuid(),
  projectId: z.string().uuid(),
  sessionId: z.string().trim().min(1).max(160),
  provider: z.string().trim().min(1).max(120),
  model: z.string().trim().min(1).max(240),
  tokens: z.object({
    input: z.number().int().min(0).max(10_000_000_000),
    output: z.number().int().min(0).max(10_000_000_000),
    reasoning: z.number().int().min(0).max(10_000_000_000).optional().default(0),
    cacheRead: z.number().int().min(0).max(10_000_000_000).optional().default(0),
    cacheWrite: z.number().int().min(0).max(10_000_000_000).optional().default(0),
  }),
  providerReportedCostUsd: z.number().finite().min(0).max(1_000_000).optional(),
  occurredAt: z.string().datetime(),
});

const batchSchema = z.object({ events: z.array(eventSchema).min(1).max(100) });

function bearerToken(request: Request) {
  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(header);
  return match?.[1]?.trim() ?? "";
}

function sameSecret(left: string, right: string) {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && a.length > 0 && timingSafeEqual(a, b);
}

export const Route = createFileRoute("/api/devstudio/projects/$projectId/usage/events")({
  server: {
    handlers: {
      POST: async ({ request, params }) => {
        try {
          const token = bearerToken(request);
          if (!token) return Response.json({ error: "Missing terminal session credential." }, { status: 401 });

          const parsed = batchSchema.safeParse(await request.json());
          if (!parsed.success) return Response.json({ error: "Invalid usage event batch." }, { status: 400 });
          const events = parsed.data.events;
          if (events.some((event) => event.projectId !== params.projectId)) {
            return Response.json({ error: "Usage events do not belong to this project." }, { status: 403 });
          }

          // The terminal credential is scoped to one active InstaBox machine and project.
          const db = supabaseAdmin as any;
          const { data: sessions, error: sessionError } = await db
            .from("instabox_terminal_sessions")
            .select("user_id,project_id,machine_id,terminal_token")
            .eq("project_id", params.projectId)
            .eq("status", "running")
            .gt("expires_at", new Date().toISOString());
          if (sessionError) throw new Error("Could not validate terminal session.");
          const session = (Array.isArray(sessions) ? sessions : []).find((row: any) =>
            typeof row.terminal_token === "string" && sameSecret(row.terminal_token, token),
          );
          if (!session) return Response.json({ error: "Terminal session expired or unauthorized." }, { status: 401 });

          const rows = events.map((event) => ({
            project_id: params.projectId,
            user_id: session.user_id,
            event_id: event.eventId,
            session_id: event.sessionId,
            provider: event.provider,
            model: event.model,
            input_tokens: event.tokens.input,
            output_tokens: event.tokens.output,
            reasoning_tokens: event.tokens.reasoning ?? 0,
            cache_read_tokens: event.tokens.cacheRead ?? 0,
            cache_write_tokens: event.tokens.cacheWrite ?? 0,
            provider_reported_cost_usd: event.providerReportedCostUsd ?? null,
            occurred_at: event.occurredAt,
          }));
          const { error: insertError } = await db
            .from("devstudio_project_usage_events")
            .upsert(rows, { onConflict: "project_id,event_id", ignoreDuplicates: true });
          if (insertError) throw new Error("Could not store provisional project usage.");
          return Response.json({ accepted: rows.length, provisional: true });
        } catch (error) {
          console.error("[DevStudio usage ingestion]", error);
          return Response.json(
            { error: error instanceof Error ? error.message : "Usage ingestion failed." },
            { status: 500 },
          );
        }
      },
    },
  },
});
