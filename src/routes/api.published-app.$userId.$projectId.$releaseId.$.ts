/* eslint-disable @typescript-eslint/no-explicit-any */
import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { downloadPlatformDriveFile } from "@/lib/platform-storage.server";

const MIME: Record<string, string> = {
  html: "text/html; charset=utf-8", htm: "text/html; charset=utf-8",
  css: "text/css; charset=utf-8", js: "text/javascript; charset=utf-8",
  mjs: "text/javascript; charset=utf-8", json: "application/json; charset=utf-8",
  svg: "image/svg+xml", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg",
  webp: "image/webp", gif: "image/gif", ico: "image/x-icon",
  woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf", otf: "font/otf",
  wasm: "application/wasm", txt: "text/plain; charset=utf-8", xml: "application/xml",
};

const PUBLIC_APP_CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
  "Access-Control-Allow-Headers": "*",
  "Access-Control-Max-Age": "86400",
  "Cross-Origin-Resource-Policy": "cross-origin",
};

export const Route = createFileRoute("/api/published-app/$userId/$projectId/$releaseId/$")({
  server: { handlers: {
    OPTIONS: async () => new Response(null, { status: 204, headers: PUBLIC_APP_CORS_HEADERS }),
    GET: async ({ params }) => {
      const { userId, projectId, releaseId } = params;
      const relativePath = params._splat || "index.html";
      if (!/^[0-9a-f-]{36}$/i.test(userId) || !/^[0-9a-f-]{36}$/i.test(projectId)
        || !/^[a-zA-Z0-9-]{8,80}$/.test(releaseId)) {
        return new Response("Not found", { status: 404 });
      }
      let decoded = "";
      try { decoded = relativePath.split("/").map((part) => decodeURIComponent(part)).join("/"); }
      catch { return new Response("Not found", { status: 404 }); }
      const segments = decoded.replace(/\\/g, "/").split("/");
      if (!decoded || decoded.startsWith("/") || segments.some((part) => !part || part === "." || part === ".." || part.includes("\\") || part.includes("\0"))) {
        return new Response("Not found", { status: 404 });
      }
      const objectPath = "Published_Apps/" + userId + "/" + projectId + "/" + releaseId + "/" + decoded;
      const { data, error } = await (supabaseAdmin as any).from("platform_storage_objects")
        .select("owner_user_id,project_id,visibility,sync_status,mime_type,storage_class,fallback_bucket,fallback_path")
        .in("storage_class", ["drive", "supabase"]).eq("object_path", objectPath)
        .eq("owner_user_id", userId).eq("project_id", projectId)
        .eq("visibility", "public").eq("sync_status", "ready").maybeSingle();
      if (error || !data) return new Response("Not found", { status: 404 });
      try {
        let bytes: Uint8Array;
        if (data.storage_class === "drive") {
          const file = await downloadPlatformDriveFile(objectPath);
          bytes = file.bytes;
        } else if (data.storage_class === "supabase" && data.fallback_bucket === "published-apps" && data.fallback_path === objectPath) {
          const { data: blob, error: storageError } = await supabaseAdmin.storage.from("published-apps").download(objectPath);
          if (storageError || !blob) throw new Error("Published Supabase object unavailable.");
          bytes = new Uint8Array(await blob.arrayBuffer());
        } else {
          return new Response("Not found", { status: 404 });
        }
        const extension = decoded.split(".").pop()?.toLowerCase() || "";
        const contentType = MIME[extension] || data.mime_type || "application/octet-stream";
        return new Response(new Blob([Uint8Array.from(bytes).buffer]), { headers: {
          ...PUBLIC_APP_CORS_HEADERS,
          "Content-Type": contentType,
          "Content-Length": String(bytes.byteLength),
          "Cache-Control": "public, max-age=300, stale-while-revalidate=3600",
          "X-Content-Type-Options": "nosniff",
        } });
      } catch {
        return new Response("Published file unavailable", { status: 503, headers: { "Cache-Control": "no-store" } });
      }
    },
  } },
});
