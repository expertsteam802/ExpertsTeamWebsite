import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { uploadPlatformDriveChunk } from "@/lib/platform-storage.server";

export const Route = createFileRoute("/api/platform-media/chunk")({
  server: { handlers: { PUT: async ({ request }) => {
    const bearer = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
    if (!bearer) return Response.json({ error: "Sign in to continue uploading." }, { status: 401 });
    const { data: auth, error: authError } = await supabaseAdmin.auth.getUser(bearer);
    if (authError || !auth.user) return Response.json({ error: "Your session expired. Sign in again." }, { status: 401 });
    const objectId = request.headers.get("x-upload-object-id") || "";
    const contentRange = request.headers.get("content-range") || "";
    if (!/^[0-9a-f-]{36}$/i.test(objectId) || !contentRange) return Response.json({ error: "Invalid upload chunk metadata." }, { status: 400 });
    const bytes = new Uint8Array(await request.arrayBuffer());
    if (!bytes.byteLength || bytes.byteLength > 4 * 1024 * 1024) return Response.json({ error: "Upload chunks must be 1 byte to 4 MiB." }, { status: 413 });
    const { data: upload, error: uploadError } = await (supabaseAdmin as any)
      .from("platform_storage_objects")
      .select("owner_user_id")
      .eq("id", objectId)
      .eq("storage_class", "drive")
      .maybeSingle();
    if (uploadError || !upload?.owner_user_id) return Response.json({ error: "Upload session not found or access denied." }, { status: 404 });
    const uploadOwnerId = String(upload.owner_user_id);
    if (uploadOwnerId !== auth.user.id) {
      const { data: roles, error: roleError } = await supabaseAdmin.from("user_roles").select("role").eq("user_id", auth.user.id);
      if (roleError || !(roles ?? []).some((row) => row.role === "creator" || row.role === "admin")) {
        return Response.json({ error: "Upload session not found or access denied." }, { status: 404 });
      }
    }
    try {
      const result = await uploadPlatformDriveChunk({ objectId, ownerUserId: uploadOwnerId, contentRange, bytes });
      return Response.json(result);
    } catch (error) {
      return Response.json({ error: error instanceof Error ? error.message : "Chunk upload failed." }, { status: 502 });
    }
  } } },
});
