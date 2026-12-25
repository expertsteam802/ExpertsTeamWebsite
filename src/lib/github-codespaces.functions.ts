/* eslint-disable @typescript-eslint/no-explicit-any */
import { createServerFn } from "@tanstack/react-start";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { assertPluginConnectionAllowed } from "@/lib/plugin-access-policy.server";
import { assertProjectOwnership } from "@/lib/agent-project-access.server";
import { isInternalRuntimeProjectPath, isSensitiveProjectPath } from "@/lib/agent-project-paths";
import { getGitHubAccessToken } from "@/lib/github-token.server";
import { deriveCodespaceTerminalToken } from "@/lib/github-codespaces-secrets.server";
import { DEVSTUDIO_CODESPACES_TERMINAL_PORT } from "@/lib/github-codespaces-config";
import { buildExpertsCliInstructions } from "@/lib/daytona-terminal.server";
import { createDevStudioCodespaceDevcontainerConfig, createDevStudioCodespaceExpertAgentStartupScript } from "@/lib/github-codespaces-config";

type CodespaceApiResponse = {
  name?: string;
  state?: string;
  web_url?: string;
  machine?: { name?: string } | null;
  repository?: { full_name?: string } | null;
};

function codespaceWebUrl(name: string, value?: string): string {
  if (value) {
    try {
      const url = new URL(value);
      if (url.protocol === "https:" && (["github.com", "codespaces.new"].includes(url.hostname) || url.hostname.endsWith(".github.dev"))) return url.origin + url.pathname;
    } catch { /* fall through to the canonical GitHub Codespaces URL */ }
  }
  return "https://github.com/codespaces/" + encodeURIComponent(name);
}

