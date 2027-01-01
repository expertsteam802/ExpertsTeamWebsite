import { createHash, timingSafeEqual } from "node:crypto";
import { createFileRoute } from "@tanstack/react-router";
import { cleanupExpiredInstaBoxTerminalSessions } from "@/lib/instabox-terminal.server";

function matchesSecret(provided: string, expected: string) {
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(provided), digest(expected));
}

export const Route = createFileRoute("/api/cron/instabox-cleanup")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        if (process.env.VERCEL_ENV && process.env.VERCEL_ENV !== "production") {
          return Response.json({ ok: true, skipped: true, reason: "production-only cleanup" }, { headers: { "Cache-Control": "no-store" } });
        }
        const secret = process.env.CRON_SECRET?.trim();
        const authorization = request.headers.get("authorization") ?? "";
        if (!secret || !matchesSecret(authorization, "Bearer " + secret)) {
          return Response.json({ error: "Unauthorized" }, { status: 401, headers: { "Cache-Control": "no-store" } });
        }
        try {
          const result = await cleanupExpiredInstaBoxTerminalSessions();
          return Response.json({ ok: true, ...result }, { headers: { "Cache-Control": "no-store" } });
        } catch (error) {
          console.error("[InstaBox cron] Cleanup failed:", error);
          return Response.json(
            { ok: false, error: error instanceof Error ? error.message : "InstaBox cleanup failed." },
            { status: 500, headers: { "Cache-Control": "no-store" } },
          );
        }
      },
    },
  },
});
