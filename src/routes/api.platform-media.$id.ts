/* eslint-disable @typescript-eslint/no-explicit-any */
import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { deletePlatformDriveObjectById, downloadPlatformDriveObjectById } from "@/lib/platform-storage.server";
import { publishedContentSecurityPolicy } from "@/lib/published-content-security";

export const Route = createFileRoute("/api/platform-media/$id")({
  server: { handlers: {
    GET: async ({ params }) => {
      if (!/^[0-9a-f-]{36}$/i.test(params.id)) return new Response("Not found", { status: 404 });
      try {
        const file = await downloadPlatformDriveObjectById(params.id);
        if (file.visibility !== "public" && file.visibility !== "shared") return new Response("Not found", { status: 404 });
        const headers = new Headers({
          "Content-Type": file.mimeType,
          "Content-Length": String(file.sizeBytes),
          "Cache-Control": "public, max-age=60",
          "X-Content-Type-Options": "nosniff",
          "Cross-Origin-Resource-Policy": "cross-origin",
        });
        const documentPolicy = publishedContentSecurityPolicy("", file.mimeType);
        if (documentPolicy) headers.set("Content-Security-Policy", documentPolicy);
        return new Response(file.bytes, { headers });
      } catch {
        return new Response("Media unavailable", { status: 404, headers: { "Cache-Control": "no-store" } });
      }
    },
    DELETE: async ({ request, params }) => {
      const bearer = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
      if (!bearer) return new Response("Unauthorized", { status: 401 });
      const { data: auth, error } = await supabaseAdmin.auth.getUser(bearer);
      if (error || !auth.user) return new Response("Unauthorized", { status: 401 });
      try {
        const { data: object, error: lookupError } = await (supabaseAdmin as any).from("platform_storage_objects")
          .select("storage_class,owner_user_id,object_path,fallback_bucket,fallback_path,category")
          .eq("id", params.id).maybeSingle();
        if (lookupError || !object) throw new Error("Not found");
        if (object.storage_class === "drive") {
          await deletePlatformDriveObjectById(params.id, auth.user.id);
        } else if (object.storage_class === "supabase" && object.category === "published-app") {
          const { data: roles, error: roleError } = await supabaseAdmin.from("user_roles").select("role").eq("user_id", auth.user.id);
          const privileged = !roleError && (roles ?? []).some((row) => row.role === "admin" || row.role === "developer");
          if (object.owner_user_id !== auth.user.id && !privileged) throw new Error("Not found");
          if (object.fallback_bucket !== "published-apps" || object.fallback_path !== object.object_path) throw new Error("Not found");
          const { error: storageError } = await supabaseAdmin.storage.from("published-apps").remove([object.fallback_path]);
          if (storageError) throw storageError;
          const { error: rowError } = await (supabaseAdmin as any).from("platform_storage_objects").delete().eq("id", params.id);
          if (rowError) throw rowError;
        } else {
          throw new Error("Not found");
        }
        return new Response(null, { status: 204 });
      } catch {
        return new Response("Not found", { status: 404 });
      }
    },
  } },
});