async function githubCodespacesRequest<T>(
  token: string,
  path: string,
  method = "GET",
  body?: Record<string, unknown>,
): Promise<T> {
  const response = await fetch("https://api.github.com" + path, {
    method,
    headers: {
      Authorization: "Bearer " + token,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2026-03-10",
      "User-Agent": "ExpertsTeam-DevStudio-Codespaces",
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) {
    if (response.status === 401) throw new Error("Your GitHub authorization expired. Reconnect GitHub and try again.");
    if (response.status === 403) throw new Error("GitHub denied this operation. Grant repository Contents read/write and Codespaces read/write permissions, or reauthorize the OAuth connection with the codespace scope. Check that Codespaces billing is enabled.");
    if (response.status === 404) throw new Error("GitHub could not access the linked repository or Codespace. Check repository access and organization Codespaces policies.");
    if (response.status === 422) {
      const detail = await response.json().catch(() => ({})) as { message?: string };
      throw new Error("HTTP 422: GitHub could not create this Codespace. Check your included hours, spending limit, organization policy and selected branch. " + (detail.message || ""));
    }
    throw new Error("GitHub Codespaces request failed (HTTP " + response.status + "). Try again.");
  }
  if (response.status === 204) return {} as T;
  const responseText = await response.text();
  if (!responseText.trim()) return {} as T;
  try { return JSON.parse(responseText) as T; }
  catch { throw new Error("GitHub returned an unreadable Codespaces response."); }
}



async function ensureCodespaceAgentInstructions(token: string, owner: string, repo: string, branch: string) {
  const prefix = "/repos/" + encodeURIComponent(owner) + "/" + encodeURIComponent(repo);
  let existingFile: { sha?: string; content?: string } | null = null;
  try {
    existingFile = await githubCodespacesRequest<{ sha?: string; content?: string }>(
      token, prefix + "/contents/AGENTS.md?ref=" + encodeURIComponent(branch),
    );
  } catch (error) {
    if (!(error instanceof Error) || !error.message.startsWith("GitHub could not access the linked repository or Codespace.")) throw error;
  }
  const existing = existingFile?.content
    ? Buffer.from(existingFile.content.replace(/\s/g, ""), "base64").toString("utf8")
    : "";
  const managed = buildExpertsCliInstructions({ "AGENTS.md": existing });
  if (managed === existing) return;
  await githubCodespacesRequest(
    token, prefix + "/contents/AGENTS.md", "PUT",
    {
      message: "chore(devstudio): add managed Expert Agent workspace instructions",
      content: Buffer.from(managed, "utf8").toString("base64"),
      branch,
      ...(existingFile?.sha ? { sha: existingFile.sha } : {}),
    },
  );
}

async function ensureCodespaceBranch(
  token: string,
  owner: string,
  repo: string,
  baseBranch: string,
  projectId: string,
): Promise<string> {
  const baseRef = await githubCodespacesRequest<{ object?: { sha?: string } }>(
    token,
    "/repos/" + encodeURIComponent(owner) + "/" + encodeURIComponent(repo) + "/git/ref/heads/" + encodeURIComponent(baseBranch),
  );
  if (!baseRef.object?.sha) throw new Error("Could not read the linked GitHub branch to prepare Codespaces.");
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const branchName = "devstudio/codespaces-" + projectId.slice(0, 8) + "-" + randomUUID().slice(0, 6);
    const configDirectory = ".devcontainer/" + branchName.split("/").at(-1);
    const configPath = configDirectory + "/devcontainer.json";
    const startupScriptPath = configDirectory + "/start-expert-agent.sh";
    const config = createDevStudioCodespaceDevcontainerConfig(projectId, startupScriptPath);
    const encodedConfig = Buffer.from(JSON.stringify(config, null, 2) + "\n", "utf8").toString("base64");
    const encodedStartupScript = Buffer.from(createDevStudioCodespaceExpertAgentStartupScript(repo, startupScriptPath), "utf8").toString("base64");
    try {
      await githubCodespacesRequest(token,
        "/repos/" + encodeURIComponent(owner) + "/" + encodeURIComponent(repo) + "/git/refs",
        "POST",
        { ref: "refs/heads/" + branchName, sha: baseRef.object.sha },
      );
    } catch (error) {
      if (error instanceof Error && error.message.includes("HTTP 422")) continue;
      throw error;
    }
    try {
      await githubCodespacesRequest(token,
        "/repos/" + encodeURIComponent(owner) + "/" + encodeURIComponent(repo) + "/contents/" + configPath,
        "PUT",
        {
          message: "chore(devstudio): prepare headless Expert Agent Codespaces runtime",
          content: encodedConfig,
          branch: branchName,
        },
      );
      await githubCodespacesRequest(token,
        "/repos/" + encodeURIComponent(owner) + "/" + encodeURIComponent(repo) + "/contents/" + startupScriptPath,
        "PUT",
        {
          message: "chore(devstudio): add private Expert Agent runtime bootstrap",
          content: encodedStartupScript,
          branch: branchName,
        },
      );
      await ensureCodespaceAgentInstructions(token, owner, repo, branchName);
      return branchName;
    } catch (error) {
      await githubCodespacesRequest(token,
        "/repos/" + encodeURIComponent(owner) + "/" + encodeURIComponent(repo) + "/git/refs/heads/" + encodeURIComponent(branchName),
        "DELETE",
      ).catch(() => undefined);
      throw error;
    }
  }
  throw new Error("Could not allocate a unique DevStudio Codespaces branch. Try again.");
}

async function getCodespaceRow(userId: string, projectId: string) {
  const { data, error } = await (supabaseAdmin as any).from("user_devstudio_codespaces")
    .select("project_id,user_id,codespace_name,repo_full_name,branch_name,web_url,state,machine_type,idle_timeout_minutes,retention_period_minutes,created_at,updated_at,codespace_access_token_ciphertext,kilo_runtime_version")
    .eq("user_id", userId).eq("project_id", projectId).maybeSingle();
  if (error) throw new Error("Could not load this project's Codespaces session.");
  return data as {
    project_id: string; user_id: string; codespace_name: string; repo_full_name: string;
    branch_name: string; web_url: string; state: string; machine_type: string | null;
    idle_timeout_minutes: number; retention_period_minutes: number; created_at: string; updated_at: string;
    codespace_access_token_ciphertext: string | null; kilo_runtime_version: number;
  } | null;
}

export const getGitHubCodespaceInfo = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({ projectId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const ownerUserId = await assertProjectOwnership(context.supabase, data.projectId, context.userId);
    if (ownerUserId !== context.userId) throw new Error("Only the project owner can use their GitHub Codespaces allowance.");
    const [{ data: repo, error: repoError }, codespace] = await Promise.all([
      (supabaseAdmin as any).from("project_repos")
        .select("repo_owner,repo_name,default_branch,active_branch,last_synced_file_revision")
        .eq("project_id", data.projectId).eq("user_id", context.userId).maybeSingle(),
      getCodespaceRow(context.userId, data.projectId),
    ]);
    if (repoError) throw new Error("Could not load the linked GitHub repository.");
    let liveCodespaceState = codespace?.state ?? null;
    if (codespace) {
      try {
        const token = await getGitHubAccessToken(context.userId);
        const live = await githubCodespacesRequest<CodespaceApiResponse>(
          token, "/user/codespaces/" + encodeURIComponent(codespace.codespace_name),
        );
        if (live.state) {
          liveCodespaceState = live.state;
          if (live.state !== codespace.state) {
            await (supabaseAdmin as any).from("user_devstudio_codespaces")
              .update({ state: live.state, updated_at: new Date().toISOString() })
              .eq("project_id", data.projectId).eq("user_id", context.userId);
          }
        }
      } catch (error) {
        console.warn("[DevStudio] Could not refresh live Codespaces state:", error instanceof Error ? error.message : String(error));
      }
    }
    return {
      repository: repo ? {
        fullName: repo.repo_owner + "/" + repo.repo_name,
        branch: repo.active_branch || repo.default_branch || "main",
        last_synced_file_revision: repo.last_synced_file_revision,
      } : null,
      codespace: codespace ? {
        codespace_name: codespace.codespace_name,
        repo_full_name: codespace.repo_full_name,
        branch_name: codespace.branch_name,
        web_url: codespace.web_url,
        state: liveCodespaceState || codespace.state,
        machine_type: codespace.machine_type,
        idle_timeout_minutes: codespace.idle_timeout_minutes,
        retention_period_minutes: codespace.retention_period_minutes,
        created_at: codespace.created_at,
        updated_at: codespace.updated_at,
        runtime_version: codespace.kilo_runtime_version,
        runtime_bootstrap_ready: codespace.kilo_runtime_version >= 3 && Boolean(codespace.codespace_access_token_ciphertext),
      } : null,
    };
  });

export const prepareGitHubCodespaceBranch = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({ projectId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    await assertPluginConnectionAllowed("github", context.userId);
    const ownerUserId = await assertProjectOwnership(context.supabase, data.projectId, context.userId);
    if (ownerUserId !== context.userId) throw new Error("Only the project owner can prepare a Codespaces branch.");
    const existingCodespace = await getCodespaceRow(context.userId, data.projectId);
    if (existingCodespace && existingCodespace.kilo_runtime_version >= 3) {
      throw new Error("This project already has an headless Expert Agent Codespace. Open it or resume it instead of creating another one.");
    }
    const token = await getGitHubAccessToken(context.userId);
    const { data: repo, error } = await (supabaseAdmin as any).from("project_repos")
      .select("repo_owner,repo_name,default_branch,active_branch,last_synced_sha,last_synced_file_revision")
      .eq("project_id", data.projectId).eq("user_id", context.userId).maybeSingle();
    if (error) throw new Error("Could not load the linked GitHub repository.");
    if (!repo) throw new Error("Link a GitHub repository to this project before launching Codespaces.");
    await githubCodespacesRequest<unknown>(token,
      "/repos/" + encodeURIComponent(repo.repo_owner) + "/" + encodeURIComponent(repo.repo_name) + "/codespaces?per_page=1");
    const activeBranch = String(existingCodespace?.branch_name || repo.active_branch || "");
    const branchPattern = new RegExp("^devstudio/codespaces-" + data.projectId.slice(0, 8) + "-[a-f0-9]{6}$");
    if (!existingCodespace && branchPattern.test(activeBranch)) {
      try {
        const configDirectory = ".devcontainer/" + activeBranch.split("/").at(-1);
        const [existingConfig, existingScript] = await Promise.all([
          githubCodespacesRequest<{ content?: string }>(
            token,
            "/repos/" + encodeURIComponent(repo.repo_owner) + "/" + encodeURIComponent(repo.repo_name) +
              "/contents/" + configDirectory + "/devcontainer.json?ref=" + encodeURIComponent(activeBranch),
          ),
          githubCodespacesRequest<{ content?: string }>(
            token,
            "/repos/" + encodeURIComponent(repo.repo_owner) + "/" + encodeURIComponent(repo.repo_name) +
              "/contents/" + configDirectory + "/start-expert-agent.sh?ref=" + encodeURIComponent(activeBranch),
          ),
        ]);
        const decodedConfig = Buffer.from((existingConfig.content || "").replace(/\s/g, ""), "base64").toString("utf8");
        const decodedScript = Buffer.from((existingScript.content || "").replace(/\s/g, ""), "base64").toString("utf8");
        if (decodedConfig.includes('"name": "DevStudio Headless Expert Agent Runtime"') && decodedScript.includes("/api/devstudio/codespaces/bootstrap")) {
          await ensureCodespaceAgentInstructions(token, repo.repo_owner, repo.repo_name, activeBranch);
          return { branchName: activeBranch, reused: true, upgradeExisting: false, preserveExistingWorkspace: false };
        }
      } catch (error) {
        if (!(error instanceof Error) || !error.message.startsWith("GitHub could not access the linked repository or Codespace.")) throw error;
      }
    }
    const baseBranch = existingCodespace?.branch_name || String(repo.active_branch || repo.default_branch || "main");
    let preserveExistingWorkspace = false;
    if (existingCodespace) {
      const [baseRef, projectRevisionResult] = await Promise.all([
        githubCodespacesRequest<{ object?: { sha?: string } }>(
          token,
          "/repos/" + encodeURIComponent(repo.repo_owner) + "/" + encodeURIComponent(repo.repo_name) +
            "/git/ref/heads/" + encodeURIComponent(baseBranch),
        ),
        supabaseAdmin.from("agent_projects").select("file_revision").eq("id", data.projectId).eq("user_id", context.userId).maybeSingle(),
      ]);
      if (projectRevisionResult.error || !projectRevisionResult.data) throw new Error("Could not compare DevStudio and Codespaces revisions before upgrading.");
      const remoteChanged = !repo.last_synced_sha || baseRef.object?.sha !== repo.last_synced_sha;
      const localChanged = projectRevisionResult.data.file_revision !== repo.last_synced_file_revision;
      if (remoteChanged && localChanged) {
        throw new Error("Your old Codespace branch and DevStudio both contain changes that have not been synced to each other. I won't overwrite either workspace. Sync or recover one side before upgrading the Expert Agent runtime.");
      }
      preserveExistingWorkspace = remoteChanged;
    }
    const branchName = await ensureCodespaceBranch(token, repo.repo_owner, repo.repo_name, baseBranch, data.projectId);
    return { branchName, reused: false, upgradeExisting: Boolean(existingCodespace), preserveExistingWorkspace };
  });

export const discardGitHubCodespaceBranch = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({
    projectId: z.string().uuid(),
    branchName: z.string().regex(new RegExp("^devstudio/codespaces-[a-f0-9]{8}-[a-f0-9]{6}$")),
  }).parse(input))
  .handler(async ({ data, context }) => {
    const ownerUserId = await assertProjectOwnership(context.supabase, data.projectId, context.userId);
    if (ownerUserId !== context.userId) throw new Error("Only the project owner can remove a temporary Codespaces branch.");
    if (!data.branchName.startsWith("devstudio/codespaces-" + data.projectId.slice(0, 8) + "-")) {
      throw new Error("This branch does not belong to the current DevStudio project.");
    }
    const token = await getGitHubAccessToken(context.userId);
    const { data: repo, error } = await (supabaseAdmin as any).from("project_repos")
      .select("repo_owner,repo_name")
      .eq("project_id", data.projectId).eq("user_id", context.userId).maybeSingle();
    if (error || !repo) throw new Error("Could not load the linked GitHub repository to clean up the temporary branch.");
    try {
      await githubCodespacesRequest(token,
        "/repos/" + encodeURIComponent(repo.repo_owner) + "/" + encodeURIComponent(repo.repo_name) + "/git/refs/heads/" + encodeURIComponent(data.branchName),
        "DELETE",
      );
    } catch (error) {
      if (!(error instanceof Error) || !error.message.startsWith("GitHub could not access the linked repository or Codespace.")) throw error;
    }
    return { deleted: true };
  });

