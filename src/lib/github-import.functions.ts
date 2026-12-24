import { createServerFn } from "@tanstack/react-start";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { Database } from "@/integrations/supabase/types";
import { detectAgentFramework } from "@/lib/framework-scaffolds";
import { pushToGithub } from "./agent.server";
import { isInternalRuntimeProjectPath, isSensitiveProjectPath } from "@/lib/agent-project-paths";
import { loadNormalUserProjectBinaryAssetsFromDrive, loadNormalUserProjectFilesFromDrive } from "@/lib/platform-storage.functions";
import { deletePlatformDriveFile } from "@/lib/platform-storage.server";
import { getUserRoles } from "@/lib/agent-project-access.server";

type GitHubRepository = {
  id: number;
  name: string;
  full_name: string;
  description: string | null;
  private: boolean;
  default_branch: string;
  html_url: string;
  updated_at: string;
  owner: { login: string; avatar_url: string };
};

async function resolveProjectOwner(supabase: SupabaseClient<Database>, viewerUserId: string, projectId: string): Promise<string> {
  const { data: project, error } = await supabase.from("agent_projects")
    .select("id,user_id").eq("id", projectId).maybeSingle();
  if (error || !project) throw new Error("Project not found or access denied.");
  if (project.user_id !== viewerUserId) {
    const { data: isCreator, error: roleError } = await supabase.rpc("has_role", {
      _user_id: viewerUserId,
      _role: "creator",
    });
    if (roleError || !isCreator) throw new Error("Project not found or access denied.");
  }
  return project.user_id;
}

async function githubRequest<T>(path: string, token?: string): Promise<T> {
  const response = await fetch("https://api.github.com" + path, {
    headers: {
      ...(token ? { Authorization: "Bearer " + token } : {}),
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "ExpertsTeam-Agent-Studio",
    },
    signal: AbortSignal.timeout(25000),
  });
  if (!response.ok) {
    if (response.status === 401) throw new Error("Your GitHub connection expired. Reconnect GitHub and try again.");
    if (response.status === 403) throw new Error("GitHub denied access. Check that the connected account has repository access.");
    if (response.status === 404) throw new Error("The selected repository or branch could not be found.");
    throw new Error("GitHub request failed (" + response.status + "). Please try again.");
  }
  return await response.json() as T;
}

async function getGitHubToken(userId: string): Promise<string> {
  const { getGitHubAccessToken } = await import("@/lib/github-token.server");
  return getGitHubAccessToken(userId);
}

export const getConnectedGitHubAccount = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({}).parse(input))
  .handler(async ({ context }) => {
    const token = await getGitHubToken(context.userId);
    const account = await githubRequest<{
      login: string;
      name: string | null;
      avatar_url: string;
      html_url: string;
    }>("/user", token);
    return {
      login: account.login,
      name: account.name,
      avatar_url: account.avatar_url,
      html_url: account.html_url,
    };
  });

export const listConnectedGitHubRepositories = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({}).parse(input))
  .handler(async ({ context }) => {
    const token = await getGitHubToken(context.userId);
    const repositories: GitHubRepository[] = [];
    // GitHub paginates /user/repos at 100 records. Read subsequent pages so
    // private, organization and collaborator repositories are not silently
    // omitted from the import picker.
    for (let page = 1; page <= 20; page += 1) {
      const batch = await githubRequest<GitHubRepository[]>(
        "/user/repos?sort=updated&direction=desc&per_page=100&page=" + page +
          "&visibility=all&affiliation=owner,collaborator,organization_member",
        token,
      );
      repositories.push(...batch);
      if (batch.length < 100) break;
      if (page === 20) {
        throw new Error("GitHub returned more than 2,000 repositories. Narrow the list in GitHub before importing.");
      }
    }
    return repositories.map((repo) => ({
      id: repo.id,
      name: repo.name,
      full_name: repo.full_name,
      description: repo.description,
      private: repo.private,
      default_branch: repo.default_branch,
      html_url: repo.html_url,
      updated_at: repo.updated_at,
      owner: { login: repo.owner.login, avatar_url: repo.owner.avatar_url },
    }));
  });

