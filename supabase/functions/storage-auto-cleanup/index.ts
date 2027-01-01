import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

// Deletes files that the database has listed as unused for 7 days. Called once a
// day by the scheduled job public.dispatch_storage_cleanup(), never by browsers.
const ALLOWED_BUCKETS = new Set([
  "uploads",
  "site-assets",
  "builder-project-assets",
  "published-apps",
]);

type UnusedFile = { bucket_id: string; name: string; size_bytes: number };

function json(status: number, body: Record<string, unknown>) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

Deno.serve(async (request: Request) => {
  if (request.method !== "POST") return json(405, { error: "Method not allowed." });
  const secret = request.headers.get("x-cleanup-secret") ?? "";
  if (!secret) return json(401, { error: "Unauthorized" });

  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return json(500, { error: "Storage cleanup is not configured." });
  const admin = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: allowed, error: authError } = await admin.rpc("verify_storage_cleanup_secret", {
    p_secret: secret,
  });
  if (authError || allowed !== true) return json(401, { error: "Unauthorized" });

  const { data, error } = await admin.rpc("list_due_unused_storage_files");
  if (error) {
    console.error("[Storage cleanup] Could not list unused files:", error.message);
    return json(500, { error: "Could not list unused files." });
  }

  const byBucket = new Map<string, UnusedFile[]>();
  for (const file of (data ?? []) as UnusedFile[]) {
    if (!ALLOWED_BUCKETS.has(file.bucket_id)) continue;
    byBucket.set(file.bucket_id, [...(byBucket.get(file.bucket_id) ?? []), file]);
  }

  const deleted: UnusedFile[] = [];
  const errors: string[] = [];
  for (const [bucket, files] of byBucket) {
    const { data: removed, error: removeError } = await admin.storage
      .from(bucket)
      .remove(files.map((file) => file.name));
    if (removeError) {
      errors.push(bucket + ": " + removeError.message);
      continue;
    }
    const names = new Set((removed ?? []).map((item) => item.name));
    deleted.push(...files.filter((file) => names.has(file.name)));
  }

  if (deleted.length || errors.length) {
    const { error: logError } = await admin.from("storage_cleanup_log").insert({
      deleted_count: deleted.length,
      deleted_bytes: deleted.reduce((total, file) => total + Number(file.size_bytes || 0), 0),
      deleted_files: deleted.map((file) => file.bucket_id + "/" + file.name),
      errors,
    });
    if (logError) console.error("[Storage cleanup] Could not save the log:", logError.message);
  }
  return json(errors.length ? 502 : 200, { deleted: deleted.length, errors });
});