export const createGitHubCodespace = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({
    projectId: z.string().uuid(),
    branchName: z.string().regex(new RegExp("^devstudio/codespaces-[a-f0-9]{8}-[a-f0-9]{6}$")).optional(),
  }).parse(input))
  .handler(async ({ data, context }) => {
    await assertPluginConnectionAllowed("github", context.userId);
    const ownerUserId = await assertProjectOwnership(context.supabase, data.projectId, context.userId);
    if (ownerUserId !== context.userId) throw new Error("Only the project owner can create a Codespace for this project.");
    const token = await getGitHubAccessToken(context.userId);
    const [{ data: repo, error: repoError }, { data: project, error: projectError }] = await Promise.all([
      (supabaseAdmin as any).from("project_repos")
        .select("repo_owner,repo_name,default_branch,active_branch")
        .eq("project_id", data.projectId).eq("user_id", context.userId).maybeSingle(),
      (supabaseAdmin as any).from("agent_projects").select("name").eq("id", data.projectId).eq("user_id", context.userId).maybeSingle(),
    ]);
    if (repoError || projectError) throw new Error("Could not load the linked project repository.");
    if (!repo) throw new Error("Link a GitHub repository to this project before launching Codespaces.");
    const fullName = repo.repo_owner + "/" + repo.repo_name;
    const existing = await getCodespaceRow(context.userId, data.projectId);
    const branch = String(data.branchName || existing?.branch_name || repo.active_branch || repo.default_branch || "main");
    const branchPattern = new RegExp("^devstudio/codespaces-" + data.projectId.slice(0, 8) + "-[a-f0-9]{6}$");
    if (data.branchName && !branchPattern.test(branch)) throw new Error("This Codespaces branch does not belong to the current DevStudio project.");
    const legacyUpgrade = Boolean(existing && existing.kilo_runtime_version < 3 && branch !== existing.branch_name);
    const instructionBranch = existing && !legacyUpgrade ? existing.branch_name : branch;
    if (branchPattern.test(instructionBranch)) {
      await ensureCodespaceAgentInstructions(token, repo.repo_owner, repo.repo_name, instructionBranch);
    }
    if (existing && !legacyUpgrade) {
      let current: CodespaceApiResponse | null = null;
      try {
        current = await githubCodespacesRequest<CodespaceApiResponse>(
          token, "/user/codespaces/" + encodeURIComponent(existing.codespace_name),
        );
      } catch (error) {
        if (!(error instanceof Error) || !error.message.startsWith("GitHub could not access the linked repository or Codespace.")) throw error;
        await (supabaseAdmin as any).from("user_devstudio_codespaces").delete()
          .eq("project_id", data.projectId).eq("user_id", context.userId);
      }
      if (current) {
      const state = String(current.state || existing.state);
      if (state === "Shutdown" || state === "Stopped") {
        const restarted = await githubCodespacesRequest<CodespaceApiResponse>(
          token, "/user/codespaces/" + encodeURIComponent(existing.codespace_name) + "/start", "POST",
        );
        const nextState = String(restarted.state || "Starting");
        await (supabaseAdmin as any).from("user_devstudio_codespaces").update({ state: nextState, codespace_access_token_ciphertext: null, kilo_runtime_version: 2, updated_at: new Date().toISOString() })
          .eq("project_id", data.projectId).eq("user_id", context.userId);
        return { codespaceName: existing.codespace_name, webUrl: codespaceWebUrl(existing.codespace_name, current.web_url || existing.web_url), state: nextState, reused: true, upgraded: false, previousStopped: false };
      }
      if ((state === "Available" && !existing.codespace_access_token_ciphertext) || state === "ShuttingDown") {
        // A previous recovery attempt may still be shutting the VM down. Do not
        // issue another stop request; resume polling the same shutdown transition.
        if (state === "Available") {
          await githubCodespacesRequest(token, "/user/codespaces/" + encodeURIComponent(existing.codespace_name) + "/stop", "POST");
        }
        let stopped = false;
        let lastShutdownState = state === "ShuttingDown" ? "ShuttingDown" : "Stopping";
        for (let attempt = 0; attempt < 60; attempt += 1) {
          await new Promise((resolve) => setTimeout(resolve, 1500));
          const refreshed = await githubCodespacesRequest<CodespaceApiResponse>(
            token, "/user/codespaces/" + encodeURIComponent(existing.codespace_name),
          );
          lastShutdownState = String(refreshed.state || lastShutdownState);
          await (supabaseAdmin as any).from("user_devstudio_codespaces")
            .update({ state: lastShutdownState, updated_at: new Date().toISOString() })
            .eq("project_id", data.projectId).eq("user_id", context.userId);
          if (lastShutdownState === "Shutdown" || lastShutdownState === "Stopped") {
            stopped = true;
            break;
          }
        }
        if (!stopped) {
          throw new Error("GitHub is taking longer than expected to stop this Codespace (" + lastShutdownState + "). Your project files are safe. Wait briefly and retry; DevStudio will continue the same recovery instead of starting another restart.");
        }
        const restarted = await githubCodespacesRequest<CodespaceApiResponse>(
          token, "/user/codespaces/" + encodeURIComponent(existing.codespace_name) + "/start", "POST",
        );
        const nextState = String(restarted.state || "Starting");
        await (supabaseAdmin as any).from("user_devstudio_codespaces").update({ state: nextState, codespace_access_token_ciphertext: null, kilo_runtime_version: 2, updated_at: new Date().toISOString() })
          .eq("project_id", data.projectId).eq("user_id", context.userId);
        return { codespaceName: existing.codespace_name, webUrl: codespaceWebUrl(existing.codespace_name, current.web_url || existing.web_url), state: nextState, reused: true, upgraded: false, previousStopped: false };
      }
      if (["Available", "Starting", "Queued", "Provisioning", "ShuttingDown"].includes(state)) {
        await (supabaseAdmin as any).from("user_devstudio_codespaces").update({ state, updated_at: new Date().toISOString() })
          .eq("project_id", data.projectId).eq("user_id", context.userId);
        return { codespaceName: existing.codespace_name, webUrl: codespaceWebUrl(existing.codespace_name, current.web_url || existing.web_url), state, reused: true, upgraded: false, previousStopped: false };
      }
      await githubCodespacesRequest(token, "/user/codespaces/" + encodeURIComponent(existing.codespace_name), "DELETE").catch(() => undefined);
      await (supabaseAdmin as any).from("user_devstudio_codespaces").delete()
        .eq("project_id", data.projectId).eq("user_id", context.userId);
      }
    }
    if (!branchPattern.test(branch)) {
      throw new Error("Prepare and sync a dedicated DevStudio Codespaces branch before creating the Codespace.");
    }
    const created = await githubCodespacesRequest<CodespaceApiResponse>(
      token,
      "/repos/" + encodeURIComponent(repo.repo_owner) + "/" + encodeURIComponent(repo.repo_name) + "/codespaces",
      "POST",
      {
        ref: branch,
        devcontainer_path: ".devcontainer/" + branch.split("/").at(-1) + "/devcontainer.json",
        display_name: "DevStudio · " + String(project?.name || repo.repo_name).slice(0, 48),
        idle_timeout_minutes: 30,
        retention_period_minutes: 10080,
      },
    );
    if (!created.name) throw new Error("GitHub accepted the Codespace request but did not return a Codespace name.");
    const webUrl = codespaceWebUrl(created.name, created.web_url);
    const record = {
      project_id: data.projectId,
      user_id: context.userId,
      codespace_name: created.name,
      repo_full_name: fullName,
      branch_name: branch,
      web_url: webUrl,
      state: String(created.state || "Queued"),
      machine_type: created.machine?.name || null,
      idle_timeout_minutes: 30,
      retention_period_minutes: 10080,
      codespace_access_token_ciphertext: null,
      kilo_runtime_version: 2,
      updated_at: new Date().toISOString(),
    };
    const { error: saveError } = await (supabaseAdmin as any).from("user_devstudio_codespaces").upsert(record, { onConflict: "project_id" });
    if (saveError) {
      await githubCodespacesRequest(token, "/user/codespaces/" + encodeURIComponent(created.name), "DELETE").catch(() => undefined);
      throw new Error("Codespace was created, but its session record could not be saved. Try launching again.");
    }
    let previousStopped = false;
    if (legacyUpgrade && existing) {
      try {
        const previous = await githubCodespacesRequest<CodespaceApiResponse>(
          token,
          "/user/codespaces/" + encodeURIComponent(existing.codespace_name),
        );
        if (previous.state === "Shutdown" || previous.state === "Stopped") {
          previousStopped = true;
        } else {
          await githubCodespacesRequest(token, "/user/codespaces/" + encodeURIComponent(existing.codespace_name) + "/stop", "POST");
          previousStopped = true;
        }
      } catch (error) {
        console.warn("[DevStudio] Could not stop the previous Codespace after upgrade:", error);
      }
    }
    const { error: activeBranchError } = await (supabaseAdmin as any).from("project_repos")
      .update({ active_branch: branch, updated_at: new Date().toISOString() })
      .eq("project_id", data.projectId).eq("user_id", context.userId);
    if (activeBranchError) console.warn("[DevStudio] Could not update active Codespaces branch metadata:", activeBranchError);
    return { codespaceName: created.name, webUrl, state: record.state, reused: false, upgraded: legacyUpgrade, previousStopped };
  });