export const importConnectedGitHubRepository = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({
    owner: z.string().trim().min(1).max(100).regex(/^[A-Za-z0-9_.-]+$/),
    repo: z.string().trim().min(1).max(100).regex(/^[A-Za-z0-9_.-]+$/),
    branch: z.string().trim().min(1).max(255).optional(),
  }).parse(input))
  .handler(async ({ data, context }) => {
    // Public repositories can be imported without connecting the repository owner's account.
    // A user's GitHub token is optional and only needed for private repositories.
    let token = await getGitHubToken(context.userId).catch(() => "");
    const repositoryPath = "/repos/" + encodeURIComponent(data.owner) + "/" + encodeURIComponent(data.repo);
    let repository: { private: boolean; default_branch: string };
    try {
      repository = await githubRequest<{ private: boolean; default_branch: string }>(repositoryPath, token || undefined);
    } catch (error) {
      // A stale optional connection must not prevent importing a public repository.
      if (!token || !(error instanceof Error) || !/expired|401/i.test(error.message)) throw error;
      token = "";
      repository = await githubRequest<{ private: boolean; default_branch: string }>(repositoryPath);
    }
    if (repository.private && !token) throw new Error("This repository is private. Connect a GitHub account that has access to import it.");
    const branch = data.branch || repository.default_branch;
    if (!branch) throw new Error("GitHub did not return a default branch for this repository.");
    const branchRef = await githubRequest<{ object: { sha: string } }>(
      repositoryPath + "/git/ref/heads/" + encodeURIComponent(branch),
      token || undefined,
    );
    const tree = await githubRequest<{
      truncated?: boolean;
      tree: Array<{ path: string; type: string; sha: string; size?: number; mode?: string }>;
    }>(
      repositoryPath + "/git/trees/" + encodeURIComponent(branchRef.object.sha) + "?recursive=1",
      token || undefined,
    );
    if (tree.truncated) throw new Error("This repository is too large to import in one pass. Import a smaller repository or a specific branch.");
    const sourceFiles = tree.tree.filter((item) =>
      item.type === "blob" &&
      !isInternalRuntimeProjectPath(item.path) && !isSensitiveProjectPath(item.path) &&
      !item.path.startsWith(".git/") &&
      !item.path.split("/").some((part) => ["node_modules", "dist", "build", ".next", ".turbo", ".venv", "venv"].includes(part)) &&
      !/(^|\/)\.env(?:\.|$)/i.test(item.path) &&
      !/(^|\/)(?:id_rsa|id_ed25519|credentials\.json|secrets\.json|service-account(?:-key)?\.json|firebase-adminsdk[^/]*\.json)$/i.test(item.path) &&
      !/(^|\/)(?:\.npmrc|\.pypirc|\.netrc)$/i.test(item.path) &&
      !/\.(pem|key|p12|pfx)$/i.test(item.path) &&
      (item.size ?? 0) <= 2_000_000
    ).slice(0, 400);
    if (!sourceFiles.length) throw new Error("No importable source files were found in this repository.");
    const files: Record<string, string> = {};
    const binaryAssets: Array<{ path: string; buffer: Buffer; mimeType: string; sizeBytes: number; sha256: string }> = [];
    let totalTextBytes = 0;
    let totalBinaryBytes = 0;
    const mimeByExtension: Record<string, string> = {
      png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp",
      svg: "image/svg+xml", ico: "image/x-icon", bmp: "image/bmp", avif: "image/avif",
      mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg", mp4: "video/mp4", webm: "video/webm",
      pdf: "application/pdf", zip: "application/zip", gz: "application/gzip", wasm: "application/wasm",
      woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf", otf: "font/otf",
    };
    for (let i = 0; i < sourceFiles.length; i += 8) {
      const batch = sourceFiles.slice(i, i + 8);
      const blobs = await Promise.all(batch.map(async (file) => {
        const blob = await githubRequest<{ encoding: string; content: string; size: number }>(
          repositoryPath + "/git/blobs/" + file.sha,
          token || undefined,
        );
        if (blob.encoding !== "base64" || typeof blob.content !== "string") return null;
        const decoded = Buffer.from(blob.content.replace(/\s/g, ""), "base64");
        const content = decoded.toString("utf8");
        const isBinary = decoded.includes(0) || !Buffer.from(content, "utf8").equals(decoded);
        if (!isBinary) {
          if (content.includes("\uFFFD")) return null;
          return { kind: "text" as const, path: file.path, content, bytes: decoded.byteLength };
        }
        const extension = file.path.split(".").at(-1)?.toLowerCase() ?? "";
        return {
          kind: "binary" as const, path: file.path, buffer: decoded,
          mimeType: mimeByExtension[extension] ?? "application/octet-stream",
          bytes: decoded.byteLength, sha256: createHash("sha256").update(decoded).digest("hex"),
        };
      }));
      for (const blob of blobs) {
        if (!blob) continue;
        if (blob.kind === "text") {
          if (totalTextBytes + blob.bytes > 8_000_000) continue;
          files[blob.path] = blob.content;
          totalTextBytes += blob.bytes;
        } else {
          if (totalBinaryBytes + blob.bytes > 20_000_000) continue;
          binaryAssets.push({
            path: blob.path, buffer: blob.buffer, mimeType: blob.mimeType,
            sizeBytes: blob.bytes, sha256: blob.sha256,
          });
          totalBinaryBytes += blob.bytes;
        }
      }
      if (totalTextBytes + totalBinaryBytes >= 28_000_000) break;
    }
    if (!Object.keys(files).length && !binaryAssets.length) throw new Error("GitHub returned no importable source files or binary assets.");

    let projectId: string | null = null;
    const uploadedPaths: string[] = [];
    try {
      const framework = detectAgentFramework("Import existing repository " + data.owner + "/" + data.repo + " " + (files["package.json"] ?? ""));
      const { data: project, error: projectError } = await context.supabase.from("agent_projects").insert({
        user_id: context.userId,
        name: data.repo,
        description: "Imported from GitHub: " + data.owner + "/" + data.repo,
        framework,
        files: {},
        workspace_settings: {},
      }).select("id").single();
      if (projectError || !project) throw new Error("Could not create the imported project: " + (projectError?.message ?? "project record missing"));
      projectId = project.id;

      if (Object.keys(files).length) {
        const { data: revision, error: revisionError } = await context.supabase.rpc("begin_agent_project_file_staging", {
          p_project_id: project.id,
        });
        if (revisionError || revision === null) throw new Error("Could not reserve the imported project file snapshot: " + (revisionError?.message ?? "revision missing"));
        const importId = randomUUID();
        let batch: Array<{ import_id: string; project_id: string; user_id: string; file_path: string; content: string }> = [];
        let batchBytes = 0;
        const flush = async () => {
          if (!batch.length) return;
          const { error } = await context.supabase.from("agent_project_file_staging").insert(batch);
          if (error) throw new Error("Could not stage imported source files: " + error.message);
          batch = [];
          batchBytes = 0;
        };
        try {
          for (const [filePath, content] of Object.entries(files)) {
            const bytes = Buffer.byteLength(content, "utf8");
            if (batch.length && (batch.length >= 100 || batchBytes + bytes > 4_000_000)) await flush();
            batch.push({ import_id: importId, project_id: project.id, user_id: context.userId, file_path: filePath, content });
            batchBytes += bytes;
          }
          await flush();
          const { error } = await context.supabase.rpc("finalize_agent_project_file_staging", {
            p_project_id: project.id, p_import_id: importId, p_revision: revision,
          });
          if (error) throw new Error("Could not finalize imported source files: " + error.message);
        } catch (error) {
          await context.supabase.from("agent_project_file_staging").delete()
            .eq("project_id", project.id).eq("user_id", context.userId).eq("import_id", importId);
          throw error;
        }
      }

      const assetRows: Array<{ project_id: string; user_id: string; file_path: string; storage_path: string; mime_type: string; size_bytes: number; sha256: string }> = [];
      for (const asset of binaryAssets) {
        const storagePath = context.userId + "/" + project.id + "/" + randomUUID() + "/" + asset.path;
        const { error } = await context.supabase.storage.from("builder-project-assets")
          .upload(storagePath, asset.buffer, { contentType: asset.mimeType, upsert: false });
        if (error) throw new Error("Could not store imported asset " + asset.path + ": " + error.message);
        uploadedPaths.push(storagePath);
        assetRows.push({
          project_id: project.id, user_id: context.userId, file_path: asset.path,
          storage_path: storagePath, mime_type: asset.mimeType, size_bytes: asset.sizeBytes, sha256: asset.sha256,
        });
      }
      if (assetRows.length) {
        const { error } = await context.supabase.from("agent_project_assets").insert(assetRows);
        if (error) throw new Error("Could not save imported binary asset records: " + error.message);
      }
      const { data: importedRevision, error: importedRevisionError } = await context.supabase
        .from("agent_projects")
        .select("file_revision")
        .eq("id", project.id)
        .eq("user_id", context.userId)
        .single();
      if (importedRevisionError || !importedRevision) {
        throw new Error("Could not verify the imported project revision.");
      }
      const { error: linkError } = await context.supabase.from("project_repos").upsert({
        project_id: project.id, user_id: context.userId, repo_owner: data.owner, repo_name: data.repo,
        default_branch: branch, active_branch: branch, auto_sync_enabled: false,
        last_synced_sha: branchRef.object.sha,
        last_synced_file_revision: importedRevision.file_revision,
        updated_at: new Date().toISOString(),
      }, { onConflict: "project_id" });
      if (linkError) throw new Error("Project imported, but GitHub could not be linked: " + linkError.message);

      return {
        projectId: project.id,
        projectName: data.repo,
        owner: data.owner,
        repo: data.repo,
        branch: data.branch,
        importedCount: Object.keys(files).length + binaryAssets.length,
        binaryAssetCount: binaryAssets.length,
        skippedCount: tree.tree.filter((item) => item.type === "blob").length - Object.keys(files).length - binaryAssets.length,
      };
    } catch (error) {
      // An import failure must never destroy the project or files already
      // committed to storage. A failure can happen after the source snapshot
      // was finalized (for example, while linking the GitHub remote). Keep the
      // recoverable project visible and remove only unreferenced uploads.
      if (projectId) {
        const { data: registeredAssets } = await context.supabase.from("agent_project_assets")
          .select("storage_path").eq("project_id", projectId).eq("user_id", context.userId);
        const registeredPaths = new Set((registeredAssets ?? []).map((asset) => asset.storage_path));
        const orphanedPaths = uploadedPaths.filter((path) => !registeredPaths.has(path));
        if (orphanedPaths.length) {
          await context.supabase.storage.from("builder-project-assets").remove(orphanedPaths);
        }
        await context.supabase.from("agent_project_file_staging").delete()
          .eq("project_id", projectId).eq("user_id", context.userId);
      } else if (uploadedPaths.length) {
        await context.supabase.storage.from("builder-project-assets").remove(uploadedPaths);
      }
      const reason = error instanceof Error ? error.message : "Unknown GitHub import error.";
      if (projectId) {
        throw new Error(reason + " Your imported project was preserved (project ID: " + projectId + "). Reopen it from your project list and retry GitHub linking if needed.");
      }
      throw error;
    }
  });


