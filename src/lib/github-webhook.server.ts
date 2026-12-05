/* eslint-disable @typescript-eslint/no-explicit-any */
import { createHash, randomUUID } from "node:crypto";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { verifyGitHubWebhookSignature } from "@/lib/github-webhook-signature";
import { decryptProjectSecret } from "@/lib/project-secrets.server";
import { isInternalRuntimeProjectPath } from "@/lib/agent-project-paths";

type WebhookSecretRow = {
  project_id: string;
  user_id: string;
  repo_owner: string;
  repo_name: string;
  webhook_id: number;
  encrypted_value: string;
  nonce: string;
  auth_tag: string;
  last_delivery_id: string | null;
};

async function githubJson<T>(url: string, token: string): Promise<T> {
  const response = await fetch(url, {
    headers: { Authorization: "Bearer " + token, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "ExpertsTeam-GitHub-Sync" },
    signal: AbortSignal.timeout(25000),
  });
  const raw = await response.text();
  let body: any = null;
  try { body = raw ? JSON.parse(raw) : null; } catch { body = null; }
  if (!response.ok) throw new Error("GitHub API " + response.status + ": " + (body?.message ?? raw.slice(0, 300)));
  return body as T;
}



export async function handleGitHubPushWebhook(input: {
  rawBody: string;
  signature: string;
  deliveryId: string;
  hookId: string;
}) {
  let payload: any;
  try { payload = JSON.parse(input.rawBody); } catch { throw new Error("Invalid GitHub webhook JSON."); }
  const fullName = typeof payload?.repository?.full_name === "string" ? payload.repository.full_name : "";
  const [owner, repo] = fullName.split("/");
  if (!owner || !repo) throw new Error("GitHub webhook did not identify a repository.");

  const { data: hook, error: hookError } = await supabaseAdmin
    .from("project_github_webhooks").select("*")
    .eq("repo_owner", owner).eq("repo_name", repo).eq("webhook_id", Number(input.hookId)).maybeSingle();
  if (hookError) throw new Error("Could not resolve the GitHub webhook.");
  if (!hook) return { ignored: true, reason: "unknown-hook" };
  const secret = decryptProjectSecret(hook as WebhookSecretRow);
  if (!verifyGitHubWebhookSignature(input.rawBody, input.signature, secret)) {
    throw new Error("GitHub webhook signature verification failed.");
  }
  if (hook.last_delivery_id === input.deliveryId) return { duplicate: true };

  const updateHook = async (status: string, errorMessage: string | null = null, recordDelivery = true) => {
    await supabaseAdmin.from("project_github_webhooks").update({
      last_delivery_id: recordDelivery ? input.deliveryId : null,
      last_delivery_at: new Date().toISOString(),
      last_status: status,
      last_error: errorMessage?.slice(0, 1000) ?? null,
      updated_at: new Date().toISOString(),
    }).eq("project_id", hook.project_id);
  };

  if (typeof payload.ref !== "string" || !payload.ref.startsWith("refs/heads/")) {
    await updateHook("ignored");
    return { ignored: true, reason: "invalid-ref" };
  }
  const { data: link, error: linkError } = await supabaseAdmin.from("project_repos")
    .select("repo_owner,repo_name,active_branch,auto_sync_enabled,last_synced_sha,last_synced_file_revision")
    .eq("project_id", hook.project_id).eq("user_id", hook.user_id).maybeSingle();
  if (linkError || !link || !link.auto_sync_enabled) {
    await updateHook("paused");
    return { ignored: true, reason: "sync-paused" };
  }
  const expectedRef = "refs/heads/" + link.active_branch;
  if (payload.ref !== expectedRef) {
    await updateHook("ignored");
    return { ignored: true, reason: "different-branch" };
  }
  const after = typeof payload.after === "string" ? payload.after : "";
  if (!/^[a-f0-9]{40}$/i.test(after) || after === link.last_synced_sha) {
    await updateHook("ignored");
    return { ignored: true, reason: "no-new-commit" };
  }

  const { data: project, error: projectError } = await supabaseAdmin.from("agent_projects")
    .select("id,file_revision").eq("id", hook.project_id).eq("user_id", hook.user_id).maybeSingle();
  if (projectError || !project) throw new Error("Linked ExpertsTeam project is unavailable.");
  if (Number(project.file_revision) !== Number(link.last_synced_file_revision)) {
    await updateHook("conflict", "Local Studio files changed since the last GitHub sync. Pull was skipped to protect local work.");
    return { conflict: true, reason: "local-changes" };
  }

  const tokenResult = await supabaseAdmin.rpc("get_user_plugin_oauth_secret", { p_user_id: hook.user_id, p_provider: "github" });
  if (tokenResult.error) throw new Error("Could not retrieve the linked GitHub credential.");
  const tokenPayload = tokenResult.data as { access_token?: unknown } | null;
  if (!tokenPayload || typeof tokenPayload.access_token !== "string") throw new Error("GitHub connection is unavailable.");
  const token = tokenPayload.access_token;
  const prefix = "https://api.github.com/repos/" + encodeURIComponent(owner) + "/" + encodeURIComponent(repo);
  const revisionResult = await supabaseAdmin.rpc("begin_agent_project_file_staging", { p_project_id: hook.project_id });
  if (revisionResult.error || revisionResult.data === null) throw new Error("Could not reserve a safe file revision for GitHub sync.");
  const revision = revisionResult.data;
  const importId = randomUUID();

  try {
    const tree = await githubJson<{ truncated?: boolean; tree: Array<{ path: string; type: string; sha: string; size?: number }> }>(
      prefix + "/git/trees/" + encodeURIComponent(after) + "?recursive=1", token,
    );
    if (tree.truncated) throw new Error("GitHub repository tree is too large for automatic sync.");
    const candidates = tree.tree.filter((item) => item.type === "blob" &&
      !isInternalRuntimeProjectPath(item.path) && !item.path.startsWith(".git/") &&
      !item.path.split("/").some((part) => ["node_modules", "dist", "build", ".next", ".turbo", ".venv", "venv"].includes(part)) &&
      !/(^|\\/)\\.env(?:\\.|$)/i.test(item.path) &&
      !/(^|\\/)(?:id_rsa|id_ed25519|credentials\\.json|secrets\\.json|service-account(?:-key)?\\.json|firebase-adminsdk[^/]*\\.json|\\.npmrc|\\.pypirc|\\.netrc)$/i.test(item.path) &&
      !/\\.(pem|key|p12|pfx)$/i.test(item.path) && (item.size ?? 0) <= 2_000_000
    ).slice(0, 400);
    const files: Array<{ import_id: string; project_id: string; user_id: string; file_path: string; content: string }> = [];
    const binaryAssets: Array<{ path: string; buffer: Buffer; mimeType: string; sha256: string }> = [];
    const observedRemotePaths = new Set<string>();
    const remoteTreePaths = new Set(tree.tree.filter((item) => item.type === "blob").map((item) => item.path));
    let totalTextBytes = 0;
    let totalBinaryBytes = 0;
    const mimeByExtension: Record<string, string> = {
      png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp",
      svg: "image/svg+xml", ico: "image/x-icon", bmp: "image/bmp", avif: "image/avif",
      mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg", mp4: "video/mp4", webm: "video/webm",
      pdf: "application/pdf", zip: "application/zip", gz: "application/gzip", wasm: "application/wasm",
      woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf", otf: "font/otf",
    };
    for (let i = 0; i < candidates.length; i += 8) {
      const batch = await Promise.all(candidates.slice(i, i + 8).map(async (item) => {
        const blob = await githubJson<{ encoding: string; content: string }>(prefix + "/git/blobs/" + item.sha, token);
        if (blob.encoding !== "base64" || typeof blob.content !== "string") return null;
        const bytes = Buffer.from(blob.content.replace(/\\s/g, ""), "base64");
        const content = bytes.toString("utf8");
        const isBinary = bytes.includes(0) || !Buffer.from(content, "utf8").equals(bytes);
        if (!isBinary) {
          if (content.includes("\\uFFFD")) return null;
          return { kind: "text" as const, path: item.path, content, size: bytes.byteLength };
        }
        const extension = item.path.split(".").at(-1)?.toLowerCase() ?? "";
        return {
          kind: "binary" as const, path: item.path, buffer: bytes,
          mimeType: mimeByExtension[extension] ?? "application/octet-stream",
          size: bytes.byteLength, sha256: createHash("sha256").update(bytes).digest("hex"),
        };
      }));
      for (const file of batch) {
        if (!file) continue;
        if (file.kind === "text") {
          if (totalTextBytes + file.size > 8_000_000) continue;
          files.push({ import_id: importId, project_id: hook.project_id, user_id: hook.user_id, file_path: file.path, content: file.content });
          observedRemotePaths.add(file.path);
          totalTextBytes += file.size;
        } else {
          if (totalBinaryBytes + file.size > 20_000_000) continue;
          binaryAssets.push({ path: file.path, buffer: file.buffer, mimeType: file.mimeType, sha256: file.sha256 });
          observedRemotePaths.add(file.path);
          totalBinaryBytes += file.size;
        }
      }
    }
    if (!files.length && !binaryAssets.length) throw new Error("GitHub branch contains no eligible source files or binary assets for automatic sync.");
    for (let i = 0; i < files.length; i += 100) {
      const { error } = await supabaseAdmin.from("agent_project_file_staging").insert(files.slice(i, i + 100));
      if (error) throw new Error("Could not stage GitHub changes: " + error.message);
    }

    const { data: previousAssets, error: previousAssetsError } = await supabaseAdmin.from("agent_project_assets")
      .select("file_path,storage_path").eq("project_id", hook.project_id).eq("user_id", hook.user_id);
    if (previousAssetsError) throw new Error("Could not load existing binary project assets.");
    const uploadedPaths: string[] = [];
    const nextAssetRows: Array<{ project_id: string; user_id: string; file_path: string; storage_path: string; mime_type: string; size_bytes: number; sha256: string }> = [];
    let projectFilesFinalized = false;
    try {
      for (const asset of binaryAssets) {
        const storagePath = hook.user_id + "/" + hook.project_id + "/" + randomUUID() + "/" + asset.path;
        const { error } = await supabaseAdmin.storage.from("builder-project-assets")
          .upload(storagePath, asset.buffer, { contentType: asset.mimeType, upsert: false });
        if (error) throw new Error("Could not save GitHub asset " + asset.path + ": " + error.message);
        uploadedPaths.push(storagePath);
        nextAssetRows.push({
          project_id: hook.project_id, user_id: hook.user_id, file_path: asset.path,
          storage_path: storagePath, mime_type: asset.mimeType, size_bytes: asset.buffer.byteLength, sha256: asset.sha256,
        });
      }
      const finalized = await supabaseAdmin.rpc("finalize_agent_project_file_staging", {
        p_project_id: hook.project_id, p_import_id: importId, p_revision: revision,
      });
      if (finalized.error) throw new Error("Could not apply GitHub changes to the Studio project.");
      if (finalized.data === 0) {
        await supabaseAdmin.from("agent_project_file_staging").delete()
          .eq("project_id", hook.project_id).eq("user_id", hook.user_id).eq("import_id", importId);
        if (uploadedPaths.length) await supabaseAdmin.storage.from("builder-project-assets").remove(uploadedPaths);
        await updateHook("conflict", "A local edit occurred during GitHub sync. No remote files were applied.");
        return { conflict: true, reason: "concurrent-local-edit" };
      }
      projectFilesFinalized = true;
      if (nextAssetRows.length) {
        const { error } = await supabaseAdmin.from("agent_project_assets")
          .upsert(nextAssetRows, { onConflict: "project_id,file_path" });
        if (error) throw new Error("Could not save synchronized GitHub asset records: " + error.message);
      }
      const sensitiveRemotePaths = new Set(tree.tree.filter((item) => item.type === "blob" && (
        /(^|\\/)\\.env(?:\\.|$)/i.test(item.path) ||
        /(^|\\/)(?:id_rsa|id_ed25519|credentials\\.json|secrets\\.json|service-account(?:-key)?\\.json|firebase-adminsdk[^/]*\\.json|\\.npmrc|\\.pypirc|\\.netrc)$/i.test(item.path) ||
        /\\.(pem|key|p12|pfx)$/i.test(item.path)
      )).map((item) => item.path));
      const binaryPaths = new Set(binaryAssets.map((asset) => asset.path));
      const obsolete = (previousAssets ?? []).filter((asset) =>
        !remoteTreePaths.has(asset.file_path) ||
        isInternalRuntimeProjectPath(asset.file_path) ||
        sensitiveRemotePaths.has(asset.file_path) ||
        (observedRemotePaths.has(asset.file_path) && !binaryPaths.has(asset.file_path))
      );
      if (obsolete.length) {
        const { error } = await supabaseAdmin.from("agent_project_assets").delete()
          .eq("project_id", hook.project_id).eq("user_id", hook.user_id)
          .in("file_path", obsolete.map((asset) => asset.file_path));
        if (error) throw new Error("Could not remove obsolete GitHub asset records.");
      }
      const obsoletePaths = new Set(obsolete.map((asset) => asset.file_path));
      const oldStoragePaths = (previousAssets ?? []).filter((asset) =>
        obsoletePaths.has(asset.file_path) || nextAssetRows.some((row) => row.file_path === asset.file_path)
      ).map((asset) => asset.storage_path);
      if (oldStoragePaths.length) {
        await supabaseAdmin.storage.from("builder-project-assets").remove(oldStoragePaths);
      }
    } catch (error) {
      await supabaseAdmin.from("agent_project_file_staging").delete()
        .eq("project_id", hook.project_id).eq("user_id", hook.user_id).eq("import_id", importId);
      if (!projectFilesFinalized && uploadedPaths.length) await supabaseAdmin.storage.from("builder-project-assets").remove(uploadedPaths);
      throw error;
    }
    const { data: latest, error: latestError } = await supabaseAdmin.from("agent_projects")
      .select("file_revision").eq("id", hook.project_id).eq("user_id", hook.user_id).single();
    if (latestError || !latest) throw new Error("Could not verify the synced project revision.");
    const { error: metadataError } = await supabaseAdmin.from("project_repos").update({
      last_synced_sha: after, last_synced_file_revision: latest.file_revision, updated_at: new Date().toISOString(),
    }).eq("project_id", hook.project_id).eq("user_id", hook.user_id);
    if (metadataError) throw new Error("Files synced, but GitHub sync metadata could not be saved.");
    await updateHook("synced");
    return { synced: true, fileCount: files.length + binaryAssets.length, textFileCount: files.length, binaryAssetCount: binaryAssets.length, commit: after };
  } catch (error) {
    await supabaseAdmin.from("agent_project_file_staging").delete()
      .eq("project_id", hook.project_id).eq("user_id", hook.user_id).eq("import_id", importId);
    const message = error instanceof Error ? error.message : "Automatic GitHub sync failed.";
    await updateHook("failed", message, false);
    throw error;
  }
}
