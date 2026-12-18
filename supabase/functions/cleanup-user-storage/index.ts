import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const SUPABASE_URL = (Deno.env.get("SUPABASE_URL") ?? "").replace(/\/$/, "");
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const PRESERVED_BUCKET = "site-assets";
const PAGE_SIZE = 100;
const DELETE_BATCH_SIZE = 100;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
};

function json(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders });
}

function serviceHeaders(extra?: HeadersInit) {
  const headers = new Headers(extra);
  headers.set("apikey", SERVICE_ROLE_KEY);
  // Legacy service-role JWTs require Authorization. New sb_secret keys are
  // authenticated by apikey and must not be sent as bearer tokens.
  if (!SERVICE_ROLE_KEY.startsWith("sb_secret_")) {
    headers.set("Authorization", "Bearer " + SERVICE_ROLE_KEY);
  }
  return headers;
}

async function readError(response: Response) {
  const body = await response.text();
  return body.slice(0, 700) || "Storage API request failed.";
}

type StorageListItem = {
  name: string;
  id?: string | null;
  metadata?: Record<string, unknown> | null;
};

async function listAllObjectPaths(bucket: string): Promise<string[]> {
  const folders = [""];
  const paths: string[] = [];
  const visited = new Set<string>();

  while (folders.length) {
    const prefix = folders.shift()!;
    if (visited.has(prefix)) continue;
    visited.add(prefix);

    for (let offset = 0; ; offset += PAGE_SIZE) {
      const response = await fetch(
        SUPABASE_URL + "/storage/v1/object/list/" + encodeURIComponent(bucket),
        {
          method: "POST",
          headers: serviceHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify({
            prefix,
            limit: PAGE_SIZE,
            offset,
            sortBy: { column: "name", order: "asc" },
          }),
        },
      );

      if (!response.ok) {
        throw new Error("Could not list " + bucket + "/" + prefix + ": " + await readError(response));
      }

      const items = await response.json() as StorageListItem[];
      if (!Array.isArray(items)) {
        throw new Error("Storage returned an invalid object listing for " + bucket + ".");
      }

      for (const item of items) {
        if (!item || typeof item.name !== "string" || !item.name || item.name === "." || item.name === "..") continue;
        const objectPath = prefix ? prefix + "/" + item.name : item.name;
        const isFolder = item.id == null && item.metadata == null;
        if (isFolder) {
          if (prefix.split("/").length < 20) folders.push(objectPath);
        } else {
          paths.push(objectPath);
        }
      }

      if (items.length < PAGE_SIZE) break;
    }
  }

  return paths;
}

async function removeObjectPaths(bucket: string, paths: string[]) {
  let deleted = 0;
  const errors: string[] = [];

  for (let index = 0; index < paths.length; index += DELETE_BATCH_SIZE) {
    const batch = paths.slice(index, index + DELETE_BATCH_SIZE);
    const response = await fetch(
      SUPABASE_URL + "/storage/v1/object/" + encodeURIComponent(bucket),
      {
        method: "DELETE",
        headers: serviceHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ prefixes: batch }),
      },
    );

    if (!response.ok) {
      errors.push(bucket + ": " + await readError(response));
      continue;
    }

    deleted += batch.length;
  }

  return { deleted, errors };
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });
  if (request.method !== "POST") return json(405, { error: "Method not allowed." });

  if (!SUPABASE_URL || !SERVICE_ROLE_KEY) {
    return json(500, { error: "Storage cleanup is not configured on the server." });
  }

  const authorization = request.headers.get("authorization") ?? "";
  if (!authorization.startsWith("Bearer ")) {
    return json(401, { error: "Sign in as an administrator to continue." });
  }

  let user: { id: string };
  try {
    const authResponse = await fetch(SUPABASE_URL + "/auth/v1/user", {
      headers: {
        apikey: SERVICE_ROLE_KEY,
        Authorization: authorization,
      },
    });
    if (!authResponse.ok) return json(401, { error: "Your session is invalid or expired. Sign in again." });
    user = await authResponse.json() as { id: string };
    if (!user?.id) return json(401, { error: "Your session could not be verified." });
  } catch {
    return json(503, { error: "Authentication verification is temporarily unavailable." });
  }

  let body: { confirmation?: string };
  try {
    body = await request.json() as { confirmation?: string };
  } catch {
    return json(400, { error: "A valid confirmation payload is required." });
  }

  if (body.confirmation !== "DELETE_ALL_USER_GENERATED_FILES") {
    return json(400, { error: "Explicit storage-cleanup confirmation is required." });
  }

  try {
    const rolesResponse = await fetch(
      SUPABASE_URL + "/rest/v1/user_roles?select=role&user_id=eq." + encodeURIComponent(user.id),
      { headers: serviceHeaders({ Accept: "application/json" }) },
    );
    if (!rolesResponse.ok) {
      return json(503, { error: "Could not verify administrator permissions." });
    }
    const roles = await rolesResponse.json() as Array<{ role: string }>;
    const allowed = roles.some((item) => item.role === "admin" || item.role === "creator");
    if (!allowed) return json(403, { error: "Only platform administrators and creators can run storage cleanup." });

    const bucketsResponse = await fetch(SUPABASE_URL + "/storage/v1/bucket", {
      headers: serviceHeaders({ Accept: "application/json" }),
    });
    if (!bucketsResponse.ok) {
      return json(502, { error: "Could not list storage buckets: " + await readError(bucketsResponse) });
    }

    const buckets = await bucketsResponse.json() as Array<{ id?: string; name?: string }>;
    const results: Array<{ bucket: string; deleted: number; preserved?: boolean; error?: string }> = [];
    let deletedObjects = 0;
    const failures: string[] = [];

    for (const bucket of buckets) {
      const name = bucket.name ?? bucket.id ?? "";
      if (!name) continue;
      if (name === PRESERVED_BUCKET) {
        results.push({ bucket: name, deleted: 0, preserved: true });
        continue;
      }

      try {
        const paths = await listAllObjectPaths(name);
        const result = await removeObjectPaths(name, paths);
        deletedObjects += result.deleted;
        failures.push(...result.errors);
        results.push({
          bucket: name,
          deleted: result.deleted,
          ...(result.errors.length ? { error: result.errors.join(" | ").slice(0, 700) } : {}),
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : "Unknown storage cleanup error.";
        failures.push(message);
        results.push({ bucket: name, deleted: 0, error: message.slice(0, 700) });
      }
    }

    return json(200, {
      ok: failures.length === 0,
      deletedObjects,
      preservedBucket: PRESERVED_BUCKET,
      bucketResults: results,
      errors: failures.slice(0, 20),
    });
  } catch (error) {
    return json(500, {
      error: error instanceof Error ? error.message : "Storage cleanup failed.",
    });
  }
});