const projectSyncInput = z.object({
  projectId: z.string().uuid(),
  direction: z.enum(["push", "pull"]),
  targetBranch: z.string().regex(/^devstudio\/codespaces-[a-f0-9]{8}-[a-f0-9]{6}$/).optional(),
  files: z.record(z.string().min(1).max(512), z.string().max(25_000_000)).optional(),
}).refine(({ files }) => !files || (Object.keys(files).length <= 2_000 && Object.values(files).reduce((total, content) => total + content.length, 0) <= 100_000_000), "This GitHub sync exceeds the 100 MB transport safety envelope.");

export const syncAgentProjectGitHub = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => projectSyncInput.parse(input))
  .handler(async ({ data, context }) => {
    const ownerUserId = await resolveProjectOwner(context.supabase, context.userId, data.projectId);
    const { data: project, error: projectError } = await context.supabase
      .from("agent_projects").select("id,name,file_revision").eq("id", data.projectId).eq("user_id", ownerUserId).maybeSingle();
    if (projectError || !project) throw new Error("Project not found or access denied.");
    const { data: link, error: linkError } = await context.supabase.from("project_repos")
      .select("repo_owner,repo_name,default_branch,active_branch,last_synced_sha,storage_provider").eq("project_id", data.projectId)
      .eq("user_id", ownerUserId).maybeSingle();
    if (linkError) throw new Error("Could not load the linked GitHub repository: " + linkError.message);
    if (!link) throw new Error("No GitHub repository is linked to this project. Connect GitHub and import or link a repository first.");
    const token = link.repo_owner.toLowerCase() === "expert-dev-studio"
      ? await (await import("@/lib/github-token.server")).getGitHubAppInstallationToken()
      : await getGitHubToken(context.userId);
    const branch = data.targetBranch || link.active_branch || link.default_branch || "main";
    const prefix = "/repos/" + encodeURIComponent(link.repo_owner) + "/" + encodeURIComponent(link.repo_name);
    const ref = await githubRequest<{ object: { sha: string } }>(prefix + "/git/ref/heads/" + encodeURIComponent(branch), token);

    if (data.direction === "push") {
      const { data: projectSnapshot, error: projectError } = await context.supabase.from("agent_projects")
        .select("files,file_storage_ready_at,file_revision").eq("id", data.projectId).eq("user_id", ownerUserId).single();
      if (projectError || !projectSnapshot) throw new Error("Could not load the saved project snapshot: " + (projectError?.message ?? "project missing"));
      let files: Record<string, string> = {};
      const driveFiles = ownerUserId === context.userId
        ? await loadNormalUserProjectFilesFromDrive({ data: { projectId: data.projectId } })
        : { handled: false as const, files: null };
      if (driveFiles.handled && driveFiles.files) {
        files = driveFiles.files;
      } else if (projectSnapshot.file_storage_ready_at) {
        const fileRows: { file_path: string; content: string }[] = [];
        for (let offset = 0; ; offset += 500) {
          const { data: page, error: fileRowsError } = await context.supabase.from("agent_project_files")
            .select("file_path,content").eq("project_id", data.projectId).eq("user_id", ownerUserId)
            .order("file_path", { ascending: true }).range(offset, offset + 499);
          if (fileRowsError) throw new Error("Could not load saved source files: " + fileRowsError.message);
          fileRows.push(...(page ?? []));
          if (!page || page.length < 500) break;
        }
        files = Object.fromEntries(fileRows.filter((file) => !isInternalRuntimeProjectPath(file.file_path) && !isSensitiveProjectPath(file.file_path)).map((file) => [file.file_path, file.content]));
      } else {
        files = Object.fromEntries(Object.entries((projectSnapshot.files ?? {}) as Record<string, string>).filter(([path]) => !isInternalRuntimeProjectPath(path) && !isSensitiveProjectPath(path)));
      }
      if (ownerUserId !== context.userId && !projectSnapshot.file_storage_ready_at && !Object.keys(files).length) {
        const driveFallback = await loadNormalUserProjectFilesFromDrive({ data: { projectId: data.projectId } });
        if (driveFallback.handled && driveFallback.files) files = Object.fromEntries(Object.entries(driveFallback.files).filter(([path]) => !isInternalRuntimeProjectPath(path) && !isSensitiveProjectPath(path)));
      }
      const binaryAssets: Array<{ path: string; buffer: Buffer }> = [];
      const driveAssets = await loadNormalUserProjectBinaryAssetsFromDrive({ data: { projectId: data.projectId } });
      if (driveAssets.handled) {
        for (const asset of driveAssets.assets) {
          if (!isInternalRuntimeProjectPath(asset.filePath) && !isSensitiveProjectPath(asset.filePath)) {
            binaryAssets.push({ path: asset.filePath, buffer: Buffer.from(asset.base64, "base64") });
          }
        }
      } else {
        const { data: assetRows, error: assetError } = await context.supabase
          .from("agent_project_assets").select("file_path,storage_path,size_bytes")
          .eq("project_id", data.projectId).eq("user_id", ownerUserId);
        if (assetError) throw new Error("Could not load the project's binary assets: " + assetError.message);
        const safeAssetRows = (assetRows ?? []).filter(asset => !isInternalRuntimeProjectPath(asset.file_path) && !isSensitiveProjectPath(asset.file_path));
        for (let index = 0; index < safeAssetRows.length; index += 4) {
          const batch = safeAssetRows.slice(index, index + 4);
          const loaded = await Promise.all(batch.map(async asset => {
            const { data: object, error } = await context.supabase.storage.from("builder-project-assets").download(asset.storage_path);
            if (error || !object) throw new Error("Could not download project asset " + asset.file_path + ".");
            return { path: asset.file_path, buffer: Buffer.from(await object.arrayBuffer()) };
          }));
          binaryAssets.push(...loaded);
        }
      }
      if (!Object.keys(files).length && !binaryAssets.length) throw new Error("There are no saved source files or binary assets to push.");
      const pushed = await pushToGithub({
        token,
        repo: link.repo_owner + "/" + link.repo_name,
        files,
        binaryAssets,
        branch,
        message: "Sync from DevStudio Project Store",
        expectedBaseSha: data.targetBranch && link.active_branch !== data.targetBranch ? ref.object.sha : (link.last_synced_sha || ref.object.sha),
        storageOnly: true,
      });
      const { error: syncMetadataError } = await context.supabase.from("project_repos")
        .update({ last_synced_sha: pushed.commitSha, last_synced_file_revision: projectSnapshot.file_revision, active_branch: pushed.branch, storage_provider: "github", updated_at: new Date().toISOString() })
        .eq("project_id", data.projectId).eq("user_id", ownerUserId);
      if (syncMetadataError) throw new Error("GitHub push succeeded, but sync metadata could not be saved. Refresh the repository link before pushing again.");
      return { direction: "push" as const, branch: pushed.branch, count: Object.keys(files).length + binaryAssets.length, commit: pushed.commitSha, repository: link.repo_owner + "/" + link.repo_name };
    }

    // Reserve the pull revision before fetching the remote tree so edits
    // started in another tab after this action cannot be overwritten by it.
    const { data: fileRevision, error: revisionError } = await context.supabase.rpc("begin_agent_project_file_staging", {
      p_project_id: data.projectId,
    });
    if (revisionError || fileRevision === null) throw new Error("Could not reserve the GitHub pull snapshot: " + (revisionError?.message ?? "revision missing"));
    const fileImportId = randomUUID();

    const remoteTree = await githubRequest<{ truncated?: boolean; tree: Array<{ path: string; type: string; sha: string; size?: number }> }>(
      prefix + "/git/trees/" + encodeURIComponent(branch) + "?recursive=1", token,
    );
    if (remoteTree.truncated) throw new Error("GitHub's repository tree is too large to pull in one pass.");
    const sourceFiles = remoteTree.tree.filter(item => item.type === "blob" &&
      !isInternalRuntimeProjectPath(item.path) && !isSensitiveProjectPath(item.path) &&
      !item.path.startsWith(".git/") &&
      !item.path.split("/").some(part => ["node_modules", "dist", "build", ".next", ".turbo", ".ssh", ".venv", "venv"].includes(part)) &&
      !/(^|\/)\.env(?:\.|$)/i.test(item.path) &&
      !/(^|\/)(?:id_rsa|id_ed25519|credentials\.json|secrets\.json|service-account(?:-key)?\.json|firebase-adminsdk[^/]*\.json)$/i.test(item.path) &&
      !/(^|\/)(?:\.npmrc|\.pypirc|\.netrc)$/i.test(item.path) &&
      !/\.(pem|key|p12|pfx)$/i.test(item.path)
    );
    if (sourceFiles.length > 400) throw new Error("This GitHub branch contains more than 400 importable files. No project files were changed.");
    if (sourceFiles.some(file => (file.size ?? 0) > 30_000_000)) throw new Error("A GitHub file exceeds the 30 MB binary import limit. No project files were changed.");
    if (sourceFiles.reduce((total, file) => total + (file.size ?? 0), 0) > 38_000_000) throw new Error("The GitHub branch exceeds the 38 MB total import limit. No project files were changed.");
    const pulled: Record<string, string> = {};
    const pulledBinary: Array<{ path: string; buffer: Buffer; mimeType: string; sha256: string }> = [];
    const observedRemotePaths = new Set<string>();
    const remoteTreePaths = new Set(remoteTree.tree.filter(item => item.type === "blob").map(item => item.path));
    const sensitiveRemotePaths = new Set(remoteTree.tree.filter(item => item.type === "blob" && (isSensitiveProjectPath(item.path) ||
      /(^|\/)\.env(?:\.|$)/i.test(item.path) ||
      /(^|\/)(?:id_rsa|id_ed25519|credentials\.json|secrets\.json|service-account(?:-key)?\.json|firebase-adminsdk[^/]*\.json|\.npmrc|\.pypirc|\.netrc)$/i.test(item.path) ||
      /\.(pem|key|p12|pfx)$/i.test(item.path)
    )).map(item => item.path));
    let pulledTextBytes = 0;
    let pulledBinaryBytes = 0;
    const mimeByExtension: Record<string, string> = {
      png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp",
      svg: "image/svg+xml", ico: "image/x-icon", bmp: "image/bmp", avif: "image/avif",
      mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg", mp4: "video/mp4", webm: "video/webm",
      pdf: "application/pdf", zip: "application/zip", gz: "application/gzip", wasm: "application/wasm",
      woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf", otf: "font/otf",
    };
    for (let index = 0; index < sourceFiles.length; index += 8) {
      const batch = await Promise.all(sourceFiles.slice(index, index + 8).map(async file => {
        const blob = await githubRequest<{ encoding: string; content: string }>(prefix + "/git/blobs/" + file.sha, token);
        if (blob.encoding !== "base64") return null;
        const bytes = Buffer.from(blob.content.replace(/\s/g, ""), "base64");
        const content = bytes.toString("utf8");
        const isBinary = bytes.includes(0) || !Buffer.from(content, "utf8").equals(bytes);
        return isBinary
          ? { kind: "binary" as const, path: file.path, bytes, sha256: createHash("sha256").update(bytes).digest("hex") }
          : { kind: "text" as const, path: file.path, content, size: bytes.byteLength };
      }));
      for (const item of batch) {
        if (!item) continue;
        if (item.kind === "text") {
          if (pulledTextBytes + item.size > 8_000_000) throw new Error("The GitHub branch exceeds the 8 MB text import limit. No project files were changed.");
          pulled[item.path] = item.content;
          observedRemotePaths.add(item.path);
          pulledTextBytes += item.size;
        } else {
          if (pulledBinaryBytes + item.bytes.byteLength > 30_000_000) throw new Error("The GitHub branch exceeds the 30 MB binary import limit. No project files were changed.");
          const extension = item.path.split(".").at(-1)?.toLowerCase() ?? "";
          pulledBinary.push({
            path: item.path, buffer: item.bytes, sha256: item.sha256,
            mimeType: mimeByExtension[extension] ?? "application/octet-stream",
          });
          observedRemotePaths.add(item.path);
          pulledBinaryBytes += item.bytes.byteLength;
        }
      }
      if (pulledTextBytes + pulledBinaryBytes >= 38_000_000) break;
    }
    if (!Object.keys(pulled).length && !pulledBinary.length) throw new Error("No readable source files or binary assets were found in the linked GitHub branch.");

    // Persist the pull on the server instead of returning megabytes of source
    // over the server-function response. The revision token protects edits
    // started in other tabs after this pull began.
    let fileBatch: Array<{ import_id: string; project_id: string; user_id: string; file_path: string; content: string }> = [];
    let fileBatchBytes = 0;
    const flushFileBatch = async () => {
      if (!fileBatch.length) return;
      const { error } = await context.supabase.from("agent_project_file_staging").insert(fileBatch);
      if (error) throw new Error("Could not stage GitHub source files: " + error.message);
      fileBatch = [];
      fileBatchBytes = 0;
    };
    try {
      for (const [filePath, content] of Object.entries(pulled)) {
        const bytes = Buffer.byteLength(content, "utf8");
        if (fileBatch.length && (fileBatch.length >= 100 || fileBatchBytes + bytes > 4_000_000)) await flushFileBatch();
        fileBatch.push({ import_id: fileImportId, project_id: data.projectId, user_id: ownerUserId, file_path: filePath, content });
        fileBatchBytes += bytes;
      }
      await flushFileBatch();
    } catch (error) {
      await context.supabase.from("agent_project_file_staging").delete()
        .eq("project_id", data.projectId).eq("user_id", ownerUserId).eq("import_id", fileImportId);
      throw error;
    }

    const { data: previousAssets, error: previousAssetsError } = await supabaseAdmin
      .from("agent_project_assets").select("file_path,storage_path")
      .eq("project_id", data.projectId).eq("user_id", ownerUserId);
    if (previousAssetsError) {
      await context.supabase.from("agent_project_file_staging").delete()
        .eq("project_id", data.projectId).eq("user_id", ownerUserId).eq("import_id", fileImportId);
      throw new Error("Could not load existing binary project assets: " + previousAssetsError.message);
    }
    const stagedAssetRows: Database["public"]["Tables"]["agent_project_asset_staging"]["Insert"][] = [];
    const uploadedPaths: string[] = [];
    try {
      for (const asset of pulledBinary) {
        const storagePath = ownerUserId + "/" + data.projectId + "/" + crypto.randomUUID() + "/" + asset.path;
        const { error: uploadError } = await supabaseAdmin.storage.from("builder-project-assets")
          .upload(storagePath, asset.buffer, { contentType: asset.mimeType, upsert: false });
        if (uploadError) throw new Error("Could not save GitHub asset " + asset.path + ": " + uploadError.message);
        uploadedPaths.push(storagePath);
        stagedAssetRows.push({
          import_id: fileImportId,
          project_id: data.projectId,
          user_id: ownerUserId,
          file_path: asset.path,
          storage_path: storagePath,
          mime_type: asset.mimeType,
          size_bytes: asset.buffer.byteLength,
          sha256: asset.sha256,
        });
      }

      if (stagedAssetRows.length) {
        const { error: assetStageError } = await context.supabase
          .from("agent_project_asset_staging").insert(stagedAssetRows);
        if (assetStageError) throw new Error("Could not stage GitHub binary assets: " + assetStageError.message);
      }

      const { data: finalizedCount, error: finalizeError } = await context.supabase.rpc("finalize_agent_project_workspace_sync", {
        p_project_id: data.projectId,
        p_import_id: fileImportId,
        p_revision: fileRevision,
        p_replace_assets: true,
      });
      if (finalizeError) throw new Error("Could not atomically finalize GitHub files and assets: " + finalizeError.message);
      if (typeof finalizedCount !== "number") throw new Error("GitHub pull finalization returned an invalid result. The saved project was not changed.");
      if (finalizedCount === -1) throw new Error("Newer project edits superseded this GitHub pull. Save or reload the latest workspace, then retry Pull.");

      // The database now points only at the new immutable asset objects. Remove
      // old objects after the atomic row swap; cleanup failures do not roll back
      // the successful project sync.
      const oldDrivePaths = (previousAssets ?? []).map(asset => asset.storage_path).filter(storagePath => storagePath.startsWith("Users/"));
      const oldBucketPaths = (previousAssets ?? []).map(asset => asset.storage_path).filter(storagePath => !storagePath.startsWith("Users/"));
      for (const storagePath of oldDrivePaths) {
        try { await deletePlatformDriveFile(storagePath); }
        catch (cleanupError) { console.warn("[Agent Studio] Old Drive asset cleanup failed:", cleanupError); }
      }
      if (oldBucketPaths.length) {
        const { error: removeError } = await supabaseAdmin.storage.from("builder-project-assets").remove(oldBucketPaths);
        if (removeError) console.warn("[Agent Studio] Old GitHub-pulled asset cleanup failed:", removeError.message);
      }
    } catch (error) {
      await context.supabase.from("agent_project_file_staging").delete()
        .eq("project_id", data.projectId).eq("user_id", ownerUserId).eq("import_id", fileImportId);
      await context.supabase.from("agent_project_asset_staging").delete()
        .eq("project_id", data.projectId).eq("user_id", ownerUserId).eq("import_id", fileImportId);
      if (uploadedPaths.length) {
        await supabaseAdmin.storage.from("builder-project-assets").remove(uploadedPaths);
      }
      throw error;
    }
    const { error: syncMetadataError } = await context.supabase.from("project_repos").update({ last_synced_sha: ref.object.sha, last_synced_file_revision: fileRevision, active_branch: branch, updated_at: new Date().toISOString() }).eq("project_id", data.projectId).eq("user_id", ownerUserId);
    if (syncMetadataError) throw new Error("GitHub pull completed, but sync metadata could not be saved.");
    return { direction: "pull" as const, branch, count: Object.keys(pulled).length + pulledBinary.length, textFileCount: Object.keys(pulled).length, binaryAssetCount: pulledBinary.length, repository: link.repo_owner + "/" + link.repo_name };
  });


