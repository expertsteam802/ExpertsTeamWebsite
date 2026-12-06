/* eslint-disable @typescript-eslint/no-explicit-any */
import { createHash } from "node:crypto";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

const API = "https://www.googleapis.com/drive/v3";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3/files";
const FOLDER = "application/vnd.google-apps.folder";
type TokenPayload = { access_token?: string; refresh_token?: string; expires_at?: number | null };

async function getPlatformConnection() {
  const { data: admins, error: rolesError } = await supabaseAdmin.from("user_roles").select("user_id").eq("role", "admin");
  if (rolesError) throw new Error("Could not verify platform administrators.");
  const ids = [...new Set((admins ?? []).map((row) => row.user_id))];
  if (!ids.length) throw new Error("No platform administrator is configured.");
  const { data, error } = await supabaseAdmin.from("user_plugin_connections")
    .select("id,user_id,provider_account_id,provider_username")
    .eq("provider", "google_drive").eq("status", "connected").in("user_id", ids);
  if (error) throw new Error("Could not locate the central Google Drive connection.");
  if (data?.length !== 1 || !data[0]) throw new Error("Central storage requires exactly one connected administrator Google Drive account.");
  const connection = data[0];
  const providerAccountId = connection.provider_account_id;
  if (!providerAccountId) throw new Error("The connected Google Drive account is missing its provider account ID. Reconnect Drive.");
  return { ...connection, provider_account_id: providerAccountId };
}

async function accessToken() {
  const connection = await getPlatformConnection();
  const { data, error } = await supabaseAdmin.rpc("get_user_plugin_connection_secret", {
    p_connection_id: connection.id, p_user_id: connection.user_id,
  });
  if (error) throw new Error("Could not read the encrypted Drive credential.");
  const saved = (data as unknown as { token_payload?: TokenPayload } | null)?.token_payload;
  if (!saved?.refresh_token) throw new Error("Central Drive refresh token is missing. The platform administrator must reconnect Drive.");
  if (saved.access_token && saved.expires_at && saved.expires_at > Date.now() + 120_000) return saved.access_token;
  const clientId = process.env["GOOGLE_DRIVE_OAUTH_CLIENT_ID"];
  const clientSecret = process.env["GOOGLE_DRIVE_OAUTH_CLIENT_SECRET"];
  if (!clientId || !clientSecret) throw new Error("Google Drive OAuth client credentials are missing.");
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, refresh_token: saved.refresh_token, grant_type: "refresh_token" }),
    signal: AbortSignal.timeout(20_000),
  });
  const next = await response.json() as { access_token?: string; expires_in?: number; error?: string; error_description?: string };
  if (!response.ok || !next.access_token) throw new Error("Google Drive token refresh failed: " + (next.error_description || next.error || response.status));
  const { error: persistError } = await supabaseAdmin.rpc("store_plugin_oauth_connection", {
    p_user_id: connection.user_id, p_provider: "google_drive",
    p_display_name: connection.provider_username || "ExpertsTeam Drive",
    p_provider_account_id: connection.provider_account_id, p_provider_username: connection.provider_username ?? "ExpertsTeam Drive",
    p_scopes: ["openid", "email", "profile", "https://www.googleapis.com/auth/drive.file"],
    p_token_payload: { ...saved, access_token: next.access_token, refresh_token: saved.refresh_token, expires_at: Date.now() + (next.expires_in ?? 3600) * 1000 },
  });
  if (persistError) throw new Error("Could not persist the refreshed Drive access token.");
  return next.access_token;
}

async function drive(path: string, init: RequestInit = {}) {
  const token = await accessToken();
  const response = await fetch(API + path, {
    ...init, headers: { Authorization: "Bearer " + token, ...(init.headers ?? {}) },
    signal: init.signal ?? AbortSignal.timeout(60_000),
  });
  if (!response.ok) throw new Error("Google Drive request failed (" + response.status + "): " + (await response.text()).slice(0, 400));
  return response;
}

async function ensureFolder(name: string, parent?: string): Promise<string> {
  const q = ["name = '" + name.replace(/\\/g, "\\\\").replace(/'/g, "\\'") + "'", "mimeType = '" + FOLDER + "'", "trashed = false", ...(parent ? ["'" + parent + "' in parents"] : [])].join(" and ");
  const listed = await drive("/files?q=" + encodeURIComponent(q) + "&fields=files(id)&pageSize=5");
  const found = await listed.json() as { files?: Array<{ id: string }> };
  const existingId = found.files?.[0]?.id;
  if (typeof existingId === "string" && existingId) return existingId;
  const created = await drive("/files?fields=id", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, mimeType: FOLDER, ...(parent ? { parents: [parent] } : {}) }),
  });
  const result = await created.json() as { id?: string };
  const createdId = result.id;
  if (typeof createdId !== "string" || !createdId) throw new Error("Google Drive did not return a folder ID.");
  return createdId;
}