export const stopGitHubCodespace = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({ projectId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const ownerUserId = await assertProjectOwnership(context.supabase, data.projectId, context.userId);
    if (ownerUserId !== context.userId) throw new Error("Only the project owner can stop this Codespace.");
    const codespace = await getCodespaceRow(context.userId, data.projectId);
    if (!codespace) return { stopped: false };
    const token = await getGitHubAccessToken(context.userId);
    let current: CodespaceApiResponse;
    try {
      current = await githubCodespacesRequest<CodespaceApiResponse>(
        token, "/user/codespaces/" + encodeURIComponent(codespace.codespace_name),
      );
    } catch (error) {
      if (!(error instanceof Error) || !error.message.startsWith("GitHub could not access the linked repository or Codespace.")) throw error;
      await (supabaseAdmin as any).from("user_devstudio_codespaces").delete()
        .eq("project_id", data.projectId).eq("user_id", context.userId);
      return { stopped: false };
    }
    if (["Shutdown", "Stopped", "Deleted"].includes(String(current.state || codespace.state))) {
      await (supabaseAdmin as any).from("user_devstudio_codespaces").update({ state: String(current.state || "Shutdown"), codespace_access_token_ciphertext: null, kilo_runtime_version: 2, updated_at: new Date().toISOString() })
        .eq("project_id", data.projectId).eq("user_id", context.userId);
      return { stopped: false };
    }
    await githubCodespacesRequest(token, "/user/codespaces/" + encodeURIComponent(codespace.codespace_name) + "/stop", "POST");
    await (supabaseAdmin as any).from("user_devstudio_codespaces").update({ state: "Shutdown", codespace_access_token_ciphertext: null, kilo_runtime_version: 2, updated_at: new Date().toISOString() })
      .eq("project_id", data.projectId).eq("user_id", context.userId);
    return { stopped: true };
  });