const githubStoreFileSchema = z.record(z.string().min(1).max(512), z.string().max(25_000_000))
  .refine((files) => Object.keys(files).length <= 2_000 && Object.values(files).reduce((total, value) => total + Buffer.byteLength(value, "utf8"), 0) <= 100_000_000,
    "This project exceeds the GitHub Project Store's 100 MB save limit.");

export const loadProjectFilesFromGitHub = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({ projectId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const ownerUserId = await resolveProjectOwner(context.supabase, context.userId, data.projectId);
    const { data: link, error } = await context.supabase.from("project_repos")
      .select("repo_owner,repo_name,active_branch,default_branch,storage_provider")
      .eq("project_id", data.projectId).eq("user_id", ownerUserId).maybeSingle();
    if (error) throw new Error("Could not check the project's storage provider: " + error.message);
    if (link?.storage_provider !== "github") return { handled: false as const, files: null };
    const token = link.storage_provider === "github" && link.repo_owner.toLowerCase() === "expert-dev-studio"
      ? await (await import("@/lib/github-token.server")).getGitHubAppInstallationToken()
      : await getGitHubToken(context.userId);
    const branch = link.active_branch || link.default_branch || "main";
    const prefix = "/repos/" + encodeURIComponent(link.repo_owner) + "/" + encodeURIComponent(link.repo_name);
    const tree = await githubRequest<{ truncated?: boolean; tree: Array<{ path: string; type: string; sha: string; size?: number }> }>(
      prefix + "/git/trees/" + encodeURIComponent(branch) + "?recursive=1", token,
    );
    if (tree.truncated) throw new Error("The GitHub project tree is too large to restore in one pass.");
    const sourceFiles = tree.tree.filter((item) =>
      item.type === "blob" && item.path !== ".github/.experts-manifest.json" &&
      !isInternalRuntimeProjectPath(item.path) && !isSensitiveProjectPath(item.path) && !item.path.startsWith(".git/") &&
      !item.path.split("/").some((part) => ["node_modules", "dist", "build", ".next", ".turbo", ".venv", "venv"].includes(part)) &&
      !/(^|\/)\.env(?:\.|$)/i.test(item.path) &&
      !/(^|\/)(?:id_rsa|id_ed25519|credentials\.json|secrets\.json|service-account(?:-key)?\.json|firebase-adminsdk[^/]*\.json)$/i.test(item.path) &&
      !/(^|\/)(?:\.npmrc|\.pypirc|\.netrc)$/i.test(item.path) && !/\.(pem|key|p12|pfx)$/i.test(item.path) &&
      (item.size ?? 0) <= 25_000_000
    );
    if (sourceFiles.length > 2_000) throw new Error("This GitHub project contains more than 2,000 files. Remove generated files before opening it in DevStudio.");
    const files: Record<string, string> = {};
    let totalBytes = 0;
    for (let offset = 0; offset < sourceFiles.length; offset += 8) {
      const batch = sourceFiles.slice(offset, offset + 8);
      const blobs = await Promise.all(batch.map(async (item) => {
        const blob = await githubRequest<{ encoding: string; content: string }>(prefix + "/git/blobs/" + item.sha, token);
        if (blob.encoding !== "base64" || typeof blob.content !== "string") return null;
        const bytes = Buffer.from(blob.content.replace(/\s/g, ""), "base64");
        const content = bytes.toString("utf8");
        if (bytes.includes(0) || !Buffer.from(content, "utf8").equals(bytes) || content.includes("\uFFFD")) return null;
        return { path: item.path, content, size: bytes.byteLength };
      }));
      for (const blob of blobs) {
        if (!blob) continue;
        if (totalBytes + blob.size > 100_000_000) throw new Error("This GitHub project exceeds the 100 MB text restore limit.");
        files[blob.path] = blob.content;
        totalBytes += blob.size;
      }
    }
    return { handled: true as const, files };
  });

