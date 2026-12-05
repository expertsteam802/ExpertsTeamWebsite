import { createFileRoute } from "@tanstack/react-router";
import { downloadPlatformDriveObjectById } from "@/lib/platform-storage.server";

export const Route = createFileRoute("/api/platform-media/$id")({
  server: { handlers: { GET: async ({ params }) => {
    if (!/^[0-9a-f-]{36}$/i.test(params.id)) return new Response("Not found", { status: 404 });
    try {
      const file = await downloadPlatformDriveObjectById(params.id);
      if (file.visibility !== "public" && file.visibility !== "shared") return new Response("Not found", { status: 404 });
      return new Response(file.bytes, { headers: {
        "Content-Type": file.mimeType,
        "Content-Length": String(file.sizeBytes),
        "Cache-Control": "public, max-age=300, stale-while-revalidate=3600",
        "X-Content-Type-Options": "nosniff",
        "Cross-Origin-Resource-Policy": "cross-origin",
      } });
    } catch {
      return new Response("Media unavailable", { status: 404, headers: { "Cache-Control": "no-store" } });
    }
  } } },
});
