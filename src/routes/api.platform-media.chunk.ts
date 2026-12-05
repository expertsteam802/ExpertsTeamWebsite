import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { uploadPlatformDriveChunk } from "@/lib/platform-storage.server";

export const Route = createFileRoute("/api/platform-media/chunk")({
  server: { handlers: { PUT: async ({ request }) => {
    const bearer = request.headers.get("authorization")?.replace(/^Bearer\\s+/i, "");
    if (!bearer) return Response.json({ error: "Sign in to continue uploading." }, { status: 401 });
    const { data: auth, error: authError } = await supabaseAdmin.auth.getUser(bearer);
    if (authError || !auth.user) return Response.json({ error: "Your session expired. Sign in again." }, { status: 401 });
    const objectId = request.headers.get("x-upload-object-id") || "";
    const contentRange = request.headers.get("content-range") || "";
    if (!/^[0-9a-f-]{36}$/i.test(objectId) || !contentRange) return Response.json({ error: "Invalid upload chunk metadata." }, { status: 400 });
    const bytes = new Uint8Array(await request.arrayBuffer());
    if (!bytes.byteLength || bytes.byteLength > 4 * 1024 * 1024) return Response.json({ error: "Upload chunks must be 1 byte to 4 MiB." }, { status: 413 });
    try {
      const result = await uploadPlatformDriveChunk({ objectId, ownerUserId: auth.user.id, contentRange, bytes });
      return Response.json(result, { status: result.complete ? 200 : 308 });
    } catch (error) {
      return Response.json({ error: error instanceof Error ? error.message : "Chunk upload failed." }, { status: 502 });
    }
  } } },
});
