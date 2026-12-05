import { createHmac, timingSafeEqual } from "node:crypto";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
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

export function verifyGitHubWebhookSignature(rawBody: string, signature: string, secret: string): boolean {
  if (!/^sha256=[a-f0-9]{64}$/i.test(signature)) return false;
  const expected = "sha256=" + createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
  const left = Buffer.from(expected);
  const right = Buffer.from(signature);
  return left.length === right.length && timingSafeEqual(left, right);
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

  const updateHook = async (status: string, errorMessage: string | null = null) => {
    await supabaseAdmin.from("project_github_webhooks").update({
      last_delivery_id: input.deliveryId,
      last_delivery_at: new Date().toISOString(),
      last_status: status,
      last_error: errorMessage?.slice(0, 1000) ?? null,
      updated_at: new Date().toISOString(),
    }).eq("project_id", hook.project_id);
  };

  if (payload.ref !== "refs/heads/" + (payload.ref?.split("/").slice(2).join("/") ?? "")) {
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
  const importId = crypto.randomUUID();

  try {
    const tree = await githubJson<{ truncated?: boolean; tree: Array<{ path: string; type: string; sha: string; size?: number }> }>(
      prefix + "/git/trees/" + encodeURIComponent(after) + "?recursive=1", token,
    );
    if (tree.truncated) throw new Error("GitHub repository tree is too large for automatic sync.");
    const candidates = tree.tree.filter((item) => item.type === "blob" &&
      !isInternalRuntimeProjectPath(item.path) && !item.path.startsWith(".git/") &&
      !item.path.split("/").some((part) => ["node_modules", "dist", "build", ".next", ".turbo", ".venv", "venv"].includes(part)) &&
      !/(^|\/)\.env(?:\.|$)/i.test(item.path) &&
      !/(^|\/)(?:id_rsa|id_ed25519|credentials\.json|secrets\.json|service-account(?:-key)?\.json|firebase-adminsdk[^/]*\.json|\.npmrc|\.pypirc|\.netrc)$/i.test(item.path) &&
      !/\.(pem|key|p12|pfx)$/i.test(item.path) && (item.size ?? 0) <= 2_000_000
    ).slice(0, 400);
    const files: Array<{ import_id: string; project_id: string; user_id: string; file_path: string; content: string }> = [];
    let totalBytes = 0;
    for (let i = 0; i < candidates.length; i += 8) {
      const batch = await Promise.all(candidates.slice(i, i + 8).map(async (item) => {
        const blob = await githubJson<{ encoding: string; content: string }>(prefix + "/git/blobs/" + item.sha, token);
        if (blob.encoding !== "base64" || typeof blob.content !== "string") return null;
        const bytes = Buffer.from(blob.content.replace(/\s/g, ""), "base64");
        const content = bytes.toString("utf8");
        if (bytes.includes(0) || !Buffer.from(content, "utf8").equals(bytes) || content.includes("\uFFFD")) return null;
        return { path: item.path, content, size: bytes.byteLength };
      }));
      for (const file of batch) {
        if (!file || totalBytes + file.size > 8_000_000) continue;
        files.push({ import_id: importId, project_id: hook.project_id, user_id: hook.user_id, file_path: file.path, content: file.content });
        totalBytes += file.size;
      }
    }
    if (!files.length) throw new Error("GitHub branch contains no eligible text source files for automatic sync.");
    for (let i = 0; i < files.length; i += 100) {
      const { error } = await supabaseAdmin.from("agent_project_file_staging").insert(files.slice(i, i + 100));
      if (error) throw new Error("Could not stage GitHub changes: " + error.message);
    }
    const finalized = await supabaseAdmin.rpc("finalize_agent_project_file_staging", {
      p_project_id: hook.project_id, p_import_id: importId, p_revision: revision,
    });
    if (finalized.error) throw new Error("Could not apply GitHub changes to the Studio project.");
    if (finalized.data === 0) {
      await updateHook("conflict", "A local edit occurred during GitHub sync. No remote files were applied.");
      return { conflict: true, reason: "concurrent-local-edit" };
    }
    const { data: latest, error: latestError } = await supabaseAdmin.from("agent_projects")
      .select("file_revision").eq("id", hook.project_id).single();
    if (latestError || !latest) throw new Error("Could not verify the synced project revision.");
    const { error: metadataError } = await supabaseAdmin.from("project_repos").update({
      last_synced_sha: after, last_synced_file_revision: latest.file_revision, updated_at: new Date().toISOString(),
    }).eq("project_id", hook.project_id).eq("user_id", hook.user_id);
    if (metadataError) throw new Error("Files synced, but GitHub sync metadata could not be saved.");
    await updateHook("synced");
    return { synced: true, fileCount: files.length, commit: after };
  } catch (error) {
    await supabaseAdmin.from("agent_project_file_staging").delete()
      .eq("project_id", hook.project_id).eq("user_id", hook.user_id).eq("import_id", importId);
    const message = error instanceof Error ? error.message : "Automatic GitHub sync failed.";
    await updateHook("failed", message);
    throw error;
  }
}
