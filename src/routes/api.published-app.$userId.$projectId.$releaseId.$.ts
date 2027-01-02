import { appUrl } from "@/lib/app-url";
/* eslint-disable @typescript-eslint/no-explicit-any */
import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { downloadPlatformDriveFile } from "@/lib/platform-storage.server";
import { publishedContentSecurityPolicy } from "@/lib/published-content-security";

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
  "Content-Security-Policy": "sandbox allow-scripts allow-forms allow-popups allow-downloads; frame-ancestors *",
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
      const [{ data: project, error: projectError }, { data: release, error: releaseError }] = await Promise.all([
        supabaseAdmin.from("agent_projects")
          .select("id")
          .eq("id", projectId)
          .eq("user_id", userId)
          .eq("published", true)
          .maybeSingle(),
        supabaseAdmin.from("agent_project_deployments")
          .select("id")
          .eq("project_id", projectId)
          .eq("user_id", userId)
          .eq("release_id", releaseId)
          .eq("environment", "production")
          .eq("is_current", true)
          .maybeSingle(),
      ]);
      if (projectError || releaseError || !project || !release) {
        return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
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
        const isHtml = extension === "html" || extension === "htm";
        const contentType = isHtml ? "text/html; charset=utf-8" : MIME[extension] || data.mime_type || "application/octet-stream";
        let body: BodyInit = new Blob([Uint8Array.from(bytes).buffer]);
        if (isHtml) {
          let html = new TextDecoder().decode(bytes);
          // Keep all published assets on the ExpertsTeam public route instead
          // of exposing the underlying Supabase Storage URL in user websites.
          html = html.replaceAll(
            "/storage/v1/object/public/published-apps/",
            "/api/published-app/" + userId + "/" + projectId + "/" + releaseId + "/",
          );
          const { data: ownerPlan } = await (supabaseAdmin as any).rpc("studio_active_plan", { p_user: userId });
          if (ownerPlan?.hide_badge !== true && !html.includes('data-expertsteam-published-badge="true"')) {
            const badge = `<a data-expertsteam-published-badge="true" href="${appUrl("/devstudio")}" target="_blank" rel="noopener noreferrer" aria-label="Built with ExpertsTeam — build your own app" style="position:fixed;right:16px;bottom:16px;z-index:2147483647;display:inline-flex;align-items:center;gap:9px;padding:10px 14px;border:1px solid rgba(103,232,249,.28);border-radius:999px;background:rgba(2,6,23,.94);color:#fff;font:600 12px/1.2 system-ui,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;text-decoration:none;box-shadow:0 12px 36px rgba(2,6,23,.28);backdrop-filter:blur(12px)"><span style="display:inline-flex;width:24px;height:24px;align-items:center;justify-content:center;border-radius:50%;background:rgba(34,211,238,.16);color:#a5f3fc">⚡</span><span>Built with ExpertsTeam</span><span style="color:#a5f3fc">· Build yours</span></a>`;
            html = /<\/body\s*>/i.test(html)
              ? html.replace(/<\/body\s*>/i, badge + "</body>")
              : html + badge;
          }
          body = html;
        }
        const headers = new Headers({
          ...PUBLIC_APP_CORS_HEADERS,
          "Content-Type": contentType,
          "Cache-Control": "public, max-age=300, stale-while-revalidate=3600",
          "X-Content-Type-Options": "nosniff",
          "Content-Disposition": "inline",
        });
        const documentPolicy = publishedContentSecurityPolicy(extension, data.mime_type);
        if (documentPolicy) {
          // Published active documents are user-controlled and must never run
          // with the ExpertsTeam origin or access platform storage.
          headers.set("Content-Security-Policy", documentPolicy);
        }
        if (!isHtml) headers.set("Content-Length", String(bytes.byteLength));
        return new Response(body, { headers });
      } catch {
        return new Response("Published file unavailable", { status: 503, headers: { "Cache-Control": "no-store" } });
      }
    },
  } },
});