async function parentFolder(objectPath: string) {
  let parent = await ensureFolder("ExpertsTeam_Platform");
  for (const part of objectPath.split("/").filter(Boolean).slice(0, -1)) {
    const nextParent = await ensureFolder(part, parent);
    if (typeof nextParent !== "string" || !nextParent) throw new Error("Google Drive returned an invalid folder ID.");
    parent = nextParent;
  }
  return parent;
}

export async function uploadPlatformDriveFile(input: {
  objectPath: string; bytes: Uint8Array; mimeType: string; category: string;
  ownerUserId?: string | null; projectId?: string | null;
  visibility?: "private" | "shared" | "public";
}) {
  const segments = input.objectPath.split("/");
  if (!input.objectPath || input.objectPath.startsWith("/") || segments.some((part) => !part || part === "." || part === "..")) throw new Error("Invalid Drive object path.");
  const { data: previousObject, error: previousLookupError } = await (supabaseAdmin as any)
    .from("platform_storage_objects").select("drive_file_id")
    .eq("storage_class", "drive").eq("object_path", input.objectPath).maybeSingle();
  if (previousLookupError) throw new Error("Could not check the previous Drive object.");
  const previousDriveFileId = previousObject?.drive_file_id as string | undefined;
  const parent = await parentFolder(input.objectPath);
  const filename = segments.at(-1)!;
  const bytes = Buffer.from(input.bytes);
  const token = await accessToken();
  let response: Response;
  if (bytes.byteLength <= 5 * 1024 * 1024) {
    const boundary = "et_" + createHash("sha256").update(input.objectPath + Date.now()).digest("hex").slice(0, 24);
    const metadata = JSON.stringify({ name: filename, parents: [parent] });
    const body = Buffer.concat([
      Buffer.from("--" + boundary + "\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n" + metadata + "\r\n--" + boundary + "\r\nContent-Type: " + input.mimeType + "\r\n\r\n"),
      bytes, Buffer.from("\r\n--" + boundary + "--"),
    ]);
    response = await fetch(UPLOAD + "?uploadType=multipart&fields=id", {
      method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "multipart/related; boundary=" + boundary },
      body: new Blob([Uint8Array.from(body).buffer]), signal: AbortSignal.timeout(120_000),
    });
  } else {
    const started = await fetch(UPLOAD + "?uploadType=resumable&fields=id", {
      method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json; charset=UTF-8", "X-Upload-Content-Type": input.mimeType, "X-Upload-Content-Length": String(bytes.byteLength) },
      body: JSON.stringify({ name: filename, parents: [parent] }), signal: AbortSignal.timeout(30_000),
    });
    if (!started.ok) throw new Error("Could not start Drive upload (" + started.status + ").");
    const session = started.headers.get("location");
    if (!session) throw new Error("Google Drive did not return a resumable upload session.");
    response = await fetch(session, { method: "PUT", headers: { "Content-Type": input.mimeType, "Content-Length": String(bytes.byteLength) }, body: new Blob([Uint8Array.from(bytes).buffer]), signal: AbortSignal.timeout(300_000) });
  }
  if (!response.ok) throw new Error("Google Drive upload failed (" + response.status + "): " + (await response.text()).slice(0, 400));
  const result = await response.json() as { id?: string };
  if (!result.id) throw new Error("Google Drive did not return a file ID.");
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const { error } = await (supabaseAdmin as any).from("platform_storage_objects").upsert({
    storage_class: "drive", owner_user_id: input.ownerUserId ?? null, project_id: input.projectId ?? null,
    category: input.category, object_path: input.objectPath, drive_file_id: result.id,
    mime_type: input.mimeType || "application/octet-stream", size_bytes: bytes.byteLength, sha256,
    visibility: input.visibility ?? "private", sync_status: "ready", updated_at: new Date().toISOString(),
  }, { onConflict: "storage_class,object_path" });
  if (error) {
    try { await drive("/files/" + encodeURIComponent(result.id), { method: "DELETE" }); } catch { /* preserve index error */ }
    throw new Error("Drive upload completed but the storage index failed: " + error.message);
  }
  if (previousDriveFileId && previousDriveFileId !== result.id) {
    try { await drive("/files/" + encodeURIComponent(previousDriveFileId), { method: "DELETE" }); }
    catch (cleanupError) {
      console.error("[Platform Drive] Previous version cleanup failed:", cleanupError);
    }
  }
  return { driveFileId: result.id, objectId: (await (supabaseAdmin as any).from("platform_storage_objects").select("id").eq("storage_class", "drive").eq("object_path", input.objectPath).single()).data?.id as string, sizeBytes: bytes.byteLength, sha256 };
}


