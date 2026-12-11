import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { startPlatformDriveResumableUpload } from "@/lib/platform-storage.server";

const MIME: Record<string, string[]> = {
  game: ["application/zip", "application/octet-stream", "text/html", "text/javascript", "application/javascript", "application/wasm"],
  app: ["text/", "image/", "font/", "application/"],
  book: ["application/pdf", "application/epub+zip", "application/octet-stream"],
  video: ["video/", "audio/"],
  lesson: ["image/", "video/", "audio/", "application/pdf", "application/octet-stream"],
  resource: ["image/", "video/", "audio/", "application/pdf", "application/zip", "application/octet-stream", "text/"],
};

export const Route = createFileRoute("/api/platform-media/start")({
  server: { handlers: { POST: async ({ request }) => {
    const bearer = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
    if (!bearer) return Response.json({ error: "Sign in to upload." }, { status: 401 });
    const { data: auth, error: authError } = await supabaseAdmin.auth.getUser(bearer);
    if (authError || !auth.user) return Response.json({ error: "Your session expired. Sign in again." }, { status: 401 });
    let body: Record<string, unknown>;
    try { body = await request.json() as Record<string, unknown>; }
    catch { return Response.json({ error: "Invalid upload request." }, { status: 400 }); }
    const category = String(body.category || "resource");
    const scope = String(body.scope || "shared");
    const mimeType = String(body.mimeType || "application/octet-stream");
    const sizeBytes = Number(body.sizeBytes);
    const fileName = String(body.fileName || "upload.bin").replace(/[^\w.-]+/g, "_").slice(0, 160) || "upload.bin";
    if (!Object.prototype.hasOwnProperty.call(MIME, category) || !MIME[category]!.some((prefix) => prefix.endsWith("/") ? mimeType.startsWith(prefix) : mimeType === prefix)) {
      return Response.json({ error: "This file type is not supported for the selected category." }, { status: 415 });
    }
    if (!Number.isSafeInteger(sizeBytes) || sizeBytes <= 0 || sizeBytes > 200 * 1024 * 1024) {
      return Response.json({ error: "Files must be between 1 byte and 200 MB." }, { status: 413 });
    }
    const { data: roles, error: roleError } = await supabaseAdmin.from("user_roles").select("role").eq("user_id", auth.user.id);
    if (roleError) return Response.json({ error: "Could not verify your storage permissions. Please retry." }, { status: 503 });
    const creatorAccess = (roles ?? []).some((row) => row.role === "admin" || row.role === "creator");
    if ((roles ?? []).some((row) => row.role === "admin" || row.role === "developer")) {
      return Response.json({ error: "Privileged uploads use the platform Supabase storage path." }, { status: 409 });
    }
    let objectPath = "";
    let projectId: string | null = null;
    let releaseId = "";
    if (scope === "published") {
      projectId = String(body.projectId || "");
      releaseId = String(body.releaseId || "");
      const relativePath = String(body.relativePath || "").replace(/\\/g, "/");
      const parts = relativePath.split("/");
      if (category !== "app" || !/^[0-9a-f-]{36}$/i.test(projectId) || !/^[a-zA-Z0-9-]{8,80}$/.test(releaseId)
        || !relativePath || relativePath.startsWith("/") || parts.some((part) => !part || part === "." || part === ".." || part.includes("\\"))) {
        return Response.json({ error: "Invalid published release metadata." }, { status: 400 });
      }
      const { data: project, error: projectError } = await supabaseAdmin.from("agent_projects")
        .select("id,user_id").eq("id", projectId).maybeSingle();
      if (projectError) return Response.json({ error: "Could not verify project ownership." }, { status: 503 });
      if (!project || (project.user_id !== auth.user.id && !creatorAccess)) return Response.json({ error: "Project not found or access denied." }, { status: 404 });
      objectPath = "Published_Apps/" + project.user_id + "/" + projectId + "/" + releaseId + "/" + relativePath;
    } else if (scope === "shared") {
      objectPath = "Shared/" + category + "/" + auth.user.id + "/" + crypto.randomUUID() + "-" + fileName;
    } else {
      return Response.json({ error: "Unsupported upload scope." }, { status: 400 });
    }
    try {
      const result = await startPlatformDriveResumableUpload({
        objectPath, mimeType, category: scope === "published" ? "published-app" : "shared-" + category,
        sizeBytes, ownerUserId: scope === "published" && projectId ? (await supabaseAdmin.from("agent_projects").select("user_id").eq("id", projectId).maybeSingle()).data?.user_id ?? auth.user.id : auth.user.id, projectId, visibility: "public",
      });
      return Response.json({ objectId: result.objectId, storage: "drive" });
    } catch (error) {
      return Response.json({ error: "Google Drive could not start this upload. " + (error instanceof Error ? error.message : "Try again.") }, { status: 503 });
    }
  } } },
});