export const saveProjectFilesToGitHub = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({
    projectId: z.string().uuid(),
    files: githubStoreFileSchema,
  }).parse(input))
  .handler(async ({ data, context }) => {
    const ownerUserId = await resolveProjectOwner(context.supabase, context.userId, data.projectId);
    const { data: link, error: linkError } = await context.supabase.from("project_repos")
      .select("repo_owner,repo_name,active_branch,default_branch,last_synced_sha,storage_provider")
      .eq("project_id", data.projectId).eq("user_id", ownerUserId).maybeSingle();
    if (linkError) throw new Error("Could not check the project's storage provider: " + linkError.message);
    if (link?.storage_provider !== "github") return { handled: false as const };
    const token = link.repo_owner.toLowerCase() === "expert-dev-studio"
      ? await (await import("@/lib/github-token.server")).getGitHubAppInstallationToken()
      : await getGitHubToken(context.userId);
    const { data: assetRows, error: assetError } = await context.supabase.from("agent_project_assets")
      .select("file_path").eq("project_id", data.projectId).eq("user_id", ownerUserId);
    if (assetError) throw new Error("Could not preserve the project's binary asset manifest: " + assetError.message);
    const preservePaths = (assetRows ?? []).map((row) => row.file_path).filter((path) => !isInternalRuntimeProjectPath(path));
    const { pushToGithub } = await import("./agent.server");
    const pushed = await pushToGithub({
      token,
      repo: link.repo_owner + "/" + link.repo_name,
      branch: link.active_branch || link.default_branch || "main",
      files: Object.fromEntries(Object.entries(data.files).filter(([path]) => !isInternalRuntimeProjectPath(path) && !isSensitiveProjectPath(path))),
      message: "Save from DevStudio",
      expectedBaseSha: link.last_synced_sha,
      storageOnly: true,
      preservePaths,
    });
    const { error: updateError } = await context.supabase.from("project_repos").update({
      last_synced_sha: pushed.commitSha,
      storage_provider: "github",
      updated_at: new Date().toISOString(),
    }).eq("project_id", data.projectId).eq("user_id", ownerUserId);
    if (updateError) throw new Error("GitHub saved the project, but the storage checkpoint could not be updated. Reload repository status before saving again.");
    return { handled: true as const, commit: pushed.commitSha, repository: link.repo_owner + "/" + link.repo_name };
  });