export const deleteGitHubCodespace = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({ projectId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const ownerUserId = await assertProjectOwnership(context.supabase, data.projectId, context.userId);
    if (ownerUserId !== context.userId) throw new Error("Only the project owner can delete this Codespace.");
    const codespace = await getCodespaceRow(context.userId, data.projectId);
    if (!codespace) return { deleted: false };
    const token = await getGitHubAccessToken(context.userId);
    try {
      await githubCodespacesRequest(token, "/user/codespaces/" + encodeURIComponent(codespace.codespace_name), "DELETE");
    } catch (error) {
      if (!(error instanceof Error) || !error.message.startsWith("GitHub could not access the linked repository or Codespace.")) throw error;
    }
    const { error } = await (supabaseAdmin as any).from("user_devstudio_codespaces").delete()
      .eq("project_id", data.projectId).eq("user_id", context.userId);
    if (error) throw new Error("Codespace was deleted in GitHub, but DevStudio could not clear its session record.");
    return { deleted: true };
  });

export async function deleteGitHubCodespaceForProject(userId: string, projectId: string): Promise<boolean> {
  const codespace = await getCodespaceRow(userId, projectId);
  if (!codespace) return false;
  const token = await getGitHubAccessToken(userId);
  try {
    await githubCodespacesRequest(token, "/user/codespaces/" + encodeURIComponent(codespace.codespace_name), "DELETE");
  } catch (error) {
    if (!(error instanceof Error) || !error.message.startsWith("GitHub could not access the linked repository or Codespace.")) throw error;
  }
  const { error } = await (supabaseAdmin as any).from("user_devstudio_codespaces").delete()
    .eq("project_id", projectId).eq("user_id", userId);
  if (error) throw new Error("GitHub deleted the Codespace, but DevStudio could not clear its session record.");
  return true;
}


