/* eslint-disable @typescript-eslint/no-explicit-any */
import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { uploadPlatformDriveFile } from "@/lib/platform-storage.server";
import { createHash } from "node:crypto";
import { parseFormDataWithLimit, RequestBodyTooLargeError } from "@/lib/request-body-limit";
import { scanProjectSecurity } from "@/lib/project-security-scan";

const MAX_BYTES = 200 * 1024 * 1024;
const MIME_BY_CATEGORY: Record<string, string[]> = {
  game: ["application/zip", "application/octet-stream", "text/html", "application/javascript", "application/wasm"],
  app: ["text/", "image/", "font/", "application/"],
  book: ["application/pdf", "application/epub+zip", "application/octet-stream"],
  video: ["video/", "audio/"],
  lesson: ["image/", "video/", "audio/", "application/pdf", "application/octet-stream"],
  resource: ["image/", "video/", "audio/", "application/pdf", "application/zip", "application/octet-stream", "text/"],
};

export const Route = createFileRoute("/api/platform-media/upload")({
  server: { handlers: { POST: async ({ request }) => {
    const contentLength = Number(request.headers.get("content-length") ?? 0);
    if (Number.isFinite(contentLength) && contentLength > MAX_BYTES + 1024 * 1024) {
      return Response.json({ error: "Files must be 200MB or smaller." }, { status: 413 });
    }
    const bearer = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
    if (!bearer) return Response.json({ error: "Sign in to upload." }, { status: 401 });
    const { data: auth, error: authError } = await supabaseAdmin.auth.getUser(bearer);
    if (authError || !auth.user) return Response.json({ error: "Your session expired. Sign in again." }, { status: 401 });
    let form: FormData;
    try {
      form = await parseFormDataWithLimit(request, MAX_BYTES + 1024 * 1024);
    } catch (error) {
      if (error instanceof RequestBodyTooLargeError) {
        return Response.json({ error: "Upload requests must be 200MB or smaller, including multipart overhead." }, { status: 413 });
      }
      return Response.json({ error: "The upload form could not be parsed." }, { status: 400 });
    }
    const file = form.get("file");
    const category = String(form.get("category") || "resource");
    const scope = String(form.get("scope") || "shared");
    const projectId = String(form.get("projectId") || "");
    const releaseId = String(form.get("releaseId") || "");
    const relativePath = String(form.get("relativePath") || "");
    if (!Object.prototype.hasOwnProperty.call(MIME_BY_CATEGORY, category)) {
      return Response.json({ error: "Choose a supported upload category." }, { status: 400 });
    }
    if (!(file instanceof File)) return Response.json({ error: "Choose a file to upload." }, { status: 400 });
    if (file.size > MAX_BYTES) return Response.json({ error: "Files must be 200MB or smaller." }, { status: 413 });
    const allowed = MIME_BY_CATEGORY[category] ?? MIME_BY_CATEGORY.resource ?? [];
    const type = file.type || "application/octet-stream";
    if (!allowed.some((prefix) => prefix.endsWith("/") ? type.startsWith(prefix) : type === prefix)) {
      return Response.json({ error: "This file type is not supported for the selected category." }, { status: 415 });
    }
    const { data: roles, error: roleError } = await supabaseAdmin.from("user_roles").select("role").eq("user_id", auth.user.id);
    if (roleError) return Response.json({ error: "Could not verify your platform storage permissions. Please retry." }, { status: 503 });
    const privileged = (roles ?? []).some((row) => row.role === "admin" || row.role === "developer");
    const creatorAccess = (roles ?? []).some((row) => row.role === "admin" || row.role === "creator");
    const safeName = file.name.replace(/[^\w.-]+/g, "_").slice(0, 160) || "upload.bin";
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (scope === "published") {
      if (category !== "app" || !/^[0-9a-f-]{36}$/i.test(projectId) || !/^[a-zA-Z0-9-]{8,80}$/.test(releaseId)) {
        return Response.json({ error: "Invalid published release metadata." }, { status: 400 });
      }
      const { data: project, error: projectError } = await supabaseAdmin.from("agent_projects")
        .select("id,user_id").eq("id", projectId).maybeSingle();
      if (projectError) return Response.json({ error: "Could not verify project ownership." }, { status: 503 });
      if (!project || (project.user_id !== auth.user.id && !creatorAccess)) return Response.json({ error: "Project not found or access denied." }, { status: 404 });
      const projectOwnerId = String(project.user_id);
      const cleanPath = relativePath.replace(/\\/g, "/");
      const parts = cleanPath.split("/");
      if (!cleanPath || cleanPath.startsWith("/") || parts.some((part) => !part || part === "." || part === ".." || part.includes("\\"))) {
        return Response.json({ error: "Invalid published file path." }, { status: 400 });
      }
      const securityReport = scanProjectSecurity({
        [cleanPath]: new TextDecoder().decode(bytes),
      });
      if (securityReport.blocked) {
        return Response.json({
          error: "Publishing blocked by project security checks. Remove environment files, package credentials or hard-coded secrets before publishing.",
        }, { status: 422 });
      }
      const objectPath = "Published_Apps/" + projectOwnerId + "/" + projectId + "/" + releaseId + "/" + cleanPath;
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      if (privileged) {
        const { error: uploadError } = await supabaseAdmin.storage.from("published-apps").upload(objectPath, bytes, { contentType: type, cacheControl: "31536000", upsert: false });
        if (uploadError) return Response.json({ error: "Supabase published-app upload failed: " + uploadError.message }, { status: 502 });
        const { error: indexError } = await (supabaseAdmin as any).from("platform_storage_objects").upsert({
          storage_class: "supabase", owner_user_id: projectOwnerId, project_id: projectId, category: "published-app",
          object_path: objectPath, fallback_bucket: "published-apps", fallback_path: objectPath,
          mime_type: type, size_bytes: bytes.byteLength, sha256, visibility: "public", sync_status: "ready", updated_at: new Date().toISOString(),
        }, { onConflict: "storage_class,object_path" });
        if (indexError) {
          await supabaseAdmin.storage.from("published-apps").remove([objectPath]);
          return Response.json({ error: "Published file index failed: " + indexError.message }, { status: 502 });
        }
      } else {
        try {
          await uploadPlatformDriveFile({ objectPath, bytes, mimeType: type, category: "published-app", ownerUserId: projectOwnerId, projectId, visibility: "public" });
        } catch (error) {
          return Response.json({ error: "Google Drive is unavailable. The published file was not saved. " + (error instanceof Error ? error.message : "Try again.") }, { status: 503 });
        }
      }
      const { data: indexed, error: lookupError } = await (supabaseAdmin as any).from("platform_storage_objects")
        .select("id").eq("storage_class", privileged ? "supabase" : "drive").eq("object_path", objectPath).single();
      if (lookupError || !indexed?.id) return Response.json({ error: "Published file was saved but its storage index could not be read." }, { status: 502 });
      const url = "/api/published-app/" + projectOwnerId + "/" + projectId + "/" + releaseId + "/" + parts.map(encodeURIComponent).join("/");
      return Response.json({ path: url, storage: privileged ? "supabase" : "drive", objectPath, objectId: indexed.id });
    }
    if (scope !== "shared") return Response.json({ error: "Unsupported upload scope." }, { status: 400 });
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