export async function startPlatformDriveResumableUpload(input: {
  objectPath: string; mimeType: string; category: string; sizeBytes: number;
  ownerUserId: string; projectId?: string | null;
  visibility?: "private" | "shared" | "public";
}) {
  const segments = input.objectPath.split("/");
  if (!input.objectPath || input.objectPath.startsWith("/") || segments.some((part) => !part || part === "." || part === "..")) {
    throw new Error("Invalid Drive object path.");
  }
  if (!Number.isSafeInteger(input.sizeBytes) || input.sizeBytes <= 0 || input.sizeBytes > 200 * 1024 * 1024) {
    throw new Error("Upload size must be between 1 byte and 200 MB.");
  }
  const parent = await parentFolder(input.objectPath);
  const token = await accessToken();
  const started = await fetch(UPLOAD + "?uploadType=resumable&fields=id", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + token,
      "Content-Type": "application/json; charset=UTF-8",
      "X-Upload-Content-Type": input.mimeType,
      "X-Upload-Content-Length": String(input.sizeBytes),
    },
    body: JSON.stringify({ name: segments.at(-1), parents: [parent] }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!started.ok) throw new Error("Could not start the Drive resumable upload (" + started.status + ").");
  const uploadUrl = started.headers.get("location");
  if (!uploadUrl || !uploadUrl.startsWith("https://www.googleapis.com/upload/")) {
    throw new Error("Google Drive returned an invalid resumable upload URL.");
  }
  const { data, error } = await (supabaseAdmin as any).from("platform_storage_objects").insert({
    storage_class: "drive", owner_user_id: input.ownerUserId, project_id: input.projectId ?? null,
    category: input.category, object_path: input.objectPath, drive_file_id: null,
    mime_type: input.mimeType || "application/octet-stream", size_bytes: input.sizeBytes,
    visibility: input.visibility ?? "private", sync_status: "pending",
    upload_session_url: uploadUrl, updated_at: new Date().toISOString(),
  }).select("id").single();
  if (error || !data?.id) throw new Error("Could not register the Drive upload session.");
  return { objectId: data.id as string };
}

export async function uploadPlatformDriveChunk(input: {
  objectId: string; ownerUserId: string; contentRange: string; bytes: Uint8Array;
}) {
  const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(input.contentRange);
  if (!match) throw new Error("Invalid upload chunk range.");
  const start = Number(match[1]), end = Number(match[2]), total = Number(match[3]);
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || !Number.isSafeInteger(total)
    || start < 0 || end < start || end - start + 1 !== input.bytes.byteLength
    || input.bytes.byteLength > 4 * 1024 * 1024) {
    throw new Error("Upload chunks must be valid and no larger than 4 MiB.");
  }
  const { data, error } = await (supabaseAdmin as any).from("platform_storage_objects")
    .select("upload_session_url,mime_type,size_bytes,sync_status")
    .eq("id", input.objectId).eq("storage_class", "drive")
    .eq("owner_user_id", input.ownerUserId).maybeSingle();
  if (error || !data || Number(data.size_bytes) !== total) {
    throw new Error("Upload session not found or does not match this file.");
  }
  if (data.sync_status === "ready") return { complete: true, range: "bytes=0-" + (total - 1) };
  if (!data.upload_session_url || data.sync_status !== "pending") throw new Error("Upload session expired. Start the upload again.");
  const response = await fetch(data.upload_session_url, {
    method: "PUT",
    headers: {
      "Content-Type": data.mime_type || "application/octet-stream",
      "Content-Length": String(input.bytes.byteLength),
      "Content-Range": input.contentRange,
    },
    body: new Blob([Uint8Array.from(input.bytes).buffer]),
    signal: AbortSignal.timeout(120_000),
  });
  if (response.status === 308) {
    return { complete: false, range: response.headers.get("range") || null };
  }
  if (response.status !== 200 && response.status !== 201) {
    throw new Error("Google Drive rejected an upload chunk (" + response.status + "): " + (await response.text()).slice(0, 300));
  }
  const result = await response.json() as { id?: string };
  if (!result.id) throw new Error("Google Drive did not confirm the completed file.");
  const verified = await drive("/files/" + encodeURIComponent(result.id) + "?fields=id,size,mimeType");
  const metadata = await verified.json() as { id?: string; size?: string; mimeType?: string };
  if (metadata.id !== result.id || Number(metadata.size) !== total || metadata.mimeType !== data.mime_type) {
    try { await drive("/files/" + encodeURIComponent(result.id), { method: "DELETE" }); } catch { /* preserve verification failure */ }
    throw new Error("The completed Drive file failed size or MIME verification.");
  }
  const { error: updateError } = await (supabaseAdmin as any).from("platform_storage_objects").update({
    drive_file_id: result.id, upload_session_url: null, sync_status: "ready", updated_at: new Date().toISOString(),
  }).eq("id", input.objectId).eq("owner_user_id", input.ownerUserId).eq("sync_status", "pending");
  if (updateError) {
    try { await drive("/files/" + encodeURIComponent(result.id), { method: "DELETE" }); } catch { /* preserve index error */ }
    throw new Error("Drive upload finished but its storage index could not be finalized.");
  }
  return { complete: true, range: response.headers.get("range") || null };
}