export async function startGitHubCodespaceTerminalForProject(userId: string, projectId: string) {
  await assertPluginConnectionAllowed("github", userId);
  const ownerUserId = await assertProjectOwnership(supabaseAdmin, projectId, userId);
  if (ownerUserId !== userId) throw new Error("Only the project owner can use this Codespaces terminal.");
  const codespace = await getCodespaceRow(userId, projectId);
  if (!codespace || codespace.kilo_runtime_version < 3) {
    throw new Error("Prepare the headless Expert Agent Codespace before opening its terminal.");
  }
  const token = await getGitHubAccessToken(userId);
  const live = await githubCodespacesRequest<CodespaceApiResponse>(
    token, "/user/codespaces/" + encodeURIComponent(codespace.codespace_name),
  );
  let state = String(live.state || codespace.state);
  if (state === "Shutdown" || state === "Stopped") {
    const started = await githubCodespacesRequest<CodespaceApiResponse>(
      token, "/user/codespaces/" + encodeURIComponent(codespace.codespace_name) + "/start", "POST",
    );
    state = String(started.state || "Starting");
    await (supabaseAdmin as any).from("user_devstudio_codespaces")
      .update({ state, codespace_access_token_ciphertext: null, kilo_runtime_version: 2, updated_at: new Date().toISOString() })
      .eq("project_id", projectId).eq("user_id", userId);
  }
  if (state !== "Available") {
    throw new Error("GitHub is still starting your Codespace (" + state + "). Wait a moment and retry the terminal connection.");
  }
  if (!codespace.codespace_access_token_ciphertext) {
    throw new Error("The headless Expert Agent runtime is still booting. Wait a moment and retry; your project files are safe.");
  }
  const repoName = codespace.repo_full_name.split("/").at(-1) || "";
  if (!/^[a-zA-Z0-9._-]{1,100}$/.test(repoName)) throw new Error("The linked GitHub repository name is invalid.");
  const terminalOrigin = "https://" + codespace.codespace_name.toLowerCase() + "-" + DEVSTUDIO_CODESPACES_TERMINAL_PORT + ".app.github.dev";
  let bridgeReady = false;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      const health = await fetch(terminalOrigin + "/health", { cache: "no-store", signal: AbortSignal.timeout(1200) });
      if (health.ok && (await health.text()).trim() === "ok") { bridgeReady = true; break; }
    } catch { /* Codespaces port forwarding may need a few seconds after the VM becomes available. */ }
    if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, 700));
  }
  if (!bridgeReady) throw new Error("The Codespaces VM is available, but the authenticated DevStudio terminal bridge is still starting. Retry the connection in a moment.");
  const url = new URL("/terminal", terminalOrigin);
  return {
    sandboxName: "codespaces:" + codespace.codespace_name,
    url: url.toString().replace(/^https:/, "wss:"),
    token: deriveCodespaceTerminalToken(projectId, codespace.codespace_name, userId),
    toolkitStatus: "skipped" as const,
    cli: "opencode" as const,
    provider: "codespaces" as const,
    accountId: "github" as const,
  };
}


