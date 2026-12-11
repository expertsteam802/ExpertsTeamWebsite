/* eslint-disable @typescript-eslint/no-explicit-any */
import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

export const Route = createFileRoute("/api/platform-media/register-published")({
  server: { handlers: { POST: async ({ request }) => {
    const bearer = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
    if (!bearer) return Response.json({ error: "Sign in to finish publishing." }, { status: 401 });
    const { data: auth, error: authError } = await supabaseAdmin.auth.getUser(bearer);
    if (authError || !auth.user) return Response.json({ error: "Your session expired. Sign in again." }, { status: 401 });
    let body: Record<string, unknown>;
    try { body = await request.json() as Record<string, unknown>; }
    catch { return Response.json({ error: "Invalid published file metadata." }, { status: 400 }); }
    const projectId = String(body.projectId || "");
    const releaseId = String(body.releaseId || "");
    const relativePath = String(body.relativePath || "").replace(/\\/g, "/");
    const mimeType = String(body.mimeType || "application/octet-stream");
    const sizeBytes = Number(body.sizeBytes);
    const parts = relativePath.split("/");
    if (!/^[0-9a-f-]{36}$/i.test(projectId) || !/^[a-zA-Z0-9-]{8,80}$/.test(releaseId)
      || !relativePath || relativePath.startsWith("/") || parts.some((part) => !part || part === "." || part === ".." || part.includes("\\"))) {
      return Response.json({ error: "Invalid published file path." }, { status: 400 });
    }
    const { data: project, error: projectError } = await supabaseAdmin.from("agent_projects")
      .select("id,user_id").eq("id", projectId).maybeSingle();
    if (projectError) return Response.json({ error: "Could not verify project ownership." }, { status: 503 });
    if (!project) return Response.json({ error: "Project not found or access denied." }, { status: 404 });
    const ownerUserId = String(project.user_id);
    if (ownerUserId !== auth.user.id) {
      const { data: roles, error: roleError } = await supabaseAdmin.from("user_roles").select("role").eq("user_id", auth.user.id);
      if (roleError || !(roles ?? []).some((row) => row.role === "creator" || row.role === "admin")) {
        return Response.json({ error: "Project not found or access denied." }, { status: 404 });
      }
    }
    if (!Number.isSafeInteger(sizeBytes) || sizeBytes <= 0 || sizeBytes > 50 * 1024 * 1024) {
      return Response.json({ error: "Published files must be 50 MB or smaller." }, { status: 413 });
    }
    const objectPath = "Published_Apps/" + ownerUserId + "/" + projectId + "/" + releaseId + "/" + relativePath;
    const { data: signed, error: signedError } = await supabaseAdmin.storage.from("published-apps").createSignedUrl(objectPath, 60);
    if (signedError || !signed?.signedUrl) return Response.json({ error: "The uploaded Supabase object could not be verified." }, { status: 404 });
    const head = await fetch(signed.signedUrl, { method: "HEAD", cache: "no-store" });
    if (!head.ok) return Response.json({ error: "The uploaded Supabase object is not available." }, { status: 404 });
    const actualSize = Number(head.headers.get("content-length") || sizeBytes);
    if (actualSize !== sizeBytes) return Response.json({ error: "The uploaded file size did not match its metadata." }, { status: 409 });
    const { data, error } = await (supabaseAdmin as any).from("platform_storage_objects").upsert({
      storage_class: "supabase", owner_user_id: ownerUserId, project_id: projectId,
      category: "published-app", object_path: objectPath, fallback_bucket: "published-apps",
      fallback_path: objectPath, mime_type: mimeType, size_bytes: sizeBytes,
      visibility: "public", sync_status: "ready", updated_at: new Date().toISOString(),
    }, { onConflict: "storage_class,object_path" }).select("id").single();
    if (error || !data?.id) return Response.json({ error: "Could not register the published file in the platform index." }, { status: 502 });
    return Response.json({ objectId: data.id });
  } } },
});