export const createPrivateGitHubRepositoryForProject = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({
    projectId: z.string().uuid(),
    name: z.string().trim().min(1).max(100).regex(/^[A-Za-z0-9_.-]+$/).optional(),
  }).parse(input))
  .handler(async ({ data, context }) => {
    const ownerUserId = await resolveProjectOwner(context.supabase, context.userId, data.projectId);
    if (ownerUserId !== context.userId) throw new Error("Only the project owner can create its GitHub repository.");
    const { data: project, error: projectError } = await context.supabase.from("agent_projects")
      .select("id,name").eq("id",data.projectId).eq("user_id",ownerUserId).single();
    if (projectError || !project) throw new Error("Project not found.");
    const roles = await getUserRoles(context.supabase, context.userId);
    const isDeveloper = roles.has("developer") || roles.has("creator") || roles.has("admin");
    const slug = project.name.toLowerCase().replace(/[^a-z0-9_.-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 70) || "project";
    const repoName = data.name
      ? data.name.slice(0, 88) + "-" + data.projectId.slice(0, 8)
      : slug + "-" + data.projectId.slice(0, 8);
    const token = isDeveloper
      ? await getGitHubToken(context.userId)
      : await (await import("@/lib/github-token.server")).getGitHubAppInstallationToken();
    const endpoint = isDeveloper
      ? "https://api.github.com/user/repos"
      : "https://api.github.com/orgs/Expert-Dev-Studio/repos";
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { Authorization: "Bearer " + token, Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "ExpertsTeam-DevStudio",
        "Content-Type": "application/json" },
      body: JSON.stringify({ name: repoName, private: true, auto_init: true,
        description: "Private project managed by ExpertsTeam DevStudio" }),
      signal: AbortSignal.timeout(25000),
    });
    const body = await response.json() as { name?: string; full_name?: string; private?: boolean;
      default_branch?: string; owner?: { login?: string }; message?: string };
    if (!response.ok || !body.full_name || !body.owner?.login) {
      throw new Error("GitHub repository creation failed (" + response.status + "): " +
        (body.message || "Unknown error"));
    }
    const { error: linkError } = await context.supabase.from("project_repos").upsert({
      project_id: data.projectId, user_id: ownerUserId, repo_owner: body.owner.login,
      repo_name: body.name || repoName, default_branch: body.default_branch || "main",
      active_branch: body.default_branch || "main", last_synced_sha: null,
      auto_sync_enabled: false, storage_provider: "github", updated_at: new Date().toISOString(),
    }, { onConflict: "project_id" });
    if (linkError) {
      throw new Error("The private GitHub repository was created, but linking it to this project failed: " +
        linkError.message + ". Repository: " + body.full_name);
    }
    return { repository: body.full_name, private: body.private === true,
      url: "https://github.com/" + body.full_name, branch: body.default_branch || "main",
      destination: isDeveloper ? "personal" as const : "platform" as const };
  });