function safeCodespaceProjectPath(filePath: string) {
  return Boolean(
    filePath && filePath.length <= 500 && !filePath.startsWith("/") && !filePath.includes("\\") &&
    !filePath.split("/").some((part) => !part || part === "." || part === "..") &&
    !isSensitiveProjectPath(filePath) && !isInternalRuntimeProjectPath(filePath) &&
    !filePath.startsWith(".git/") &&
    !filePath.split("/").some((part) => ["node_modules", "dist", "build", ".next", ".turbo", ".ssh", ".venv", "venv"].includes(part))
  );
}

async function codespaceRepositoryContext(userId: string, projectId: string) {
  const ownerUserId = await assertProjectOwnership(supabaseAdmin, projectId, userId);
  if (ownerUserId !== userId) throw new Error("Only the project owner can sync this Codespaces workspace.");
  const codespace = await getCodespaceRow(userId, projectId);
  if (!codespace || codespace.kilo_runtime_version < 3) throw new Error("The headless Expert Agent Codespace is not ready.");
  const token = await getGitHubAccessToken(userId);
  const [owner, repo] = codespace.repo_full_name.split("/");
  if (!owner || !repo || !/^[a-zA-Z0-9._-]{1,100}$/.test(repo)) throw new Error("The linked GitHub repository identity is invalid.");
  const prefix = "/repos/" + encodeURIComponent(owner) + "/" + encodeURIComponent(repo);
  const ref = await githubCodespacesRequest<{ object?: { sha?: string } }>(
    token, prefix + "/git/ref/heads/" + encodeURIComponent(codespace.branch_name),
  );
  if (!ref.object?.sha) throw new Error("Could not read the Codespaces Git branch.");
  return { token, prefix, branch: codespace.branch_name, baseSha: ref.object.sha, codespaceName: codespace.codespace_name, state: codespace.state, runtimeVersion: codespace.kilo_runtime_version };
}

export async function writeGitHubCodespaceProjectFiles(
  userId: string,
  projectId: string,
  files: Record<string, string>,
  deletePaths: string[] = [],
) {
  const entries = Object.entries(files);
  if (entries.length > 500 || deletePaths.length > 500 || entries.reduce((sum, [, value]) => sum + Buffer.byteLength(value, "utf8"), 0) > 12 * 1024 * 1024) {
    throw new Error("The Codespaces file sync exceeds the 12 MiB session limit.");
  }
  if (entries.some(([filePath]) => !safeCodespaceProjectPath(filePath)) || deletePaths.some((filePath) => !safeCodespaceProjectPath(filePath))) {
    throw new Error("The project contains a file path that cannot be synchronized to Codespaces.");
  }
  const context = await codespaceRepositoryContext(userId, projectId);
  const treeEntries: Array<Record<string, unknown>> = [];
  for (let index = 0; index < entries.length; index += 6) {
    const batch = await Promise.all(entries.slice(index, index + 6).map(async ([filePath, content]) => {
      const blob = await githubCodespacesRequest<{ sha?: string }>(
        context.token, context.prefix + "/git/blobs", "POST",
        { content: Buffer.from(content, "utf8").toString("base64"), encoding: "base64" },
      );
      if (!blob.sha) throw new Error("GitHub did not return a source file blob for " + filePath + ".");
      return { path: filePath, mode: "100644", type: "blob", sha: blob.sha };
    }));
    treeEntries.push(...batch);
  }
  for (const filePath of deletePaths) treeEntries.push({ path: filePath, mode: "100644", type: "blob", sha: null });
  if (!treeEntries.length) return { syncedFiles: 0, changedFiles: 0, removedFiles: 0 };
  const tree = await githubCodespacesRequest<{ sha?: string }>(
    context.token, context.prefix + "/git/trees", "POST",
    { base_tree: context.baseSha, tree: treeEntries },
  );
  if (!tree.sha) throw new Error("GitHub did not create the Codespaces source tree.");
  const commit = await githubCodespacesRequest<{ sha?: string }>(
    context.token, context.prefix + "/git/commits", "POST",
    { message: "Sync DevStudio editor changes", tree: tree.sha, parents: [context.baseSha] },
  );
  if (!commit.sha) throw new Error("GitHub did not create the Codespaces sync commit.");
  await githubCodespacesRequest(
    context.token, context.prefix + "/git/refs/heads/" + encodeURIComponent(context.branch),
    "PATCH", { sha: commit.sha, force: false },
  );
  const { data: project } = await (supabaseAdmin as any).from("agent_projects")
    .select("file_revision").eq("id", projectId).eq("user_id", userId).maybeSingle();
  await (supabaseAdmin as any).from("project_repos")
    .update({
      last_synced_sha: commit.sha,
      last_synced_file_revision: project?.file_revision ?? null,
      active_branch: context.branch,
      updated_at: new Date().toISOString(),
    })
    .eq("project_id", projectId).eq("user_id", userId);
  let workspaceSync: "updated" | "deferred" | "offline" = "offline";
  if (context.state === "Available" && context.runtimeVersion >= 3) {
    const terminalOrigin = "https://" + context.codespaceName.toLowerCase() + "-" + DEVSTUDIO_CODESPACES_TERMINAL_PORT + ".app.github.dev";
    try {
      const response = await fetch(terminalOrigin + "/sync", {
        method: "POST",
        headers: { Authorization: "Bearer " + deriveCodespaceTerminalToken(projectId, context.codespaceName, userId) },
        cache: "no-store",
        signal: AbortSignal.timeout(9000),
      });
      if (response.ok) workspaceSync = "updated";
      else if (response.status === 409) workspaceSync = "deferred";
    } catch { /* The branch commit remains durable; the Codespace will pull it on the next CLI launch. */ }
  }
  return { syncedFiles: entries.length, changedFiles: entries.length, removedFiles: deletePaths.length, commit: commit.sha, workspaceSync };
}

