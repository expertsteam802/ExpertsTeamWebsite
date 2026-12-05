import { createFileRoute } from "@tanstack/react-router";
import { handleGitHubPushWebhook } from "@/lib/github-webhook.server";

export const Route = createFileRoute("/api/plugins/github/webhook")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const event = request.headers.get("x-github-event") ?? "";
        if (event !== "push") return new Response(null, { status: 202 });
        const contentLength = Number(request.headers.get("content-length") ?? 0);
        if (contentLength > 10_000_000) return new Response("Payload too large", { status: 413 });
        const rawBody = await request.text();
        if (rawBody.length > 10_000_000) return new Response("Payload too large", { status: 413 });
        const signature = request.headers.get("x-hub-signature-256") ?? "";
        const deliveryId = request.headers.get("x-github-delivery") ?? "";
        const hookId = request.headers.get("x-github-hook-id") ?? "";
        if (!signature || !deliveryId || !/^\d+$/.test(hookId)) {
          return Response.json({ error: "Missing GitHub webhook verification headers." }, { status: 400 });
        }
        try {
          const result = await handleGitHubPushWebhook({ rawBody, signature, deliveryId, hookId });
          return Response.json(result, { status: 200, headers: { "Cache-Control": "no-store" } });
        } catch (error) {
          const message = error instanceof Error ? error.message : "GitHub webhook processing failed.";
          const status = message.includes("signature verification") ? 401 : 500;
          return Response.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } });
        }
      },
    },
  },
});