export const transferProjectRepositoryToGitHub = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({
    projectId: z.string().uuid(),
    destinationOwner: z.string().trim().max(100).regex(/^[A-Za-z0-9_.-]*$/).optional(),
    confirmed: z.literal(true),
  }).parse(input))
  .handler(async ({ data, context }) => {
    const ownerUserId = await resolveProjectOwner(context.supabase, context.userId, data.projectId);
    if (ownerUserId !== context.userId) throw new Error("Only the project owner can transfer this repository.");
    const roles = await getUserRoles(context.supabase, context.userId);
    if (!roles.has("developer") && !roles.has("creator") && !roles.has("admin")) throw new Error("GitHub ownership transfer is available to developer, creator, or admin accounts.");
    const { data: link, error: linkError } = await context.supabase.from("project_repos")
      .select("repo_owner,repo_name,default_branch,active_branch,last_synced_sha,storage_provider")
      .eq("project_id", data.projectId).eq("user_id", context.userId).maybeSingle();
    if (linkError || !link) throw new Error("This project does not have a linked GitHub repository.");
    if (link.repo_owner.toLowerCase() !== "expert-dev-studio") {
      throw new Error("This repository is already outside the ExpertsTeam organization. No transfer is needed.");
    }

    const userToken = await getGitHubToken(context.userId);
    const userResponse = await fetch("https://api.github.com/user", {
      headers: { Authorization: "Bearer " + userToken, Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "ExpertsTeam-DevStudio" },
      signal: AbortSignal.timeout(15000),
    });
    const user = await userResponse.json() as { login?: string; message?: string };
    if (!userResponse.ok || !user.login) throw new Error("Could not verify your connected GitHub account.");
    const destinationOwner = data.destinationOwner?.trim() || user.login;
    if (destinationOwner.toLowerCase() === "expert-dev-studio") throw new Error("Choose your GitHub account or another organization as the destination.");
    if (destinationOwner.toLowerCase() !== user.login.toLowerCase()) {
      const orgResponse = await fetch("https://api.github.com/user/orgs?per_page=100", {
        headers: { Authorization: "Bearer " + userToken, Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "ExpertsTeam-DevStudio" },
        signal: AbortSignal.timeout(15000),
      });
      if (!orgResponse.ok) throw new Error("Could not verify the destination organization. Check your GitHub organization access.");
      const organizations = await orgResponse.json() as Array<{ login?: string }>;
      if (!organizations.some((org) => org.login?.toLowerCase() === destinationOwner.toLowerCase())) {
        throw new Error("The destination must be your connected GitHub account or an organization you belong to.");
      }
    }

    // GitHub only permits repository transfers with a GitHub App user access
    // token (ghu_...) carrying Administration: write. Use the platform creator's
    // authorized App user token for the source organization; the requesting
    // user's token remains responsible for validating the destination account.
    let transferActorToken = "";
    const { data: creators, error: creatorLookupError } = await supabaseAdmin
      .from("user_roles").select("user_id").eq("role", "creator").limit(5);
    if (creatorLookupError) throw new Error("Could not verify the platform GitHub transfer authority.");
    const { getGitHubAccessToken } = await import("@/lib/github-token.server");
    for (const creator of creators ?? []) {
      try {
        const candidate = await getGitHubAccessToken(creator.user_id);
        if (candidate.startsWith("ghu_")) { transferActorToken = candidate; break; }
      } catch { /* try another creator account or the requesting user's authorization */ }
    }
    if (!transferActorToken && userToken.startsWith("ghu_")) transferActorToken = userToken;
    if (!transferActorToken) {
      throw new Error("The platform GitHub owner must connect the GitHub App using its Client ID/secret once, with Administration: write permission. Reconnect GitHub with the GitHub App and retry.");
    }
    const sourcePath = "https://api.github.com/repos/" + encodeURIComponent(link.repo_owner) + "/" + encodeURIComponent(link.repo_name);
    const transferResponse = await fetch(sourcePath + "/transfer", {
      method: "POST",
      headers: { Authorization: "Bearer " + transferActorToken, Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "ExpertsTeam-DevStudio",
        "Content-Type": "application/json" },
      body: JSON.stringify({ new_owner: destinationOwner }),
      signal: AbortSignal.timeout(20000),
    });
    const transferBody = await transferResponse.json().catch(() => ({})) as { message?: string; full_name?: string };
    if (!transferResponse.ok) {
      const permissionHint = transferResponse.status === 403
        ? " GitHub requires this GitHub App to have repository Administration: write permission, and the authorizing user must have permission to transfer this source repository."
        : "";
      throw new Error("GitHub could not transfer this repository (" + transferResponse.status + "): " +
        (transferBody.message || "Transfer request rejected.") + permissionHint);
    }

    const newRepository = destinationOwner + "/" + link.repo_name;
    let verified = false;
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const verifyResponse = await fetch("https://api.github.com/repos/" + encodeURIComponent(destinationOwner) + "/" + encodeURIComponent(link.repo_name), {
        headers: { Authorization: "Bearer " + userToken, Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "ExpertsTeam-DevStudio" },
        signal: AbortSignal.timeout(5000),
      });
      if (verifyResponse.ok) {
        const verifiedRepository = await verifyResponse.json() as { owner?: { login?: string } };
        verified = verifiedRepository.owner?.login?.toLowerCase() === destinationOwner.toLowerCase();
        if (verified) break;
      }
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
    if (!verified) {
      throw new Error("GitHub accepted the transfer request, but the destination repository is not visible yet. Do not create a duplicate. Refresh GitHub and check for a pending transfer invitation before retrying.");
    }

    const { error: updateError } = await context.supabase.from("project_repos")
      .update({ repo_owner: destinationOwner, storage_provider: "github", updated_at: new Date().toISOString() })
      .eq("project_id", data.projectId).eq("user_id", context.userId);
    if (updateError) {
      throw new Error("GitHub transferred the repository to " + newRepository + ", but DevStudio could not update its saved repository link. Contact support with project ID " + data.projectId + ".");
    }
    return {
      repository: newRepository,
      url: "https://github.com/" + newRepository,
      destinationOwner,
      branch: link.active_branch || link.default_branch || "main",
      preservedHistory: true as const,
    };
  });
