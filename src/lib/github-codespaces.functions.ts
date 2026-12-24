/* eslint-disable @typescript-eslint/no-explicit-any */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { assertPluginConnectionAllowed } from "@/lib/plugin-access-policy.server";
import { assertProjectOwnership } from "@/lib/agent-project-access.server";
import { getGitHubAccessToken } from "@/lib/github-token.server";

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
      if (url.protocol === "https:" && ["github.com", "github.dev", "codespaces.new"].includes(url.hostname)) return url.toString();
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
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "ExpertsTeam-DevStudio-Codespaces",
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(25000),
  });
  if (!response.ok) {
    if (response.status === 401) throw new Error("Your GitHub authorization expired. Reconnect GitHub and try again.");
    if (response.status === 403) throw new Error("GitHub denied Codespaces access. Reauthorize with the codespace permission, or grant your GitHub App Codespaces read/write access. Check that Codespaces billing is enabled.");
    if (response.status === 404) throw new Error("GitHub could not access the linked repository or Codespace. Check repository access and organization Codespaces policies.");
    if (response.status === 422) {
      const detail = await response.json().catch(() => ({})) as { message?: string };
      throw new Error("GitHub could not create this Codespace. Check your included hours, spending limit, organization policy and selected branch. " + (detail.message || ""));
    }
    throw new Error("GitHub Codespaces request failed (HTTP " + response.status + "). Try again.");
  }
  if (response.status === 204) return {} as T;
  const responseText = await response.text();
  if (!responseText.trim()) return {} as T;
  try { return JSON.parse(responseText) as T; }
  catch { throw new Error("GitHub returned an unreadable Codespaces response."); }
}

async function getCodespaceRow(userId: string, projectId: string) {
  const { data, error } = await (supabaseAdmin as any).from("user_devstudio_codespaces")
    .select("project_id,user_id,codespace_name,repo_full_name,branch_name,web_url,state,machine_type,idle_timeout_minutes,retention_period_minutes,created_at,updated_at")
    .eq("user_id", userId).eq("project_id", projectId).maybeSingle();
  if (error) throw new Error("Could not load this project's Codespaces session.");
  return data as {
    project_id: string; user_id: string; codespace_name: string; repo_full_name: string;
    branch_name: string; web_url: string; state: string; machine_type: string | null;
    idle_timeout_minutes: number; retention_period_minutes: number; created_at: string; updated_at: string;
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
        .select("repo_owner,repo_name,default_branch,active_branch")
        .eq("project_id", data.projectId).eq("user_id", context.userId).maybeSingle(),
      getCodespaceRow(context.userId, data.projectId),
    ]);
    if (repoError) throw new Error("Could not load the linked GitHub repository.");
    return {
      repository: repo ? {
        fullName: repo.repo_owner + "/" + repo.repo_name,
        branch: repo.active_branch || repo.default_branch || "main",
      } : null,
      codespace,
    };
  });

export const createGitHubCodespace = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({ projectId: z.string().uuid() }).parse(input))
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
    const branch = String(repo.active_branch || repo.default_branch || "main");
    const existing = await getCodespaceRow(context.userId, data.projectId);
    if (existing) {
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
        await (supabaseAdmin as any).from("user_devstudio_codespaces").update({ state: nextState, updated_at: new Date().toISOString() })
          .eq("project_id", data.projectId).eq("user_id", context.userId);
        return { codespaceName: existing.codespace_name, webUrl: codespaceWebUrl(existing.codespace_name, current.web_url || existing.web_url), state: nextState, reused: true };
      }
      if (["Available", "Starting", "Queued", "Provisioning", "ShuttingDown"].includes(state)) {
        await (supabaseAdmin as any).from("user_devstudio_codespaces").update({ state, updated_at: new Date().toISOString() })
          .eq("project_id", data.projectId).eq("user_id", context.userId);
        return { codespaceName: existing.codespace_name, webUrl: codespaceWebUrl(existing.codespace_name, current.web_url || existing.web_url), state, reused: true };
      }
      await (supabaseAdmin as any).from("user_devstudio_codespaces").delete()
        .eq("project_id", data.projectId).eq("user_id", context.userId);
      }
    }
    const created = await githubCodespacesRequest<CodespaceApiResponse>(
      token,
      "/repos/" + encodeURIComponent(repo.repo_owner) + "/" + encodeURIComponent(repo.repo_name) + "/codespaces",
      "POST",
      {
        ref: branch,
        display_name: "DevStudio · " + String(project?.name || repo.repo_name).slice(0, 48),
        idle_timeout_minutes: 30,
        retention_period_minutes: 43200,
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
      retention_period_minutes: 43200,
      updated_at: new Date().toISOString(),
    };
    const { error: saveError } = await (supabaseAdmin as any).from("user_devstudio_codespaces").upsert(record, { onConflict: "project_id" });
    if (saveError) {
      await githubCodespacesRequest(token, "/user/codespaces/" + encodeURIComponent(created.name), "DELETE").catch(() => undefined);
      throw new Error("Codespace was created, but its session record could not be saved. Try launching again.");
    }
    return { codespaceName: created.name, webUrl, state: record.state, reused: false };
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
    await githubCodespacesRequest(token, "/user/codespaces/" + encodeURIComponent(codespace.codespace_name) + "/stop", "POST");
    await (supabaseAdmin as any).from("user_devstudio_codespaces").update({ state: "Shutdown", updated_at: new Date().toISOString() })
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
    await githubCodespacesRequest(token, "/user/codespaces/" + encodeURIComponent(codespace.codespace_name), "DELETE");
    const { error } = await (supabaseAdmin as any).from("user_devstudio_codespaces").delete()
      .eq("project_id", data.projectId).eq("user_id", context.userId);
    if (error) throw new Error("Codespace was deleted in GitHub, but DevStudio could not clear its session record.");
    return { deleted: true };
  });

export async function deleteGitHubCodespaceForProject(userId: string, projectId: string): Promise<boolean> {
  const codespace = await getCodespaceRow(userId, projectId);
  if (!codespace) return false;
  const token = await getGitHubAccessToken(userId);
  await githubCodespacesRequest(token, "/user/codespaces/" + encodeURIComponent(codespace.codespace_name), "DELETE");
  const { error } = await (supabaseAdmin as any).from("user_devstudio_codespaces").delete()
    .eq("project_id", projectId).eq("user_id", userId);
  if (error) throw new Error("GitHub deleted the Codespace, but DevStudio could not clear its session record.");
  return true;
}