export async function readGitHubCodespaceProjectFiles(userId: string, projectId: string) {
  const context = await codespaceRepositoryContext(userId, projectId);
  const remoteTree = await githubCodespacesRequest<{
    truncated?: boolean;
    tree: Array<{ path: string; type: string; sha: string; size?: number }>;
  }>(context.token, context.prefix + "/git/trees/" + encodeURIComponent(context.branch) + "?recursive=1");
  if (remoteTree.truncated) throw new Error("The Codespaces Git branch is too large to sync safely.");
  const sourceFiles = remoteTree.tree.filter((item) => item.type === "blob" && safeCodespaceProjectPath(item.path));
  if (sourceFiles.length > 400 || sourceFiles.some((file) => (file.size ?? 0) > 30_000_000) ||
      sourceFiles.reduce((sum, file) => sum + (file.size ?? 0), 0) > 38_000_000) {
    throw new Error("The Codespaces Git branch exceeds the safe file sync limits.");
  }
  const files: Record<string, string> = {};
  const binaryAssets: Array<{ filePath: string; buffer: Buffer; mimeType: string; sha256: string }> = [];
  const mimeByExtension: Record<string, string> = {
    png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp",
    svg: "image/svg+xml", ico: "image/x-icon", bmp: "image/bmp", avif: "image/avif",
    mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg", mp4: "video/mp4", webm: "video/webm",
    pdf: "application/pdf", zip: "application/zip", gz: "application/gzip", wasm: "application/wasm",
    woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf", otf: "font/otf",
  };
  let textBytes = 0;
  let binaryBytes = 0;
  for (let index = 0; index < sourceFiles.length; index += 8) {
    const batch = await Promise.all(sourceFiles.slice(index, index + 8).map(async (file) => {
      const blob = await githubCodespacesRequest<{ encoding?: string; content?: string }>(
        context.token, context.prefix + "/git/blobs/" + file.sha,
      );
      if (blob.encoding !== "base64" || typeof blob.content !== "string") return null;
      const bytes = Buffer.from(blob.content.replace(/\s/g, ""), "base64");
      const text = bytes.toString("utf8");
      const binary = bytes.includes(0) || !Buffer.from(text, "utf8").equals(bytes);
      return { path: file.path, bytes, text, binary };
    }));
    for (const item of batch) {
      if (!item) continue;
      if (item.binary) {
        binaryBytes += item.bytes.byteLength;
        if (binaryBytes > 30_000_000) throw new Error("The Codespaces binary file snapshot exceeds 30 MB.");
        const extension = item.path.split(".").at(-1)?.toLowerCase() ?? "";
        binaryAssets.push({
          filePath: item.path,
          buffer: item.bytes,
          mimeType: mimeByExtension[extension] ?? "application/octet-stream",
          sha256: createHash("sha256").update(item.bytes).digest("hex"),
        });
      } else {
        textBytes += item.bytes.byteLength;
        if (textBytes > 8_000_000) throw new Error("The Codespaces text file snapshot exceeds 8 MB.");
        files[item.path] = item.text;
      }
    }
  }
  return { files, binaryAssets };
}

export async function touchGitHubCodespaceTerminal(userId: string, projectId: string) {
  const ownerUserId = await assertProjectOwnership(supabaseAdmin, projectId, userId);
  if (ownerUserId !== userId) throw new Error("Only the project owner can use this Codespaces terminal.");
  const { error } = await (supabaseAdmin as any).from("user_devstudio_codespaces")
    .update({ updated_at: new Date().toISOString() })
    .eq("project_id", projectId).eq("user_id", userId);
  if (error) throw new Error("Could not refresh the Codespaces session activity.");
  return { touched: true };
}