export async function downloadPlatformDriveFile(objectPath: string) {
  const { data, error } = await (supabaseAdmin as any).from("platform_storage_objects").select("drive_file_id,mime_type,sha256")
    .eq("storage_class", "drive").eq("object_path", objectPath).maybeSingle();
  if (error || !data?.drive_file_id) throw new Error("Drive file not found.");
  const response = await drive("/files/" + encodeURIComponent(data.drive_file_id) + "?alt=media");
  const bytes = new Uint8Array(await response.arrayBuffer());
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  if (data.sha256 && sha256 !== data.sha256) throw new Error("Drive file checksum verification failed.");
  return { bytes, mimeType: data.mime_type, sha256 };
}

export async function deletePlatformDriveFile(objectPath: string) {
  const { data, error } = await (supabaseAdmin as any).from("platform_storage_objects").select("drive_file_id")
    .eq("storage_class", "drive").eq("object_path", objectPath).maybeSingle();
  if (error) throw error;
  if (!data?.drive_file_id) return;
  await drive("/files/" + encodeURIComponent(data.drive_file_id), { method: "DELETE" });
  const { error: deleteError } = await (supabaseAdmin as any).from("platform_storage_objects").delete()
    .eq("storage_class", "drive").eq("object_path", objectPath);
  if (deleteError) throw deleteError;
}


export async function downloadPlatformDriveObjectById(id: string) {
  const { data, error } = await (supabaseAdmin as any).from("platform_storage_objects")
    .select("id,drive_file_id,mime_type,sha256,visibility").eq("id", id).eq("storage_class", "drive").maybeSingle();
  if (error || !data?.drive_file_id) throw new Error("Media file not found.");
  const response = await drive("/files/" + encodeURIComponent(data.drive_file_id) + "?alt=media");
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (data.sha256 && createHash("sha256").update(bytes).digest("hex") !== data.sha256) throw new Error("Media checksum verification failed.");
  return { bytes, mimeType: data.mime_type || "application/octet-stream", visibility: data.visibility, sizeBytes: bytes.byteLength };
}


export async function deletePlatformDriveObjectById(id: string, ownerUserId: string) {
  const { data, error } = await (supabaseAdmin as any).from("platform_storage_objects")
    .select("object_path,owner_user_id,drive_file_id,upload_session_url").eq("id", id).eq("storage_class", "drive").maybeSingle();
  if (error || !data) throw new Error("Media file not found or access denied.");
  if (data.owner_user_id !== ownerUserId) {
    const { data: roles, error: roleError } = await supabaseAdmin.from("user_roles").select("role").eq("user_id", ownerUserId);
    if (roleError || !(roles ?? []).some((row) => row.role === "admin" || row.role === "developer")) {
      throw new Error("Media file not found or access denied.");
    }
  }
  if (data.drive_file_id) {
    await drive("/files/" + encodeURIComponent(data.drive_file_id), { method: "DELETE" });
  }
  const { error: deleteError } = await (supabaseAdmin as any).from("platform_storage_objects").delete().eq("id", id);
  if (deleteError) throw deleteError;
}
