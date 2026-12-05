import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { uploadPlatformDriveFile } from "@/lib/platform-storage.server";

const MAX_BYTES = 200 * 1024 * 1024;
const MIME_BY_CATEGORY: Record<string, string[]> = {
  game: ["application/zip", "application/octet-stream", "text/html", "application/javascript", "application/wasm"],
  app: ["application/zip", "application/octet-stream", "text/html", "application/javascript", "application/wasm"],
  book: ["application/pdf", "application/epub+zip", "application/octet-stream"],
  video: ["video/", "audio/"],
  lesson: ["image/", "video/", "audio/", "application/pdf", "application/octet-stream"],
  resource: ["image/", "video/", "audio/", "application/pdf", "application/zip", "application/octet-stream", "text/"],
};

export const Route = createFileRoute("/api/platform-media/upload")({
  server: { handlers: { POST: async ({ request }) => {
    const bearer = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
    if (!bearer) return Response.json({ error: "Sign in to upload." }, { status: 401 });
    const { data: auth, error: authError } = await supabaseAdmin.auth.getUser(bearer);
    if (authError || !auth.user) return Response.json({ error: "Your session expired. Sign in again." }, { status: 401 });
    const form = await request.formData();
    const file = form.get("file");
    const category = String(form.get("category") || "resource");
    if (!Object.prototype.hasOwnProperty.call(MIME_BY_CATEGORY, category)) {
      return Response.json({ error: "Choose a supported upload category." }, { status: 400 });
    }
    if (!(file instanceof File)) return Response.json({ error: "Choose a file to upload." }, { status: 400 });
    if (file.size > MAX_BYTES) return Response.json({ error: "Files must be 200MB or smaller." }, { status: 413 });
    const allowed = MIME_BY_CATEGORY[category] ?? MIME_BY_CATEGORY.resource;
    const type = file.type || "application/octet-stream";
    if (!allowed.some((prefix) => prefix.endsWith("/") ? type.startsWith(prefix) : type === prefix)) {
      return Response.json({ error: "This file type is not supported for the selected category." }, { status: 415 });
    }
    const { data: roles } = await supabaseAdmin.from("user_roles").select("role").eq("user_id", auth.user.id);
    const privileged = (roles ?? []).some((row) => row.role === "admin" || row.role === "developer");
    const safeName = file.name.replace(/[^\w.-]+/g, "_").slice(0, 160) || "upload.bin";
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (privileged) {
      const path = auth.user.id + "/" + crypto.randomUUID() + "-" + safeName;
      const { error } = await supabaseAdmin.storage.from("uploads").upload(path, bytes, { contentType: type, cacheControl: "31536000", upsert: false });
      if (error) return Response.json({ error: "Supabase upload failed: " + error.message }, { status: 502 });
      return Response.json({ path, storage: "supabase" });
    }
    try {
      const objectPath = "Shared/" + category + "/" + auth.user.id + "/" + crypto.randomUUID() + "-" + safeName;
      const result = await uploadPlatformDriveFile({ objectPath, bytes, mimeType: type, category: "shared-" + category, ownerUserId: auth.user.id, visibility: "public" });
      if (!result.objectId) throw new Error("Drive upload was saved but its media index could not be found.");
      return Response.json({ path: "/api/platform-media/" + result.objectId, storage: "drive" });
    } catch (error) {
      return Response.json({ error: "Google Drive is unavailable. Your file was not uploaded. " + (error instanceof Error ? error.message : "Try again.") }, { status: 503 });
    }
  } } },
});
