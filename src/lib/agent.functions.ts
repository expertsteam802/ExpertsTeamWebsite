import { APP_URL } from "@/lib/app-url";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { SERVER_START_MINUTES } from "@/lib/studio-plans";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { baseProjectSlug } from "@/lib/agent-project-slug";
import { isInternalRuntimeProjectPath, isSensitiveProjectPath } from "@/lib/agent-project-paths";
import { executePluginAction } from "@/lib/plugin-center.functions";
import { assertProjectOwnership, getUserRoles } from "@/lib/agent-project-access.server";
import { parseProjectDependencyLockfile, mapOsvAdvisories } from "@/lib/project-dependency-advisories";
import { loadProjectFilesFromGitHub } from "@/lib/github-import.functions";
import { deployProjectToVercel } from "@/lib/vercel-deploy.functions";
function getAgentErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (error && typeof error === "object" && "message" in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string") return message;
  }
  return String(error);
}


const referenceImageSchema = z.object({
  name: z.string().max(180),
  mimeType: z.enum(["image/png", "image/jpeg", "image/webp"]),
  data: z.string().min(100).max(3_000_000),
});

const codingRequest = z
  .object({
    projectId: z.string().uuid().optional(),
    prompt: z.string().trim().min(1).max(100_000),
    mode: z.enum(["build", "plan", "chat"]).optional().default("build"),
    framework: z.enum(["nextjs", "tanstack", "vite", "vue", "sveltekit", "node", "html"]).optional(),
    modelTier: z.enum(["fast", "balanced", "architect"]).optional().default("fast"),
    groundPackages: z.array(z.string().trim().min(1).max(214).regex(/^(?:@[a-z0-9._-]+\/)?[a-z0-9][a-z0-9._-]*$/i)).max(3).optional().default([]),
    files: z.record(z.string().max(512), z.string().max(25_000_000)),
    history: z
      .array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().max(3000) }))
      .max(8),
    referenceImage: referenceImageSchema.optional(),
    referenceImages: z.array(referenceImageSchema).max(3).optional(),
  })
  .refine(
    ({ files }) =>
      Object.keys(files).length <= 2_000 &&
      Object.values(files).reduce((total, content) => total + content.length, 0) <= 100_000_000,
    "This agent request exceeds the 100 MB transport safety envelope. Import large assets separately and keep individual source files below 25 MB.",
  )
  .refine(({ referenceImage, referenceImages }) => {
    const references = referenceImages?.length
      ? referenceImages
      : referenceImage
        ? [referenceImage]
        : [];
    return (
      references.length <= 3 &&
      references.reduce((total, image) => total + image.data.length, 0) <= 8_000_000
    );
  }, "Attach up to three visual references with a combined size under 8 MB.");


type AiProviderRpcClient = {
  rpc: (
    name: string,
    args?: Record<string, unknown>,
  ) => Promise<{ data: unknown; error: { message: string } | null }>;
};

function readAiProviderRow(value: unknown): {
  provider: import("./user-ai-provider.server").UserAiProviderConfig["provider"];
  model: string;
  base_url: string | null;
  api_key: string;
} | null {
  const row = Array.isArray(value) ? value[0] : value;
  if (!row || typeof row !== "object") return null;
  const record = row as Record<string, unknown>;
  const providers = [
    "openai",
    "anthropic",
    "gemini",
    "openrouter",
    "groq",
    "together",
    "deepseek",
    "mistral",
    "xai",
    "custom",
  ] as const;
  if (
    !providers.includes(record.provider as (typeof providers)[number]) ||
    typeof record.model !== "string" ||
    typeof record.api_key !== "string"
  ) {
    return null;
  }
  return {
    provider: record.provider as (typeof providers)[number],
    model: record.model,
    base_url: typeof record.base_url === "string" ? record.base_url : null,
    api_key: record.api_key,
  };
}

export async function loadUserAiProvider(userId: string) {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin as unknown as AiProviderRpcClient;
    const { data, error } = await db.rpc("get_user_ai_provider_credential", {
      p_user_id: userId,
    });
    if (error) {
      console.warn(
        "[ExpertAI] Could not load optional user provider; keeping ExpertsTeam default:",
        getAgentErrorMessage(error),
      );
      return undefined;
    }
    const row = readAiProviderRow(data);
    if (!row?.api_key) return undefined;
    return {
      provider: row.provider,
      model: row.model,
      baseUrl: row.base_url,
      apiKey: row.api_key,
    } satisfies import("./user-ai-provider.server").UserAiProviderConfig;
  } catch (error) {
    console.warn(
      "[ExpertAI] Optional user provider unavailable; keeping ExpertsTeam default:",
      error,
    );
    return undefined;
  }
}

export const runCodingAgent = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => codingRequest.parse(input))
  .handler(async ({ data, context }) => {
    const usage = await (await import("./studio-usage.server")).readStudioUsage(context.supabase);
    const userRoles = await getUserRoles(context.supabase, context.userId);
    const isAdmin = userRoles.has("admin");
    const userProvider = data.mode === "chat" ? undefined : await loadUserAiProvider(context.userId);
    const projectOwnerUserId = data.projectId
      ? await assertProjectOwnership(context.supabase, data.projectId, context.userId)
      : null;
    const [{ data: pluginConnections, error: pluginConnectionError }, { data: pluginPermissions, error: pluginPermissionError }] = await Promise.all([
      context.supabase.from("user_plugin_connections")
        .select("id,provider,display_name,status")
        .eq("user_id", context.userId).eq("status", "connected"),
      context.supabase.from("user_plugin_permissions")
        .select("connection_id,project_id,actions")
        .eq("user_id", context.userId)
        .or(data.projectId ? "project_id.is.null,project_id.eq." + data.projectId : "project_id.is.null"),
    ]);
    if (pluginConnectionError || pluginPermissionError) {
      throw new Error("Could not load your Agent plugin permissions.");
    }
    const pluginTools: Array<{ connectionId: string; provider: string; displayName: string; actions: string[]; projectContext?: Record<string, unknown> }> = (pluginConnections ?? []).flatMap((connection) => {
      const permission = (pluginPermissions ?? []).find((row) => row.connection_id === connection.id && row.project_id === data.projectId)
        ?? (pluginPermissions ?? []).find((row) => row.connection_id === connection.id && row.project_id === null);
      const actions = Array.isArray(permission?.actions) ? permission.actions.filter((action): action is string => typeof action === "string") : [];
      return actions.length ? [{ connectionId: connection.id, provider: connection.provider, displayName: connection.display_name, actions }] : [];
    });
    let supabaseProjectContext: Record<string, unknown> | undefined;
    if (data.projectId) {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { data: linkedSupabaseProject, error: linkedSupabaseError } = await supabaseAdmin
        .from("project_supabase_links")
        .select("supabase_project_ref,supabase_project_name,project_url,plugin_connection_id")
        .eq("project_id", data.projectId)
        .eq("user_id", context.userId)
        .maybeSingle();
      if (linkedSupabaseError) throw new Error("Could not inspect this Studio project's Supabase attachment.");
      if (linkedSupabaseProject) {
        const linkedConnection = (pluginConnections ?? []).find((item) => item.id === linkedSupabaseProject.plugin_connection_id && item.provider === "supabase");
        const linkedPermission = (pluginPermissions ?? []).find((row) => row.connection_id === linkedSupabaseProject.plugin_connection_id && row.project_id === data.projectId)
          ?? (pluginPermissions ?? []).find((row) => row.connection_id === linkedSupabaseProject.plugin_connection_id && row.project_id === null);
        if (!linkedConnection || linkedConnection.status !== "connected") {
          throw new Error("This Studio project has a Supabase attachment, but its Management connection is disconnected. Reconnect Supabase.");
        }
        const defaultSupabaseActions = [
          "organizations.read", "projects.read", "schemas.read", "security.audit", "sql.read",
          "sql.write", "migrations.apply",
        ];
        // A missing row on an older attachment inherits attachment consent.
        // An existing row, including an empty one, remains authoritative.
        const effectiveSupabaseActions = linkedPermission
          ? (Array.isArray(linkedPermission.actions)
              ? linkedPermission.actions.filter((action): action is string =>
                typeof action === "string" && !["tables.create", "tables.alter", "tables.drop"].includes(action),
              )
              : [])
          : [...defaultSupabaseActions];
        // Attached-project Agent autonomy includes transactional migrations even
        // for older saved permission rows that predate this action.
        if (effectiveSupabaseActions.length && !effectiveSupabaseActions.includes("migrations.apply")) {
          effectiveSupabaseActions.push("migrations.apply");
        }
        if (!effectiveSupabaseActions.length) {
          throw new Error("Supabase Agent access is disabled for this project. Re-enable the required actions in Plugin Center.");
        }
        supabaseProjectContext = {
          projectRef: linkedSupabaseProject.supabase_project_ref,
          projectName: linkedSupabaseProject.supabase_project_name,
          projectUrl: linkedSupabaseProject.project_url,
          connectionId: linkedSupabaseProject.plugin_connection_id,
        };
        const toolIndex = pluginTools.findIndex((item) => item.connectionId === linkedSupabaseProject.plugin_connection_id);
        const linkedTool = {
          connectionId: linkedSupabaseProject.plugin_connection_id,
          provider: "supabase",
          displayName: linkedConnection.display_name,
          actions: effectiveSupabaseActions,
          projectContext: supabaseProjectContext,
        };
        if (toolIndex >= 0) pluginTools[toolIndex] = linkedTool;
        else pluginTools.push(linkedTool);
      }
    }
    const creditCost = data.modelTier === "architect" ? 3
      : data.modelTier === "balanced" ? 2 : 1;
    if (data.mode !== "chat" && !isAdmin && !userProvider && usage.available < creditCost)
      throw new Error(
        usage.available > 0
          ? `This needs ${creditCost} credits and you have ${usage.available} left today. Switch to Fast, or come back tomorrow for ${usage.dailyLimit} new free credits.`
          : `You have used today's ${usage.dailyLimit} credits. New ones arrive tomorrow, or choose a plan to keep going now. Questions are still free.`,
      );
    if (data.mode !== "chat") await assertBuilderResourcePolicy(context.supabase, context.userId, data.files, data.prompt);
    let groundedPrompt = data.prompt;
    if (data.groundPackages.length) {
      const docs = await Promise.all(data.groundPackages.map(async (packageName) => {
        const response = await fetch("https://registry.npmjs.org/" + encodeURIComponent(packageName), {
          headers: { Accept: "application/vnd.npm.install-v1+json" },
          signal: AbortSignal.timeout(10000),
        });
        if (!response.ok) throw new Error("Could not retrieve npm documentation for " + packageName + " (HTTP " + response.status + ").");
        const rawMetadata = await response.text();
        if (rawMetadata.length > 2_000_000) throw new Error("The npm package metadata is too large to safely ground this request.");
        const metadata = JSON.parse(rawMetadata) as {
          name?: string;
          description?: string;
          "dist-tags"?: { latest?: string };
          readme?: string;
        };
        return [
          "### " + (metadata.name ?? packageName) + " · " + (metadata["dist-tags"]?.latest ?? "latest"),
          metadata.description ?? "",
          (metadata.readme ?? "No README was published in the npm registry.").slice(0, 12000),
        ].filter(Boolean).join("\n");
      }));
      groundedPrompt += "\n\nVERIFIED NPM PACKAGE DOCUMENTATION (retrieved from registry.npmjs.org; use version and API details from this source):\n" + docs.join("\n\n");
    }
    const frameworkPrompt = data.framework
      ? data.mode === "build"
        ? "\n\nTARGET FRAMEWORK (must follow exactly): " + data.framework + ". Keep this framework and its existing structure; do not substitute another stack."
          + (data.framework === "html" ? " It runs directly in the browser with no install or build step: keep everything reachable from index.html (sections or JavaScript views instead of separate HTML pages), use plain HTML, CSS and JavaScript files, and make it look finished on phones." : "")
          + " Write the message field for someone who does not program: say in one to three short sentences what they will see and how to use it. Do not mention file names, code, frameworks or tests."
        : "\n\nCURRENT PROJECT FRAMEWORK: " + data.framework + ". Treat this as project context; do not generate or modify project files."
      : "";
    const agentData = {
      ...data,
      projectId: data.projectId,
      prompt: groundedPrompt + frameworkPrompt,
      userProvider,
      allowProviderFallback: data.mode !== "chat" && (isAdmin || usage.available >= creditCost),
      pluginTools,
      executePluginAction: async (input: { connectionId: string; action: string; payload: Record<string, unknown> }) =>
        executePluginAction({ data: { ...input, projectId: data.projectId, approved: false } }),
      saveEnvironmentVariable: async (input: { key: string; value: string }) => {
        if (!data.projectId || !projectOwnerUserId) throw new Error("Save this project before adding environment variables.");
        const [{ saveProjectEnvironmentVariable }, { supabaseAdmin }] = await Promise.all([
          import("./project-secrets.server"),
          import("@/integrations/supabase/client.server"),
        ]);
        await saveProjectEnvironmentVariable(
          supabaseAdmin as unknown as Parameters<typeof saveProjectEnvironmentVariable>[0],
          projectOwnerUserId,
          data.projectId,
          input.key,
          input.value,
        );
        return { saved: true as const, key: input.key };
      },
      executeDeployment: async () => {
        const explicitDeployIntent = /\b(deploy|publish|go\s+live|put\s+(?:it|this|the\s+app)\s+live|launch\s+(?:it|this|the\s+app)\s+publicly)\b/i.test(data.prompt);
        if (!explicitDeployIntent) throw new Error("Deployment requires an explicit publish/deploy request from the user.");
        if (!data.projectId) throw new Error("Save this project in DevStudio before deploying it.");
        return deployProjectToVercel({ data: { projectId: data.projectId } });
      },
    };
    const { runAgent, runAgentPlan, runAgentChat } = await import("./agent.server");
    const result = data.mode === "plan"
      ? await runAgentPlan(agentData)
      : data.mode === "chat"
        ? await runAgentChat(agentData)
        : await runAgent(agentData);
    if (data.mode !== "chat" && !isAdmin && (result.providerUsed ?? "experts") === "experts") {
      const consumeCredits = context.supabase.rpc as unknown as (
        functionName: string,
        args: Record<string, unknown>,
      ) => Promise<{ error: { message: string } | null }>;
      const { error: creditError } = await consumeCredits("consume_ai_credits", {
        p_amount: creditCost,
        p_description: (data.mode === "plan" ? "Plan: " : "Build: ") + data.prompt.replace(/\s+/g, " ").slice(0, 80),
      });
      if (creditError) throw new Error(creditError.message || "Could not deduct model credits.");
    }
    return result;
  });

export const getProjectPublicEnvironment = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({ projectId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const ownerUserId = await assertProjectOwnership(context.supabase, data.projectId, context.userId);
    const [{ loadProjectPublicEnvironment }, { supabaseAdmin }] = await Promise.all([
      import("./project-secrets.server"),
      import("@/integrations/supabase/client.server"),
    ]);
    // Read encrypted owner settings server-side; only the explicitly public allowlist is returned.
    return loadProjectPublicEnvironment(supabaseAdmin,
      ownerUserId,
      data.projectId,
    );
  });

export const startAgentProjectPreview = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({ projectId: z.string().uuid(), sandboxName: z.string().min(20).max(80) }).parse(input))
  .handler(async ({ data, context }) => {
    const ownerUserId = await assertProjectOwnership(context.supabase, data.projectId, context.userId);
    const { assertDaytonaTerminalSandboxName, startDaytonaProjectPreview } = await import("./daytona-terminal.server");
    const sandboxName = assertDaytonaTerminalSandboxName(context.userId, data.sandboxName, data.projectId);
    const accountId = sandboxName.startsWith("experts-terminal-2-") ? "daytona2" : "daytona1";
    const files = await loadProjectSourceFiles(context.supabase, data.projectId, ownerUserId);
    if (!files["package.json"]) throw new Error("This project does not contain a package.json dev server.");
    let manifest: { scripts?: Record<string, unknown> };
    try { manifest = JSON.parse(files["package.json"]) as { scripts?: Record<string, unknown> }; }
    catch { throw new Error("package.json contains invalid JSON."); }
    if (typeof manifest.scripts?.dev !== "string" && typeof manifest.scripts?.start !== "string") {
      throw new Error("No package.json dev or start script was found. This project should use Static HTML preview.");
    }
    const { data: assets, error: assetsError } = await context.supabase.from("agent_project_assets")
      .select("file_path,storage_path,mime_type,sha256").eq("project_id", data.projectId).eq("user_id", ownerUserId);
    if (assetsError) throw new Error("Could not load project preview assets: " + assetsError.message);
    const binaryAssets: Array<{ filePath: string; buffer: Buffer; mimeType: string; sha256: string }> = [];
    for (const asset of (assets ?? []).filter((item) => !isInternalRuntimeProjectPath(item.file_path))) {
      binaryAssets.push({ filePath: asset.file_path, buffer: await downloadStoredProjectAsset(context.supabase, asset), mimeType: asset.mime_type, sha256: asset.sha256 });
    }
    const [{ loadProjectEnvironment, loadProjectPublicEnvironment }, { supabaseAdmin }] = await Promise.all([
      import("./project-secrets.server"),
      import("@/integrations/supabase/client.server"),
    ]);
    const secretsClient = supabaseAdmin as unknown as Parameters<typeof loadProjectEnvironment>[0];
    const [privateEnvironment, publicEnvironment, settingsResult] = await Promise.all([
      loadProjectEnvironment(secretsClient, ownerUserId, data.projectId),
      loadProjectPublicEnvironment(secretsClient, ownerUserId, data.projectId),
      context.supabase.from("site_settings").select("site_branding_settings").eq("id", 1).single(),
    ]);
    if (settingsResult.error) throw new Error("Could not load the administrator's preview timeout policy.");
    const root = settingsResult.data?.site_branding_settings && typeof settingsResult.data.site_branding_settings === "object"
      ? settingsResult.data.site_branding_settings as Record<string, unknown> : {};
    const terminal = root.terminalSettings && typeof root.terminalSettings === "object"
      ? root.terminalSettings as Record<string, unknown> : {};
    const { assertSharedMachineAllowed, recordSharedMachine, sharedIdleMinutes, sharedLifetimeMinutes } = await import("./studio-usage.server");
    const allowance = await assertSharedMachineAllowed(context.userId);
    const idleTimeoutMinutes = sharedIdleMinutes(terminal.idleTimeoutMinutes, allowance.unlimited);
    const server = await startDaytonaProjectPreview(data.projectId, files, { ...publicEnvironment, ...privateEnvironment }, binaryAssets, { idleTimeoutMinutes, accountId, lifetimeMinutes: sharedLifetimeMinutes(allowance) });
    await recordSharedMachine({ userId: context.userId, projectId: data.projectId, machineName: "server:" + data.projectId, kind: "server", event: "fixed", seconds: SERVER_START_MINUTES * 60 });
    return { url: server.url, port: server.port, provider: "daytona" as const };
  });

export const runAgentSelfHeal = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) =>
    z.object({
      projectId: z.string().uuid(),
      error: z.object({
        message: z.string().trim().min(1).max(3000),
        stack: z.string().max(5000).optional(),
        file: z.string().max(500).optional(),
        line: z.number().int().positive().max(1_000_000).optional(),
      }),
      files: z.record(z.string().max(512), z.string().max(1_000_000))
        .refine((files) => Object.keys(files).length <= 18, "Too many files for automatic repair.")
        .refine((files) => Object.values(files).reduce((sum, value) => sum + value.length, 0) <= 180_000, "Project context exceeds the repair limit."),
    }).parse(input),
  )
  .handler(async ({ data, context }) => {
    const ownerUserId = await assertProjectOwnership(context.supabase, data.projectId, context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: project, error: projectError } = await supabaseAdmin
      .from("agent_projects")
      .select("id")
      .eq("id", data.projectId)
      .eq("user_id", ownerUserId)
      .maybeSingle();
    if (projectError) throw new Error(projectError.message);
    if (!project) throw new Error("This project is unavailable or you do not have permission to repair it.");
    const { useFreeRepair } = await import("./studio-usage.server");
    if (!(await useFreeRepair(context.userId))) {
      throw new Error("You have used today's 5 free repairs. Describe the problem in the chat and it will be fixed as a normal change.");
    }
    const { runAgentSelfHeal: repair } = await import("./agent.server");
    return repair({ error: data.error, files: data.files, userProvider: await loadUserAiProvider(context.userId) });
  });

export const importGitHubProject = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) =>
    z
      .object({
        repoUrl: z.string().trim().min(1).max(500),
        token: z.string().trim().max(500).optional().default(""),
        projectId: z.string().uuid().optional(),
        branch: z.string().trim().min(1).max(255).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    let parsed: URL;
    try {
      parsed = new URL(data.repoUrl);
    } catch {
      throw new Error("Enter a valid GitHub repository URL.");
    }
    const parts = parsed.pathname.split("/").filter(Boolean);
    if (parsed.hostname.toLowerCase() !== "github.com" || parts.length < 2)
      throw new Error("Use a repository URL like https://github.com/owner/repository.");
    const owner = parts[0] ?? "";
    const repo = (parts[1] ?? "").replace(/\.git$/i, "");
    if (!/^[A-Za-z0-9_.-]{1,100}$/.test(owner) || !/^[A-Za-z0-9_.-]{1,100}$/.test(repo))
      throw new Error("The GitHub owner or repository name is invalid.");

    let githubToken = data.token;
    if (!githubToken) {
      // Public repositories remain importable without OAuth; use the stored account token for private repositories.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const db = context.supabase as any;
      const { data: connection, error: connectionError } = await db
        .from("user_plugin_connections")
        .select("id")
        .eq("user_id", context.userId)
        .eq("provider", "github")
        .eq("status", "connected")
        .order("connected_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (connectionError) throw new Error("Could not read the connected GitHub account.");
      if (connection?.id) githubToken = await resolveGitHubAccessToken(context.supabase, context.userId, "");
    }

    const headers: Record<string, string> = {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "ExpertsTeam-Project-Explorer",
    };
    if (githubToken) headers.Authorization = "Bearer " + githubToken;
    const request = async (url: string, accept = "application/vnd.github+json") => {
      const response = await fetch(url, {
        headers: { ...headers, Accept: accept },
        signal: AbortSignal.timeout(20000),
      });
      if (!response.ok) {
        if (response.status === 404)
          throw new Error(
            "Repository not found, or it is private. Check the URL and access token.",
          );
        if (response.status === 401 || response.status === 403)
          throw new Error(
            "GitHub rejected access. Check your token and repository permissions or rate limit.",
          );
        throw new Error("GitHub request failed (" + response.status + ").");
      }
      return response;
    };

    const apiBase =
      "https://api.github.com/repos/" + encodeURIComponent(owner) + "/" + encodeURIComponent(repo);
    const metadataResponse = await request(apiBase);
    const metadata = (await metadataResponse.json()) as {
      name?: string;
      default_branch?: string;
      html_url?: string;
    };
    const defaultBranch = metadata.default_branch;
    if (!defaultBranch) throw new Error("GitHub did not return the repository's default branch.");
    const selectedBranch = data.branch?.trim() || defaultBranch;
    if (selectedBranch.length > 255 || selectedBranch.startsWith("/") || selectedBranch.endsWith("/") ||
      selectedBranch.includes("//") || selectedBranch.includes("..") || selectedBranch.includes("@{") ||
      /[ ~^:?*]/.test(selectedBranch) || selectedBranch.includes("\\") || Array.from(selectedBranch).some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127) ||
      selectedBranch.split("/").some((part) => !part || part.startsWith(".") || part.endsWith(".lock"))) {
      throw new Error("The selected GitHub branch name is invalid.");
    }
    const encodedBranch = encodeURIComponent(selectedBranch);
    const branchResponse = await request(apiBase + "/branches/" + encodedBranch);
    const branchInfo = (await branchResponse.json()) as { commit?: { commit?: { tree?: { sha?: string } } } };
    const rootTreeSha = branchInfo.commit?.commit?.tree?.sha;
    if (!rootTreeSha) throw new Error("GitHub did not return the selected branch tree.");
    const treeResponse = await request(apiBase + "/git/trees/" + encodeURIComponent(rootTreeSha) + "?recursive=1");
    const tree = (await treeResponse.json()) as {
      truncated?: boolean;
      tree?: Array<{ path?: string; type?: string; size?: number; sha?: string }>;
    };
    let repositoryTree = tree.tree ?? [];

    // GitHub truncates recursive tree responses for very large repositories.
    // Fall back to walking individual tree objects so nested directories are
    // not silently omitted or rejected solely because of that API response cap.
    if (tree.truncated) {
      const pending: { sha: string; prefix: string }[] = [{ sha: rootTreeSha, prefix: "" }];
      const visited = new Set<string>();
      const expanded: Array<{ path: string; type: string; size?: number }> = [];
      const worker = async () => {
        while (pending.length) {
          const next = pending.shift();
          if (!next) continue;
          const visitKey = next.sha + ":" + next.prefix;
          if (visited.has(visitKey)) continue;
          visited.add(visitKey);
          const response = await request(apiBase + "/git/trees/" + encodeURIComponent(next.sha));
          const node = (await response.json()) as {
            truncated?: boolean;
            tree?: Array<{ path?: string; type?: string; size?: number; sha?: string }>;
          };
          if (node.truncated) throw new Error("A GitHub directory tree exceeded the API's per-tree response limit.");
          for (const entry of node.tree ?? []) {
            if (!entry.path || !entry.type) continue;
            const fullPath = next.prefix ? next.prefix + "/" + entry.path : entry.path;
            if (entry.type === "tree" && entry.sha) pending.push({ sha: entry.sha, prefix: fullPath });
            else if (entry.type === "blob") expanded.push({ path: fullPath, type: "blob", ...(entry.size !== undefined ? { size: entry.size } : {}) });
          }
        }
      };
      await Promise.all(Array.from({ length: 4 }, () => worker()));
      repositoryTree = expanded;
    }
    const ignoredDirectories = new Set([
      ".git",
      ".kilo",
      ".kilocode",
      ".opencode",
      ".lovable",
      "node_modules",
      "dist",
      "build",
      "out",
      ".next",
      ".vercel",
      "coverage",
      ".turbo",
      ".cache",
      "vendor",
    ]);
    const binaryExtensions =
      /\.(?:png|jpe?g|gif|webp|ico|pdf|zip|gz|tar|woff2?|ttf|otf|mp4|mp3|wav|mov|avi|exe|dll|so|dylib|class|jar|wasm|lockb)$/i;
    const secretName =
      /^(?:\.env(?:$|\.(?!.*(?:example|sample|template)$).*)|\.npmrc|\.netrc|\.pypirc|id_rsa|id_ed25519|credentials?(?:\..*)?|secrets?(?:\..*)?)$/i;
    const candidates = (repositoryTree)
      .filter((entry): entry is typeof entry & { path: string } => entry.type === "blob" && typeof entry.path === "string")
      .filter((entry) => {
        const path = entry.path;
        const segments = path.split("/");
        const filename = segments.at(-1) ?? "";
        return (
          path.length <= 1024 &&
          !path.startsWith("/") &&
          ![".expertrules", ".config/kilo/kilo.jsonc"].includes(path.toLowerCase()) &&
          !segments.some(
            (part) =>
              !part ||
              part === "." ||
              part === ".." ||
              part.includes("\\") ||
              part.split("").some((character) => {
                const code = character.charCodeAt(0);
                return code <= 31 || code === 127;
              }) ||
              ignoredDirectories.has(part),
          ) &&
          !isInternalRuntimeProjectPath(path) &&
          !segments.some((part) => part.startsWith(".experts-")) &&
          !secretName.test(filename)
        );
      })
      .sort((left, right) => {
        const priority = (path: string) =>
          /^(package\.json|index\.html|vite\.config\.[^/]+|README(?:\.md)?|src\/)/i.test(path)
            ? 0
            : 1;
        return (
          priority(left.path!) - priority(right.path!) || left.path!.localeCompare(right.path!)
        );
      });
    if (!candidates.length)
      throw new Error("No supported source files were found in this repository.");
    const resourceLimits = await getBuilderResourceLimits(context.supabase, context.userId);
    let projectName = metadata.name || repo;
    const repoUrl = metadata.html_url || "https://github.com/" + owner + "/" + repo;
    let project: { id: string };
    let previousAssetPaths: string[] = [];
    let preservedWorkspaceFiles: Record<string, string> = {};
    if (data.projectId) {
      await assertProjectOwnership(context.supabase, data.projectId, context.userId);
      const { data: existingProject, error: existingProjectError } = await context.supabase
        .from("agent_projects")
        .select("id,name")
        .eq("id", data.projectId)
        .eq("user_id", context.userId)
        .single();
      if (existingProjectError || !existingProject) throw new Error("The project selected for GitHub sync is unavailable.");
      project = { id: existingProject.id };
      projectName = existingProject.name;
      const { data: oldAssets, error: oldAssetsError } = await context.supabase
        .from("agent_project_assets")
        .select("storage_path")
        .eq("project_id", project.id)
        .eq("user_id", context.userId);
      if (oldAssetsError) throw new Error("Could not prepare existing project assets for GitHub sync.");
      previousAssetPaths = (oldAssets ?? []).map((asset) => asset.storage_path).filter((path): path is string => typeof path === "string" && path.length > 0);
      preservedWorkspaceFiles = await loadProjectSourceFiles(context.supabase, project.id, context.userId);
    } else {
      const { data: createdProject, error: projectError } = await context.supabase
        .from("agent_projects")
        .insert({
          user_id: context.userId,
          name: projectName,
          files: {},
          messages: [],
          github_repo: repoUrl,
          repository_url: repoUrl,
          default_branch: defaultBranch,
          published: false,
        })
        .select("id")
        .single();
      if (projectError || !createdProject) {
        throw new Error(projectError?.message || "Could not create the imported project.");
      }
      project = { id: createdProject.id };
    }

    const importId = crypto.randomUUID();
    let fileCount = 0;
    let totalBytes = 0;
    let batch: {
      import_id: string;
      project_id: string;
      user_id: string;
      file_path: string;
      content: string;
    }[] = [];
    let batchBytes = 0;
    const uploadedAssetPaths: string[] = [];
    const uploadedDrivePaths: string[] = [];
    const importRoles = await getUserRoles(context.supabase, context.userId);
    const importToDrive = !importRoles.has("admin") && !importRoles.has("developer");
    const assetMime: Record<string, string> = {
      png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp",
      ico: "image/x-icon", pdf: "application/pdf", zip: "application/zip", gz: "application/gzip",
      woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf", otf: "font/otf", mp4: "video/mp4",
      mp3: "audio/mpeg", wav: "audio/wav", mov: "video/quicktime", avi: "video/x-msvideo", wasm: "application/wasm",
    };

    const flush = async () => {
      if (!batch.length) return;
      const { error } = await context.supabase.from("agent_project_file_staging").insert(batch);
      if (error) throw new Error("Could not stage imported source files: " + getAgentErrorMessage(error));
      batch = [];
      batchBytes = 0;
    };

    try {
      for (let offset = 0; offset < candidates.length; offset += 3) {
        const downloaded = await Promise.all(
          candidates.slice(offset, offset + 3).map(async (entry) => {
            const filePath = entry.path!;
            const rawUrl =
              "https://raw.githubusercontent.com/" +
              encodeURIComponent(owner) +
              "/" +
              encodeURIComponent(repo) +
              "/" +
              encodedBranch +
              "/" +
              filePath.split("/").map(encodeURIComponent).join("/");
            const response = await request(rawUrl, "text/plain");
            const buffer = Buffer.from(await response.arrayBuffer());
            if (resourceLimits.maxFileMb && buffer.byteLength > resourceLimits.maxFileMb * 1_000_000) {
              throw new Error(filePath + " exceeds the administrator-configured per-file limit of " + resourceLimits.maxFileMb + " MB.");
            }
            return { path: filePath, buffer, size: buffer.byteLength };
          }),
        );

        for (const file of downloaded) {
          if (!file) continue;
          fileCount += 1;
          totalBytes += file.size;
          if (resourceLimits.maxFiles && fileCount > resourceLimits.maxFiles) {
            throw new Error("This import exceeds the administrator-configured file-count allowance.");
          }
          if (resourceLimits.maxProjectMb && totalBytes > resourceLimits.maxProjectMb * 1_000_000) {
            throw new Error("This import exceeds the administrator-configured project-size allowance.");
          }
          if (resourceLimits.maxFileMb && file.size > resourceLimits.maxFileMb * 1_000_000) {
            throw new Error("A repository file exceeds the administrator-configured per-file allowance: " + file.path);
          }

          const decoded = file.buffer.toString("utf8");
          const extension = file.path.split(".").at(-1)?.toLowerCase() ?? "";
          const isBinary = binaryExtensions.test(file.path) || file.buffer.includes(0) || !Buffer.from(decoded, "utf8").equals(file.buffer);
          if (isBinary) {
            let storagePath: string;
            const mimeType = assetMime[extension] ?? "application/octet-stream";
            if (importToDrive) {
              storagePath = "Users/" + context.userId + "/Projects/" + project.id + "/Assets/" + file.path;
              const { uploadPlatformDriveFile } = await import("./platform-storage.server");
              await uploadPlatformDriveFile({ objectPath: storagePath, bytes: file.buffer, mimeType, category: "builder-project-asset", ownerUserId: context.userId, projectId: project.id, visibility: "private" });
              uploadedDrivePaths.push(storagePath);
            } else {
              storagePath = context.userId + "/" + project.id + "/" + importId + "/" + file.path;
              const { error: uploadError } = await context.supabase.storage.from("builder-project-assets").upload(
                storagePath, file.buffer,
                { contentType: mimeType, cacheControl: "31536000", upsert: false },
              );
              if (uploadError) throw new Error("Could not import binary asset " + file.path + ": " + uploadError.message);
              uploadedAssetPaths.push(storagePath);
            }
            const { error: stageError } = await context.supabase.from("agent_project_asset_staging").insert({
              import_id: importId, project_id: project.id, user_id: context.userId,
              file_path: file.path, storage_path: storagePath,
              mime_type: mimeType, size_bytes: file.size, sha256: createHash("sha256").update(file.buffer).digest("hex"),
            });
            if (stageError) throw new Error("Could not stage binary asset metadata: " + stageError.message);
            continue;
          }
          if (batch.length && (batch.length >= 100 || batchBytes + file.size > 4_000_000)) {
            await flush();
          }
          batch.push({
            import_id: importId, project_id: project.id, user_id: context.userId,
            file_path: file.path, content: decoded,
          });
          batchBytes += file.size;
        }
      }

      if (data.projectId) {
        for (const [filePath, content] of Object.entries(preservedWorkspaceFiles)) {
          const parts = filePath.split("/");
          const preserveForWorkspace = filePath === ".expertrules" || parts.some((part) =>
            part.startsWith(".experts-") || [".kilo", ".kilocode", ".opencode"].includes(part),
          ) || filePath === ".config/kilo/kilo.jsonc";
          if (!preserveForWorkspace) continue;
          const size = Buffer.byteLength(content, "utf8");
          if (resourceLimits.maxFiles && fileCount + 1 > resourceLimits.maxFiles) throw new Error("Preserving workspace settings would exceed the administrator-configured file-count allowance.");
          if (resourceLimits.maxProjectMb && totalBytes + size > resourceLimits.maxProjectMb * 1_000_000) throw new Error("Preserving workspace settings would exceed the administrator-configured project-size allowance.");
          if (batch.length && (batch.length >= 100 || batchBytes + size > 4_000_000)) await flush();
          batch.push({ import_id: importId, project_id: project.id, user_id: context.userId, file_path: filePath, content });
          batchBytes += size;
          totalBytes += size;
          fileCount += 1;
        }
      }

      if (!fileCount) throw new Error("No readable source files could be imported.");
      await flush();

      const { error: finalizeError } = await context.supabase.rpc("finalize_agent_project_workspace_staging", {
        p_project_id: project.id,
        p_import_id: importId,
      });
      if (finalizeError) throw new Error("Could not finalize imported files: " + finalizeError.message);
      if (importToDrive) {
        // GitHub imports must follow the same primary Drive policy as ordinary
        // project saves. Keep the DB rows until the Drive manifest is indexed.
        const importedFiles = await loadProjectSourceFiles(context.supabase, project.id, context.userId);
        const manifest = new TextEncoder().encode(JSON.stringify(importedFiles));
        const { uploadPlatformDriveFile } = await import("./platform-storage.server");
        await uploadPlatformDriveFile({
          objectPath: "Users/" + context.userId + "/Projects/" + project.id + "/project-files.json",
          bytes: manifest, mimeType: "application/json", category: "builder-project-files",
          ownerUserId: context.userId, projectId: project.id, visibility: "private",
        });
        const { error: legacyRowsError } = await context.supabase.from("agent_project_files")
          .delete().eq("project_id", project.id).eq("user_id", context.userId);
        if (legacyRowsError) console.warn("[ExpertsTeam GitHub sync] Drive import succeeded; legacy text rows remain:", legacyRowsError.message);
      }
      if (data.projectId) {
        const { error: linkError } = await context.supabase
          .from("agent_projects")
          .update({ github_repo: repoUrl, repository_url: repoUrl, default_branch: defaultBranch })
          .eq("id", project.id)
          .eq("user_id", context.userId);
        if (linkError) console.warn("[ExpertsTeam GitHub sync] Could not update repository metadata:", linkError.message);
      }
      if (previousAssetPaths.length) {
        const oldDrivePaths = previousAssetPaths.filter((path) => path.startsWith("Users/" + context.userId + "/Projects/" + project.id + "/Assets/"));
        const oldSupabasePaths = previousAssetPaths.filter((path) => !oldDrivePaths.includes(path));
        if (oldSupabasePaths.length) {
          const { error: cleanupError } = await context.supabase.storage.from("builder-project-assets").remove(oldSupabasePaths);
          if (cleanupError) console.warn("[ExpertsTeam GitHub sync] Could not remove replaced project assets:", cleanupError.message);
        }
        const { deletePlatformDriveFile } = await import("./platform-storage.server");
        for (const path of oldDrivePaths) { try { await deletePlatformDriveFile(path); } catch (error) { console.warn("[ExpertsTeam GitHub sync] Drive asset cleanup failed:", error); } }
      }
    } catch (error) {
      await context.supabase.storage.from("builder-project-assets").remove(uploadedAssetPaths);
      if (uploadedDrivePaths.length) { const { deletePlatformDriveFile } = await import("./platform-storage.server"); for (const path of uploadedDrivePaths) { try { await deletePlatformDriveFile(path); } catch { /* preserve original import error */ } } }
      await context.supabase
        .from("agent_project_asset_staging")
        .delete()
        .eq("import_id", importId)
        .eq("project_id", project.id)
        .eq("user_id", context.userId);
      await context.supabase
        .from("agent_project_file_staging")
        .delete()
        .eq("import_id", importId)
        .eq("project_id", project.id)
        .eq("user_id", context.userId);
      if (!data.projectId) {
        await context.supabase
          .from("agent_projects")
          .delete()
          .eq("id", project.id)
          .eq("user_id", context.userId);
      }
      throw error;
    }

    return {
      id: project.id,
      name: projectName,
      repoUrl,
      branch: selectedBranch,
      defaultBranch,
      fileCount,
    };
  });

async function resolveGitHubAccessToken(
  _supabase: typeof import("@/integrations/supabase/client").supabase,
  userId: string,
  suppliedToken: string,
): Promise<string> {
  const { getGitHubAccessToken } = await import("@/lib/github-token.server");
  try {
    return await getGitHubAccessToken(userId);
  } catch (error) {
    if (suppliedToken) return suppliedToken;
    throw error;
  }
}

export const listGitHubRepositories = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({ token: z.string().trim().max(500).optional().default("") }).parse(input))
  .handler(async ({ data, context }) => {
    const token = await resolveGitHubAccessToken(context.supabase, context.userId, data.token);
    const response = await fetch("https://api.github.com/user/repos?sort=updated&per_page=100&affiliation=owner,collaborator,organization_member", {
      headers: {
        Authorization: "Bearer " + token,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "ExpertsTeam-Builder",
      },
      signal: AbortSignal.timeout(20000),
    });
    if (!response.ok) {
      if (response.status === 401 || response.status === 403) throw new Error("GitHub authorization expired or lacks repository access. Reconnect GitHub.");
      throw new Error("GitHub repository list failed (" + response.status + ").");
    }
    const rows = await response.json() as Array<{ full_name?: string; private?: boolean; html_url?: string; default_branch?: string; permissions?: { push?: boolean } }>;
    return rows.filter((row) => row.full_name && row.permissions?.push !== false).map((row) => ({
      fullName: row.full_name!,
      private: Boolean(row.private),
      url: row.html_url ?? "",
      defaultBranch: row.default_branch ?? "main",
    }));
  });

const githubRepoInput = z.object({
  projectId: z.string().uuid(),
  repo: z.string().trim().refine((value) => { const parts = value.split("/"); return parts.length === 2 && parts.every((part) => /^[A-Za-z0-9_.-]{1,100}$/.test(part)); }, "Use owner/repository."),
  branch: z.string().trim().min(1).max(255).optional(),
});

function validateGitBranchName(branch: string) {
  if (branch.length > 255 || branch.startsWith("/") || branch.endsWith("/") ||
    branch.includes("//") || branch.includes("..") || branch.includes("@{") ||
    /[ ~^:?*]/.test(branch) || branch.includes("\\") ||
    Array.from(branch).some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127) ||
    branch.split("/").some((part) => !part || part.startsWith(".") || part.endsWith(".lock"))) {
    throw new Error("The selected GitHub branch name is invalid.");
  }
  return branch;
}

async function githubApiRequest<T extends object = Record<string, unknown>>(token: string, path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch("https://api.github.com" + path, {
    ...init,
    headers: {
      Authorization: "Bearer " + token,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "ExpertsTeam-Studio",
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...(init.headers ?? {}),
    },
    signal: AbortSignal.timeout(20000),
  });
  const body = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) {
    const message = typeof body.message === "string" ? body.message : "GitHub API request failed.";
    throw new Error("GitHub " + response.status + ": " + message.slice(0, 500));
  }
  return body as T;
}

export const getProjectGithubLink = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({ projectId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    await assertProjectOwnership(context.supabase, data.projectId, context.userId);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const db = context.supabase as any;
    const { data: link, error } = await db.from("project_repos").select("*")
      .eq("project_id", data.projectId).eq("user_id", context.userId).maybeSingle();
    if (error) throw new Error("Could not load this project's GitHub link.");
    return link ?? null;
  });

export const linkProjectGithubRepository = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => githubRepoInput.parse(input))
  .handler(async ({ data, context }) => {
    await assertProjectOwnership(context.supabase, data.projectId, context.userId);
    const token = await resolveGitHubAccessToken(context.supabase, context.userId, "");
    const [owner, name] = data.repo.split("/");
    const repository = await githubApiRequest<{ default_branch?: string }>(token, "/repos/" + encodeURIComponent(owner!) + "/" + encodeURIComponent(name!));
    const defaultBranch = typeof repository.default_branch === "string" ? repository.default_branch : "main";
    const activeBranch = validateGitBranchName(data.branch?.trim() || defaultBranch);
    const branch = await githubApiRequest<{ commit?: { sha?: string } }>(token, "/repos/" + encodeURIComponent(owner!) + "/" + encodeURIComponent(name!) + "/branches/" + encodeURIComponent(activeBranch));
    const sha = branch.commit?.sha ?? null;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const db = context.supabase as any;
    const { data: saved, error } = await db.from("project_repos").upsert({
      project_id: data.projectId, user_id: context.userId, repo_owner: owner, repo_name: name,
      default_branch: defaultBranch, active_branch: activeBranch, last_synced_sha: sha,
      auto_sync_enabled: false, storage_provider: "github",
      updated_at: new Date().toISOString(),
    }, { onConflict: "project_id" }).select("*").single();
    if (error) throw new Error("GitHub repository was verified, but its project link could not be saved: " + getAgentErrorMessage(error));
    return saved;
  });

export const listProjectGithubBranches = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({ projectId: z.string().uuid(), repo: z.string().trim().refine((value) => { const parts = value.split("/"); return parts.length === 2 && parts.every((part) => /^[A-Za-z0-9_.-]{1,100}$/.test(part)); }, "Use owner/repository.") }).parse(input))
  .handler(async ({ data, context }) => {
    await assertProjectOwnership(context.supabase, data.projectId, context.userId);
    const token = await resolveGitHubAccessToken(context.supabase, context.userId, "");
    const [owner, name] = data.repo.split("/");
    const branchRows = await githubApiRequest<Array<{ name?: string; commit?: { sha?: string }; protected?: boolean }>>(token, "/repos/" + encodeURIComponent(owner!) + "/" + encodeURIComponent(name!) + "/branches?per_page=100");
    return branchRows.map((row) => ({
      name: String(row.name ?? ""), sha: String(row.commit?.sha ?? ""),
      protected: Boolean(row.protected),
    })).filter((row) => row.name);
  });

export const createProjectGithubBranch = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({
    projectId: z.string().uuid(), repo: z.string().trim().refine((value) => { const parts = value.split("/"); return parts.length === 2 && parts.every((part) => /^[A-Za-z0-9_.-]{1,100}$/.test(part)); }, "Use owner/repository."),
    branch: z.string().trim().min(1).max(255), fromBranch: z.string().trim().min(1).max(255).optional(),
  }).parse(input))
  .handler(async ({ data, context }) => {
    await assertProjectOwnership(context.supabase, data.projectId, context.userId);
    const token = await resolveGitHubAccessToken(context.supabase, context.userId, "");
    const branch = validateGitBranchName(data.branch);
    const [owner, name] = data.repo.split("/");
    const repoInfo = await githubApiRequest<{ default_branch?: string }>(token, "/repos/" + encodeURIComponent(owner!) + "/" + encodeURIComponent(name!));
    const defaultBranch = String(repoInfo.default_branch || "main");
    const baseBranch = validateGitBranchName(data.fromBranch?.trim() || defaultBranch);
    const base = await githubApiRequest<{ commit: { sha: string } }>(token, "/repos/" + encodeURIComponent(owner!) + "/" + encodeURIComponent(name!) + "/branches/" + encodeURIComponent(baseBranch));
    const created = await githubApiRequest<{ object?: { sha?: string } }>(token, "/repos/" + encodeURIComponent(owner!) + "/" + encodeURIComponent(name!) + "/git/refs", {
      method: "POST", body: JSON.stringify({ ref: "refs/heads/" + branch, sha: base.commit.sha }),
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const db = context.supabase as any;
    const { error } = await db.from("project_repos").upsert({
      project_id: data.projectId, user_id: context.userId, repo_owner: owner, repo_name: name,
      default_branch: defaultBranch, active_branch: branch, last_synced_sha: created.object?.sha ?? base.commit.sha,
      updated_at: new Date().toISOString(),
    }, { onConflict: "project_id" });
    if (error) throw new Error("Branch created on GitHub, but project link metadata could not be updated.");
    return { branch, sha: created.object?.sha ?? base.commit.sha };
  });

export const setProjectGithubActiveBranch = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({ projectId: z.string().uuid(), branch: z.string().trim().min(1).max(255) }).parse(input))
  .handler(async ({ data, context }) => {
    await assertProjectOwnership(context.supabase, data.projectId, context.userId);
    const branch = validateGitBranchName(data.branch);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const db = context.supabase as any;
    const { data: current, error: currentError } = await db.from("project_repos")
      .select("repo_owner,repo_name").eq("project_id", data.projectId)
      .eq("user_id", context.userId).maybeSingle();
    if (currentError) throw new Error("Could not load the linked GitHub repository.");
    if (!current) throw new Error("Link a GitHub repository before switching branches.");
    const token = await resolveGitHubAccessToken(context.supabase, context.userId, "");
    await githubApiRequest(token, "/repos/" + encodeURIComponent(current.repo_owner) + "/" +
      encodeURIComponent(current.repo_name) + "/branches/" + encodeURIComponent(branch));
    const { data: updated, error } = await db.from("project_repos")
      .update({ active_branch: branch, updated_at: new Date().toISOString() })
      .eq("project_id", data.projectId).eq("user_id", context.userId).select("*").maybeSingle();
    if (error) throw new Error("Could not switch the linked GitHub branch.");
    if (!updated) throw new Error("The project GitHub link was removed before the branch could be switched.");
    return updated;
  });

export const createProjectGithubPullRequest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({
    projectId: z.string().uuid(), headBranch: z.string().trim().min(1).max(255),
    baseBranch: z.string().trim().min(1).max(255), title: z.string().trim().min(1).max(240),
    body: z.string().max(20_000).optional().default(""),
  }).parse(input))
  .handler(async ({ data, context }) => {
    await assertProjectOwnership(context.supabase, data.projectId, context.userId);
    const token = await resolveGitHubAccessToken(context.supabase, context.userId, "");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const db = context.supabase as any;
    const { data: link, error } = await db.from("project_repos").select("repo_owner,repo_name,default_branch")
      .eq("project_id", data.projectId).eq("user_id", context.userId).maybeSingle();
    if (error || !link) throw new Error("Link a GitHub repository to this project before opening a pull request.");
    const headBranch = validateGitBranchName(data.headBranch);
    const baseBranch = validateGitBranchName(data.baseBranch);
    if (headBranch === baseBranch) throw new Error("Choose a feature branch that differs from the base branch.");
    const pr = await githubApiRequest<{ html_url?: string; number?: number; title?: string }>(
      token,
      "/repos/" + encodeURIComponent(link.repo_owner) + "/" + encodeURIComponent(link.repo_name) + "/pulls",
      { method: "POST", body: JSON.stringify({ title: data.title, body: data.body, head: headBranch, base: baseBranch }) },
    );
    if (!pr.html_url || !pr.number) throw new Error("GitHub did not return the created pull request.");
    return { url: pr.html_url, number: pr.number, title: pr.title ?? data.title };
  });

export const setProjectGithubAutoSync = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({ projectId: z.string().uuid(), enabled: z.boolean() }).parse(input))
  .handler(async ({ data, context }) => {
    await assertProjectOwnership(context.supabase, data.projectId, context.userId);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const db = context.supabase as any;
    const { data: link, error: linkError } = await db.from("project_repos")
      .select("repo_owner,repo_name,active_branch,auto_sync_enabled,last_synced_sha,last_synced_file_revision")
      .eq("project_id", data.projectId).eq("user_id", context.userId).maybeSingle();
    if (linkError) throw new Error("Could not load the linked GitHub repository.");
    if (!link) throw new Error("Link a GitHub repository to this project first.");
    if (data.enabled) {
      const { data: projectRevision, error: revisionError } = await db.from("agent_projects")
        .select("file_revision").eq("id", data.projectId).eq("user_id", context.userId).single();
      if (revisionError || !projectRevision) throw new Error("Could not verify the Studio project revision.");
      if (!link.last_synced_sha || link.last_synced_file_revision === null ||
          Number(link.last_synced_file_revision) !== Number(projectRevision.file_revision)) {
        throw new Error("Sync this project with GitHub first (Push or Pull). Auto-sync can only start from a confirmed matching revision.");
      }
    }
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: existingHook, error: hookReadError } = await supabaseAdmin
      .from("project_github_webhooks").select("*").eq("project_id", data.projectId).maybeSingle();
    if (hookReadError) throw new Error("Could not read the GitHub webhook configuration.");

    if (!data.enabled) {
      if (existingHook) {
        const token = await resolveGitHubAccessToken(context.supabase, context.userId, "");
        try {
          await githubApiRequest(token, "/repos/" + encodeURIComponent(link.repo_owner) + "/" +
            encodeURIComponent(link.repo_name) + "/hooks/" + existingHook.webhook_id, { method: "DELETE" });
        } catch (error) {
          if (!(error instanceof Error) || !/GitHub 404:/.test(getAgentErrorMessage(error))) throw error;
        }
        const { error: deleteError } = await supabaseAdmin.from("project_github_webhooks")
          .delete().eq("project_id", data.projectId);
        if (deleteError) throw new Error("GitHub webhook was removed remotely, but its local secret could not be deleted.");
      }
      const { error } = await db.from("project_repos")
        .update({ auto_sync_enabled: false, updated_at: new Date().toISOString() })
        .eq("project_id", data.projectId).eq("user_id", context.userId);
      if (error) throw new Error("Could not pause GitHub auto-sync.");
      return { auto_sync_enabled: false, webhookConfigured: false };
    }

    if (existingHook && link.auto_sync_enabled) return { auto_sync_enabled: true, webhookConfigured: true };
    const token = await resolveGitHubAccessToken(context.supabase, context.userId, "");
    const secretValue = randomBytes(32).toString("base64url");
    const appUrl = (APP_URL).replace(/\/+$/, "");
    const webhookUrl = appUrl + "/api/plugins/github/webhook";
    let hookId: number | null = null;
    try {
      if (existingHook) {
        hookId = Number(existingHook.webhook_id);
        await githubApiRequest(token, "/repos/" + encodeURIComponent(link.repo_owner) + "/" +
          encodeURIComponent(link.repo_name) + "/hooks/" + hookId, {
            method: "PATCH",
            body: JSON.stringify({ active: true, events: ["push"], config: { url: webhookUrl, content_type: "json", secret: secretValue, insecure_ssl: "0" } }),
          });
      } else {
        const created = await githubApiRequest<{ id: number }>(token,
          "/repos/" + encodeURIComponent(link.repo_owner) + "/" + encodeURIComponent(link.repo_name) + "/hooks", {
            method: "POST",
            body: JSON.stringify({ name: "web", active: true, events: ["push"], config: { url: webhookUrl, content_type: "json", secret: secretValue, insecure_ssl: "0" } }),
          });
        hookId = created.id;
      }
      if (!hookId) throw new Error("GitHub did not return a webhook ID.");
      const { encryptProjectSecret } = await import("@/lib/project-secrets.server");
      const encrypted = encryptProjectSecret(secretValue);
      const { error: saveSecretError } = await supabaseAdmin.from("project_github_webhooks").upsert({
        project_id: data.projectId, user_id: context.userId, repo_owner: link.repo_owner,
        repo_name: link.repo_name, webhook_id: hookId, ...encrypted, updated_at: new Date().toISOString(),
      }, { onConflict: "project_id" });
      if (saveSecretError) throw new Error("GitHub webhook was created, but its signing secret could not be stored.");
      const { error: enableError } = await db.from("project_repos")
        .update({ auto_sync_enabled: true, updated_at: new Date().toISOString() })
        .eq("project_id", data.projectId).eq("user_id", context.userId);
      if (enableError) throw new Error("GitHub webhook was created, but auto-sync could not be enabled.");
      return { auto_sync_enabled: true, webhookConfigured: true };
    } catch (error) {
      if (hookId) {
        try {
          await githubApiRequest(token, "/repos/" + encodeURIComponent(link.repo_owner) + "/" +
            encodeURIComponent(link.repo_name) + "/hooks/" + hookId, { method: "DELETE" });
        } catch { /* Keep the original setup error; GitHub hook cleanup can be retried. */ }
      }
      await supabaseAdmin.from("project_github_webhooks").delete().eq("project_id", data.projectId);
      throw error;
    }
  });

export const pushProjectToGithub = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({
    projectId: z.string().uuid(),
    token: z.string().trim().max(500).optional().default(""),
    repo: z.string().trim().regex(/^(?:[A-Za-z0-9._-]{1,100}\/)?[A-Za-z0-9._-]{1,100}$/),
    branch: z.string().trim().min(1).max(255).optional(),
    message: z.string().trim().max(500).optional().default(""),
    makePrivate: z.boolean().optional().default(true),
  }).parse(input))
  .handler(async ({ data, context }) => {
    const token = await resolveGitHubAccessToken(context.supabase, context.userId, data.token);
    await assertProjectOwnership(context.supabase, data.projectId, context.userId);
    // Compare against the last successful sync only when this is the same linked
    // repository and branch. A stale baseline must never silently overwrite GitHub.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const syncDb = context.supabase as any;
    const { data: syncLink, error: syncLinkError } = await syncDb.from("project_repos")
      .select("repo_owner,repo_name,active_branch,last_synced_sha")
      .eq("project_id", data.projectId).eq("user_id", context.userId).maybeSingle();
    if (syncLinkError) throw new Error("Could not verify the last GitHub sync before pushing.");
    const [requestedOwner, requestedRepository] = data.repo.split("/");
    const requestedBranch = data.branch || syncLink?.active_branch;
    const expectedBaseSha = syncLink &&
      syncLink.repo_owner.toLowerCase() === requestedOwner?.toLowerCase() &&
      syncLink.repo_name.toLowerCase() === requestedRepository?.toLowerCase() &&
      syncLink.active_branch === requestedBranch
        ? syncLink.last_synced_sha
        : null;
    const files = await loadProjectSourceFiles(context.supabase, data.projectId, context.userId);
    const { data: assetRows, error: assetError } = await context.supabase
      .from("agent_project_assets")
      .select("file_path,storage_path,size_bytes")
      .eq("project_id", data.projectId)
      .eq("user_id", context.userId);
    if (assetError) throw new Error("Could not load project binary assets for GitHub push.");
    const binaryAssets: { path: string; buffer: Buffer }[] = [];
    for (const asset of (assetRows ?? []).filter((item) => !isInternalRuntimeProjectPath(item.file_path))) {
      binaryAssets.push({ path: asset.file_path, buffer: await downloadStoredProjectAsset(context.supabase, asset) });
    }
    if (!Object.keys(files).length && !binaryAssets.length) throw new Error("This project has no saved files to push.");
    await assertBuilderResourcePolicy(context.supabase, context.userId, files, undefined, binaryAssets.map((asset) => asset.buffer.byteLength));
    try {
      const { pushToGithub } = await import("./agent.server");
      const pushed = await pushToGithub({
        token, repo: data.repo, files, binaryAssets, ...(requestedBranch ? { branch: requestedBranch } : {}), expectedBaseSha,
        message: data.message || "feat: update project from DevStudio", makePrivate: data.makePrivate, storageOnly: true,
      });
      const [owner, repository] = data.repo.split("/");
      if (!owner || !repository) throw new Error("The GitHub repository name is invalid.");
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const db = context.supabase as any;
      const { data: syncedProject, error: syncedProjectError } = await db.from("agent_projects")
        .select("file_revision").eq("id", data.projectId).eq("user_id", context.userId).single();
      if (syncedProjectError || !syncedProject) throw new Error("GitHub push succeeded, but the current project revision could not be verified.");
      const { error: linkError } = await db.from("project_repos").upsert({
        project_id: data.projectId, user_id: context.userId, repo_owner: owner, repo_name: repository,
        default_branch: pushed.defaultBranch || pushed.branch, active_branch: pushed.branch, last_synced_sha: pushed.commitSha,
        last_synced_file_revision: syncedProject.file_revision,
        storage_provider: "github",
        updated_at: new Date().toISOString(),
      }, { onConflict: "project_id" });
      if (linkError) throw new Error("GitHub push succeeded, but sync metadata could not be saved. Refresh repository status before pushing again.");
      return { ok: true as const, ...pushed };
    } catch (error) {
      return { ok: false as const, error: error instanceof Error ? getAgentErrorMessage(error) : "Push failed" };
    }
  });

type BuilderResourceLimits = {
  maxFiles: number;
  maxProjectMb: number;
  maxFileMb: number;
  maxPromptChars: number;
};

async function getBuilderResourceLimits(
  supabase: typeof import("@/integrations/supabase/client").supabase,
  userId: string,
): Promise<BuilderResourceLimits> {
  const userRoles = await getUserRoles(supabase, userId);
  if (userRoles.has("admin")) {
    return { maxFiles: 0, maxProjectMb: 0, maxFileMb: 0, maxPromptChars: 0 };
  }

  const { data: settings, error } = await supabase
    .from("site_settings")
    .select("site_branding_settings")
    .eq("id", 1)
    .single();
  if (error) throw new Error("Could not load the administrator's Builder resource policy.");

  const root = settings.site_branding_settings && typeof settings.site_branding_settings === "object" && !Array.isArray(settings.site_branding_settings)
    ? settings.site_branding_settings as Record<string, unknown> : {};
  const limits = root.builderLimits && typeof root.builderLimits === "object" && !Array.isArray(root.builderLimits)
    ? root.builderLimits as Record<string, unknown> : {};
  const numberLimit = (key: string) => {
    const value = Number(limits[key] ?? 0);
    return Number.isSafeInteger(value) && value > 0 ? value : 0;
  };

  return {
    maxFiles: numberLimit("maxFiles"),
    maxProjectMb: numberLimit("maxProjectMb"),
    maxFileMb: numberLimit("maxFileMb"),
    maxPromptChars: numberLimit("maxPromptChars"),
  };
}

async function assertBuilderResourcePolicy(
  supabase: typeof import("@/integrations/supabase/client").supabase,
  userId: string,
  files: Record<string, string>,
  prompt?: string,
  binaryAssetSizes: number[] = [],
) {
  const limits = await getBuilderResourceLimits(supabase, userId);
  const entries = Object.entries(files);
  const textSizes = entries.map(([, content]) => Buffer.byteLength(content, "utf8"));
  const totalFiles = entries.length + binaryAssetSizes.length;
  const totalBytes = [...textSizes, ...binaryAssetSizes].reduce((sum, size) => sum + size, 0);

  if (limits.maxFiles && totalFiles > limits.maxFiles) throw new Error("This project exceeds the administrator-configured file-count allowance.");
  if (limits.maxProjectMb && totalBytes > limits.maxProjectMb * 1_000_000) throw new Error("This project exceeds the administrator-configured project-size allowance.");
  if (limits.maxFileMb && [...textSizes, ...binaryAssetSizes].some((size) => size > limits.maxFileMb * 1_000_000)) throw new Error("A project file exceeds the administrator-configured per-file allowance.");
  if (limits.maxPromptChars && prompt && prompt.length > limits.maxPromptChars) throw new Error("This request exceeds the administrator-configured prompt length.");
}

async function loadProjectSourceFiles(
  supabase: typeof import("@/integrations/supabase/client").supabase,
  projectId: string,
  userId: string,
): Promise<Record<string, string>> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data: ownerRoles, error: ownerRolesError } = await supabaseAdmin
    .from("user_roles").select("role").eq("user_id", userId);
  if (ownerRolesError) throw new Error("Could not verify project storage permissions.");
  const ownerUsesDrive = !(ownerRoles ?? []).some((row) => row.role === "admin" || row.role === "developer" || row.role === "creator");

  const { data: projectMeta, error: metaError } = await supabase
    .from("agent_projects")
    .select("file_storage_ready_at,files")
    .eq("id", projectId)
    .eq("user_id", userId)
    .maybeSingle();
  if (metaError) throw new Error("Could not verify the saved project file snapshot.");

  // GitHub-backed projects intentionally do not duplicate source text in
  // Supabase. Restore the terminal workspace from the linked private repo first.
  const { data: repoLink, error: repoLinkError } = await supabase
    .from("project_repos")
    .select("storage_provider")
    .eq("project_id", projectId)
    .eq("user_id", userId)
    .maybeSingle();
  if (repoLinkError) throw new Error("Could not verify the project's GitHub storage link.");
  if (repoLink?.storage_provider === "github") {
    const github = await loadProjectFilesFromGitHub({ data: { projectId } });
    if (github.handled && github.files && Object.keys(github.files).length > 0) {
      return github.files;
    }
  }

  const readRows = async () => {
    const allRows: { file_path: string; content: string }[] = [];
    const pageSize = 500;
    for (let offset = 0; ; offset += pageSize) {
      const { data, error } = await supabase
        .from("agent_project_files")
        .select("file_path,content")
        .eq("project_id", projectId)
        .eq("user_id", userId)
        .order("file_path", { ascending: true })
        .range(offset, offset + pageSize - 1);
      if (error) throw new Error("Could not load the saved project files.");
      allRows.push(...(data ?? []));
      if (!data || data.length < pageSize) break;
    }
    return allRows
      .filter((row) => !isInternalRuntimeProjectPath(row.file_path))
      .map((row) => [row.file_path, row.content] as const);
  };

  // This marker means Supabase rows are authoritative, including an intentional
  // empty save. Never prefer an older Drive manifest once it has been set.
  if (projectMeta?.file_storage_ready_at) {
    return Object.fromEntries(await readRows());
  }

  if (ownerUsesDrive) {
    try {
      const { downloadPlatformDriveFile } = await import("./platform-storage.server");
      const stored = await downloadPlatformDriveFile("Users/" + userId + "/Projects/" + projectId + "/project-files.json");
      const parsed: unknown = JSON.parse(new TextDecoder().decode(stored.bytes));
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("The Drive project manifest is invalid.");
      return Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, string] =>
        typeof entry[1] === "string" && !isInternalRuntimeProjectPath(entry[0]),
      ));
    } catch (error) {
      const message = getAgentErrorMessage(error);
      if (!/Drive file not found/i.test(message)) {
        throw new Error("Google Drive is unavailable. Project files were not loaded from Supabase. " + message);
      }
    }
  }

  const legacy = projectMeta?.files;
  const recoveredSnapshot =
    legacy && typeof legacy === "object" && !Array.isArray(legacy)
      ? Object.fromEntries(Object.entries(legacy).filter((entry): entry is [string, string] =>
          typeof entry[1] === "string" && !isInternalRuntimeProjectPath(entry[0]),
        ))
      : {};
  if (Object.keys(recoveredSnapshot).length) return recoveredSnapshot;
  return Object.fromEntries(await readRows());
}

async function downloadStoredProjectAsset(
  supabase: typeof import("@/integrations/supabase/client").supabase,
  asset: { storage_path: string; file_path: string },
) {
  if (asset.storage_path.startsWith("Users/")) {
    const { downloadPlatformDriveFile } = await import("./platform-storage.server");
    const result = await downloadPlatformDriveFile(asset.storage_path);
    return Buffer.from(result.bytes);
  }
  const { data: blob, error } = await supabase.storage.from("builder-project-assets").download(asset.storage_path);
  if (error || !blob) throw new Error("Could not restore project asset " + asset.file_path + ": " + (error?.message ?? "asset unavailable"));
  return Buffer.from(await blob.arrayBuffer());
}

export const startAgentTerminal = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({
    projectId: z.string().uuid(),
    username: z.string().trim().min(1).max(39).regex(/^[a-zA-Z0-9_-]+$/).optional(),
    cli: z.enum(["kilo", "opencode", "aider"]).optional(),
    provider: z.enum(["instabox", "daytona", "upstash", "codespaces"]).default("instabox"),
  }).parse(input))
  .handler(async ({ data, context }) => {
    const ownerUserId = await assertProjectOwnership(context.supabase, data.projectId, context.userId);
    if (data.provider === "codespaces") {
      const { startGitHubCodespaceTerminalForProject } = await import("./github-codespaces.functions");
      return startGitHubCodespaceTerminalForProject(context.userId, data.projectId);
    }
    const files = await loadProjectSourceFiles(context.supabase, data.projectId, ownerUserId);
    if (!Object.keys(files).length) throw new Error("This project has no saved source files for the terminal.");
    await assertBuilderResourcePolicy(context.supabase, context.userId, files);
    const { data: savedAssets, error: assetQueryError } = await context.supabase
      .from("agent_project_assets")
      .select("file_path, storage_path, mime_type, sha256")
      .eq("project_id", data.projectId)
      .eq("user_id", ownerUserId);
    if (assetQueryError) throw new Error("Could not load the project's saved binary assets: " + assetQueryError.message);
    const restorableAssets = (savedAssets ?? []).filter((item) => !isInternalRuntimeProjectPath(item.file_path) && !isSensitiveProjectPath(item.file_path));
    const binaryAssets: { filePath: string; buffer: Buffer; mimeType: string; sha256: string }[] = [];
    for (let index = 0; index < restorableAssets.length; index += 6) {
      binaryAssets.push(...await Promise.all(restorableAssets.slice(index, index + 6).map(async (asset) => ({
        filePath: asset.file_path,
        buffer: await downloadStoredProjectAsset(context.supabase, asset),
        mimeType: asset.mime_type,
        sha256: asset.sha256,
      }))));
    }
    await assertBuilderResourcePolicy(
      context.supabase,
      context.userId,
      files,
      undefined,
      binaryAssets.map((asset) => asset.buffer.byteLength),
    );

    const { data: settings, error: settingsError } = await context.supabase
      .from("site_settings").select("site_branding_settings").eq("id", 1).single();
    if (settingsError) throw new Error("Could not load the administrator's terminal policy.");
    const root = settings.site_branding_settings && typeof settings.site_branding_settings === "object" && !Array.isArray(settings.site_branding_settings)
      ? settings.site_branding_settings as Record<string, unknown> : {};
    const terminal = root.terminalSettings && typeof root.terminalSettings === "object" && !Array.isArray(root.terminalSettings)
      ? root.terminalSettings as Record<string, unknown> : {};
    const configuredClis = Array.isArray(terminal.enabledClis)
      ? terminal.enabledClis.filter((value): value is string => typeof value === "string" && ["kilo", "opencode", "aider"].includes(value))
      : ["kilo", "opencode", "aider"];
    const enabledClis = configuredClis.length ? configuredClis : ["kilo", "opencode", "aider"];
    const defaultCli = typeof terminal.defaultCli === "string" && enabledClis.includes(terminal.defaultCli)
      ? terminal.defaultCli : (enabledClis[0] ?? "kilo");
    const cli = data.cli ?? defaultCli;
    if (!enabledClis.includes(cli)) throw new Error("This coding CLI is not enabled by the administrator.");
    if (data.provider === "daytona") {
      const { getUserDevStudioProviderCredential } = await import("./devstudio-provider-credentials.server");
      const credential = await getUserDevStudioProviderCredential(context.userId, "daytona");
      if (!credential?.apiKey) throw new Error("The shared Daytona runtime is not configured. Ask the site administrator to set DAYTONA_API_KEY in Vercel.");
      const { startDaytonaProjectTerminal, daytonaTerminalSandboxName } = await import("./daytona-terminal.server");
      const terminalName = daytonaTerminalSandboxName(context.userId, data.projectId, "daytona1", randomUUID());
      const { assertSharedMachineAllowed, recordSharedMachine, sharedIdleMinutes, sharedLifetimeMinutes } = await import("./studio-usage.server");
      const allowance = await assertSharedMachineAllowed(context.userId);
      const idleTimeoutMinutes = sharedIdleMinutes(terminal.idleTimeoutMinutes, allowance.unlimited);
      const session = await startDaytonaProjectTerminal(
        terminalName, files, data.username ?? "ExpertsTeam", cli as "kilo" | "opencode" | "aider",
        binaryAssets, {}, "daytona1", idleTimeoutMinutes, credential.apiKey, sharedLifetimeMinutes(allowance),
      );
      await recordSharedMachine({ userId: context.userId, projectId: data.projectId, machineName: terminalName, kind: "agent", event: "start" });
      return session;
    }

    if (data.provider === "upstash") {
      const { startUpstashBoxProjectTerminal } = await import("./upstash-box-terminal.server");
      return startUpstashBoxProjectTerminal(
        context.userId, data.projectId, files, data.username ?? "ExpertsTeam",
        cli as "kilo" | "opencode" | "aider", binaryAssets,
      );
    }

    // Expert Agent runs in the user's connected InstaBox workspace. The separate Terminal tab uses the browser WebContainer.
    const instabox = await import("./instabox-terminal.server");
    return instabox.startInstaBoxProjectTerminal(
      context.userId, data.projectId, files, data.username ?? "ExpertsTeam",
      cli as "kilo" | "opencode" | "aider", binaryAssets,
    );
  });

export const touchAgentTerminal = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({
    projectId: z.string().uuid(),
    sandboxName: z.string().min(20).max(80),
  }).parse(input))
  .handler(async ({ data, context }) => {
    await assertProjectOwnership(context.supabase, data.projectId, context.userId);
    if (data.sandboxName.startsWith("codespaces:")) {
      return (await import("./github-codespaces.functions")).touchGitHubCodespaceTerminal(context.userId, data.projectId);
    }
    if (data.sandboxName.startsWith("upstash:")) {
      return (await import("./upstash-box-terminal.server")).touchUpstashBoxTerminalSession(
        context.userId, data.projectId, data.sandboxName.slice("upstash:".length),
      );
    }
    if (!data.sandboxName.startsWith("instabox:")) {
      const { getUserDevStudioProviderCredential } = await import("./devstudio-provider-credentials.server");
      const credential = await getUserDevStudioProviderCredential(context.userId, "daytona");
      if (!credential?.apiKey) throw new Error("The shared Daytona runtime is not configured. Ask the site administrator to set DAYTONA_API_KEY in Vercel.");
      const { assertDaytonaTerminalSandboxName, touchDaytonaProjectTerminal } = await import("./daytona-terminal.server");
      return touchDaytonaProjectTerminal(assertDaytonaTerminalSandboxName(context.userId, data.sandboxName, data.projectId), credential.apiKey);
    }
    return (await import("./instabox-terminal.server")).touchInstaBoxTerminalSession(
      context.userId, data.projectId, data.sandboxName.slice("instabox:".length),
    );
  });

/** Counts the time of a connected shared machine, and ends it when the monthly allowance is used. */
export const recordAgentMachineTime = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({
    projectId: z.string().uuid(),
    sandboxName: z.string().min(20).max(80).regex(/^[^:]+$/),
  }).parse(input))
  .handler(async ({ data, context }) => {
    await assertProjectOwnership(context.supabase, data.projectId, context.userId);
    const { assertDaytonaTerminalSandboxName, stopDaytonaProjectTerminal } = await import("./daytona-terminal.server");
    const machineName = assertDaytonaTerminalSandboxName(context.userId, data.sandboxName, data.projectId);
    const { recordSharedMachine } = await import("./studio-usage.server");
    const run = { userId: context.userId, projectId: data.projectId, machineName, kind: "agent" as const };
    const allowance = await recordSharedMachine({ ...run, event: "beat" });
    if (allowance.reason !== "plan" && allowance.reason !== "platform") {
      return { ended: false, minutesLeft: allowance.minutesLeft, message: "" };
    }
    const { getUserDevStudioProviderCredential } = await import("./devstudio-provider-credentials.server");
    const credential = await getUserDevStudioProviderCredential(context.userId, "daytona");
    await stopDaytonaProjectTerminal(machineName, credential?.apiKey);
    await recordSharedMachine({ ...run, event: "end" });
    const { machineLimitMessage } = await import("./studio-plans");
    return { ended: true, minutesLeft: 0, message: machineLimitMessage(allowance.reason) };
  });

export const pushAgentTerminalFiles = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({
    projectId: z.string().uuid(),
    sandboxName: z.string().min(20).max(80),
    files: z.record(z.string(), z.string()).refine((files) => Object.keys(files).length <= 500, "Too many files to sync."),
    deletePaths: z.array(z.string().min(1).max(500)).max(500).default([]),
  }).parse(input))
  .handler(async ({ data, context }) => {
    await assertProjectOwnership(context.supabase, data.projectId, context.userId);
    const totalBytes = Object.values(data.files).reduce((sum, value) => sum + Buffer.byteLength(value, "utf8"), 0);
    if (totalBytes > 12 * 1024 * 1024) throw new Error("Editor sync exceeds the 12 MiB session limit. Save smaller file changes and retry.");
    if (data.sandboxName.startsWith("codespaces:")) {
      const result = await (await import("./github-codespaces.functions")).writeGitHubCodespaceProjectFiles(context.userId, data.projectId, data.files, data.deletePaths);
      return { synced: Object.keys(data.files).length, ...result };
    }
    if (data.sandboxName.startsWith("upstash:")) {
      const result = await (await import("./upstash-box-terminal.server")).writeUpstashBoxTerminalFiles(
        context.userId, data.projectId, data.sandboxName.slice("upstash:".length), data.files, [], data.deletePaths,
      );
      return { synced: Object.keys(data.files).length, ...result };
    }
    if (!data.sandboxName.startsWith("instabox:")) {
      const { getUserDevStudioProviderCredential } = await import("./devstudio-provider-credentials.server");
      const credential = await getUserDevStudioProviderCredential(context.userId, "daytona");
      if (!credential?.apiKey) throw new Error("Your Daytona connection is missing. Reconnect it before syncing files.");
      const { assertDaytonaTerminalSandboxName, patchDaytonaProjectFiles } = await import("./daytona-terminal.server");
      const name = assertDaytonaTerminalSandboxName(context.userId, data.sandboxName, data.projectId);
      const result = await patchDaytonaProjectFiles(name, data.files, data.deletePaths, credential.apiKey);
      return { synced: Object.keys(data.files).length, ...result };
    }
    const result = await (await import("./instabox-terminal.server")).writeInstaBoxTerminalFiles(
      context.userId, data.projectId, data.sandboxName.slice("instabox:".length), data.files, [], data.deletePaths,
    );
    return { synced: Object.keys(data.files).length, ...result };
  });

export const syncAgentTerminalFiles = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({ projectId: z.string().uuid(), sandboxName: z.string().min(20).max(80) }).parse(input))
  .handler(async ({ data, context }) => {
    let stage = "checking project ownership";
    try {
      const ownerUserId = await assertProjectOwnership(context.supabase, data.projectId, context.userId);
      const snapshot = data.sandboxName.startsWith("codespaces:")
        ? await (await import("./github-codespaces.functions")).readGitHubCodespaceProjectFiles(context.userId, data.projectId)
        : data.sandboxName.startsWith("upstash:")
          ? await (await import("./upstash-box-terminal.server")).readUpstashBoxTerminalFiles(context.userId, data.projectId, data.sandboxName.slice("upstash:".length))
          : data.sandboxName.startsWith("instabox:")
            ? await (await import("./instabox-terminal.server")).readInstaBoxTerminalFiles(context.userId, data.projectId, data.sandboxName.slice("instabox:".length))
            : await (async () => {
            const { assertDaytonaTerminalSandboxName, readDaytonaProjectFiles } = await import("./daytona-terminal.server");
            stage = "reading files from your Daytona workspace";
            const { getUserDevStudioProviderCredential } = await import("./devstudio-provider-credentials.server");
            const credential = await getUserDevStudioProviderCredential(context.userId, "daytona");
            if (!credential?.apiKey) throw new Error("Your Daytona connection is missing. Reconnect it before syncing files.");
            return readDaytonaProjectFiles(assertDaytonaTerminalSandboxName(context.userId, data.sandboxName, data.projectId), 0, credential.apiKey);
          })();
      const safeBinaryAssets = snapshot.binaryAssets.filter((asset) => !isInternalRuntimeProjectPath(asset.filePath));
      stage = "checking project storage limits";
      await assertBuilderResourcePolicy(context.supabase, context.userId, snapshot.files, undefined, safeBinaryAssets.map((asset) => asset.buffer.byteLength));

      stage = "verifying your project storage permissions";
      const { data: ownerRoles, error: ownerRolesError } = await (await import("@/integrations/supabase/client.server")).supabaseAdmin
        .from("user_roles").select("role").eq("user_id", ownerUserId);
      if (ownerRolesError) throw new Error("Could not verify project storage permissions.");
      const useDrive = ownerUserId === context.userId && !(ownerRoles ?? []).some((row) => row.role === "admin" || row.role === "developer" || row.role === "creator");
      stage = "loading the existing binary asset index";
      const { data: previousAssets, error: previousAssetsError } = await context.supabase
        .from("agent_project_assets").select("file_path,storage_path,sha256")
        .eq("project_id", data.projectId).eq("user_id", ownerUserId);
      if (previousAssetsError) throw new Error("Could not load existing project assets: " + previousAssetsError.message);
      const previousByPath = new Map((previousAssets ?? []).map((asset) => [asset.file_path, asset]));
      const nextAssetRows: Array<{
        project_id: string;
        user_id: string;
        file_path: string;
        storage_path: string;
        mime_type: string;
        size_bytes: number;
        sha256: string;
      }> = [];
      const uploadedStoragePaths: string[] = [];
      const uploadedDrivePaths: string[] = [];
      let changedAssetCount = 0;
      const { uploadPlatformDriveFile, deletePlatformDriveFile } = await import("./platform-storage.server");
      try {
        for (const asset of safeBinaryAssets) {
          const previous = previousByPath.get(asset.filePath);
          if (previous?.sha256 === asset.sha256) continue;
          stage = "uploading binary asset " + asset.filePath;
          if (useDrive) {
            const storagePath = "Users/" + ownerUserId + "/Projects/" + data.projectId + "/Assets/" + asset.filePath;
            await uploadPlatformDriveFile({ objectPath: storagePath, bytes: asset.buffer, mimeType: asset.mimeType, category: "builder-project-asset", ownerUserId, projectId: data.projectId, visibility: "private" });
            uploadedDrivePaths.push(storagePath);
            nextAssetRows.push({ project_id: data.projectId, user_id: ownerUserId, file_path: asset.filePath, storage_path: storagePath, mime_type: asset.mimeType, size_bytes: asset.buffer.byteLength, sha256: asset.sha256 });
          } else {
            const storagePath = ownerUserId + "/" + data.projectId + "/" + crypto.randomUUID() + "/" + asset.filePath;
            const { error: uploadError } = await context.supabase.storage.from("builder-project-assets")
              .upload(storagePath, asset.buffer, { contentType: asset.mimeType, upsert: false });
            if (uploadError) throw new Error("Could not save binary asset " + asset.filePath + ": " + uploadError.message);
            uploadedStoragePaths.push(storagePath);
            nextAssetRows.push({ project_id: data.projectId, user_id: ownerUserId, file_path: asset.filePath, storage_path: storagePath, mime_type: asset.mimeType, size_bytes: asset.buffer.byteLength, sha256: asset.sha256 });
          }
        }
        if (nextAssetRows.length) {
          stage = "saving binary asset metadata";
          const { error: upsertError } = await context.supabase.from("agent_project_assets")
            .upsert(nextAssetRows, { onConflict: "project_id,file_path" });
          if (upsertError) throw new Error("Could not save binary asset metadata: " + upsertError.message);
        }
        stage = "removing deleted binary asset records";
        const retained = new Set(safeBinaryAssets.map((asset) => asset.filePath));
        const stale = (previousAssets ?? []).filter((asset) => !retained.has(asset.file_path));
        changedAssetCount = nextAssetRows.length + stale.length;
        if (stale.length) {
          const { error: deleteError } = await context.supabase.from("agent_project_assets")
            .delete().eq("project_id", data.projectId).eq("user_id", ownerUserId)
            .in("file_path", stale.map((asset) => asset.file_path));
          if (deleteError) throw new Error("Could not remove deleted asset records: " + deleteError.message);
        }
        stage = "cleaning up replaced binary assets";
        const oldRows = (previousAssets ?? []).filter((asset) =>
          !retained.has(asset.file_path) || nextAssetRows.some((row) => row.file_path === asset.file_path));
        const oldDrive = oldRows.filter((row) => row.storage_path.startsWith("Users/" + ownerUserId + "/Projects/" + data.projectId + "/Assets/"));
        for (const old of oldDrive) {
          if (!uploadedDrivePaths.includes(old.storage_path)) await deletePlatformDriveFile(old.storage_path);
        }
        const oldSupabase = oldRows.filter((row) => !row.storage_path.startsWith("Users/"));
        if (oldSupabase.length) {
          const { error: removeError } = await context.supabase.storage.from("builder-project-assets").remove(oldSupabase.map((row) => row.storage_path));
          if (removeError) console.warn("[Agent Studio] Old binary asset cleanup failed:", removeError.message);
        }
      } catch (error) {
        if (uploadedStoragePaths.length) await context.supabase.storage.from("builder-project-assets").remove(uploadedStoragePaths);
        for (const objectPath of uploadedDrivePaths) { try { await deletePlatformDriveFile(objectPath); } catch { /* preserve original failure */ } }
        throw error;
      }
      return { files: snapshot.files, binaryAssetCount: safeBinaryAssets.length, binaryAssetsChanged: changedAssetCount > 0 };
    } catch (error) {
      const reason = getAgentErrorMessage(error);
      const providerLabel = data.sandboxName.startsWith("codespaces:") ? "GitHub Codespaces" : data.sandboxName.startsWith("upstash:") ? "Upstash Box" : data.sandboxName.startsWith("instabox:") ? "InstaBox" : "Daytona";
      console.error("[Agent Studio] " + providerLabel + " file sync failed during " + stage + ":", error);
      throw new Error(providerLabel + " file sync failed while " + stage + ". " + reason);
    }
  });

const nodeDeploymentRequest = z.object({ projectId: z.string().uuid(), recordDeployment: z.boolean().optional() });

/**
 * Node.js API deployments run as a production process in a project-isolated
 * Daytona sandbox. The returned public preview URL is recorded as the app's
 * production deployment; the Admin idle timeout controls its lifecycle.
 */
export const deployNodeProjectToDaytona = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => nodeDeploymentRequest.parse(input))
  .handler(async ({ data, context }) => {
    const ownerUserId = await assertProjectOwnership(context.supabase, data.projectId, context.userId);
    const { data: project, error: projectError } = await context.supabase
      .from("agent_projects").select("id,name,framework,slug,published,deployment_url,daytona_deployment_account")
      .eq("id", data.projectId).eq("user_id", ownerUserId).single();
    if (projectError || !project) throw new Error("Project not found or access denied.");
    if (!["node", "node.js", "nodejs"].includes(String(project.framework).toLowerCase())) {
      throw new Error("This deployment target is reserved for Node.js API projects.");
    }

    const files = await loadProjectSourceFiles(context.supabase, data.projectId, ownerUserId);
    if (!Object.keys(files).length) throw new Error("Add your Node.js API source files before deploying.");
    let manifest: { scripts?: Record<string, string> };
    try { manifest = JSON.parse(files["package.json"] ?? "{}") as { scripts?: Record<string, string> }; }
    catch { throw new Error("package.json is invalid. Fix it before deploying the Node.js server."); }
    if (!manifest.scripts?.start) {
      throw new Error('Add a production "start" script to package.json, for example: "start": "node index.js".');
    }

    await assertBuilderResourcePolicy(context.supabase, context.userId, files);
    const { data: assetRows, error: assetError } = await context.supabase
      .from("agent_project_assets").select("file_path,storage_path,mime_type,sha256")
      .eq("project_id", data.projectId).eq("user_id", ownerUserId);
    if (assetError) throw new Error("Could not load the Node.js project's binary assets: " + assetError.message);
    const binaryAssets: Array<{ filePath: string; buffer: Buffer; mimeType: string; sha256: string }> = [];
    for (const asset of (assetRows ?? []).filter((item) => !isInternalRuntimeProjectPath(item.file_path))) {
      binaryAssets.push({
        filePath: asset.file_path, buffer: await downloadStoredProjectAsset(context.supabase, asset),
        mimeType: asset.mime_type, sha256: asset.sha256,
      });
    }
    await assertBuilderResourcePolicy(
      context.supabase, context.userId, files, undefined,
      binaryAssets.map((asset) => asset.buffer.byteLength),
    );

    const [{ loadProjectEnvironment }, { supabaseAdmin }] = await Promise.all([
      import("./project-secrets.server"),
      import("@/integrations/supabase/client.server"),
    ]);
    const secretsClient = supabaseAdmin as unknown as Parameters<typeof loadProjectEnvironment>[0];
    const projectEnvironment = await loadProjectEnvironment(secretsClient, ownerUserId, data.projectId);
    const { data: settings, error: settingsError } = await context.supabase
      .from("site_settings").select("site_branding_settings").eq("id", 1).single();
    if (settingsError) throw new Error("Could not load the administrator's server lifecycle policy.");
    const settingsRoot = settings.site_branding_settings && typeof settings.site_branding_settings === "object" && !Array.isArray(settings.site_branding_settings)
      ? settings.site_branding_settings as Record<string, unknown> : {};
    const terminalSettings = settingsRoot.terminalSettings && typeof settingsRoot.terminalSettings === "object" && !Array.isArray(settingsRoot.terminalSettings)
      ? settingsRoot.terminalSettings as Record<string, unknown> : {};
    const { assertSharedMachineAllowed, recordSharedMachine, sharedIdleMinutes, sharedLifetimeMinutes } = await import("./studio-usage.server");
    const allowance = await assertSharedMachineAllowed(context.userId);
    const idleTimeoutMinutes = sharedIdleMinutes(terminalSettings.idleTimeoutMinutes, allowance.unlimited);

    const roleSet = await getUserRoles(context.supabase, context.userId);
    const roleMap = {
      creator: roleSet.has("creator"),
      admin: roleSet.has("admin"),
      developer: roleSet.has("developer"),
    };
    const rank = roleMap.creator ? "creator" : roleMap.admin ? "admin" : roleMap.developer ? "developer" : "member";
    const defaultRouting = {
      creator: { accounts: ["daytona1", "daytona2"], defaultAccount: "daytona1" },
      admin: { accounts: ["daytona1", "daytona2"], defaultAccount: "daytona1" },
      developer: { accounts: ["daytona1", "daytona2"], defaultAccount: "daytona1" },
      member: { accounts: ["daytona1", "daytona2"], defaultAccount: "daytona1" },
    };
    const savedRouting = terminalSettings.rankRouting && typeof terminalSettings.rankRouting === "object" && !Array.isArray(terminalSettings.rankRouting)
      ? terminalSettings.rankRouting as Record<string, unknown> : {};
    const rawPolicy = savedRouting[rank] && typeof savedRouting[rank] === "object" && !Array.isArray(savedRouting[rank])
      ? savedRouting[rank] as Record<string, unknown> : defaultRouting[rank as keyof typeof defaultRouting];
    const requestedAccounts = Array.isArray(rawPolicy.accounts)
      ? rawPolicy.accounts.filter((value): value is string => value === "daytona1" || value === "daytona2")
      : ["daytona1", "daytona2"];
    const allowedAccounts = requestedAccounts.length ? requestedAccounts : ["daytona1", "daytona2"];
    const preferred = rawPolicy.defaultAccount === "daytona2" ? "daytona2" : "daytona1";
    const accountOrder = [preferred, ...allowedAccounts.filter((account) => account !== preferred)]
      .filter((account, index, all) => allowedAccounts.includes(account) && all.indexOf(account) === index);
    const configuredAccounts = accountOrder.filter((account) =>
      account === "daytona1" ? Boolean(process.env.DAYTONA_API_KEY?.trim()) : Boolean(process.env.DAYTONA_API_KEY_2?.trim()),
    );
    if (!configuredAccounts.length) throw new Error("No Daytona account assigned to your rank is configured on the server.");

    const { startDaytonaProjectPreview, deleteDaytonaProjectPreview } = await import("./daytona-terminal.server");
    const failures: string[] = [];
    let server: Awaited<ReturnType<typeof startDaytonaProjectPreview>> | null = null;
    let selectedAccount: "daytona1" | "daytona2" | null = null;
    for (const accountId of configuredAccounts as ("daytona1" | "daytona2")[]) {
      try {
        server = await startDaytonaProjectPreview(
          data.projectId, files, projectEnvironment, binaryAssets,
          { preferProduction: true, idleTimeoutMinutes, accountId, lifetimeMinutes: sharedLifetimeMinutes(allowance) },
        );
        selectedAccount = accountId;
        break;
      } catch (error) {
        failures.push(accountId + ": " + (getAgentErrorMessage(error)));
        await deleteDaytonaProjectPreview(data.projectId, accountId).catch(() => undefined);
      }
    }
    if (!server || !selectedAccount) throw new Error("All Daytona accounts assigned to your rank failed. " + failures.join(" | "));
    await recordSharedMachine({ userId: context.userId, projectId: data.projectId, machineName: "server:" + data.projectId, kind: "server", event: "fixed", seconds: SERVER_START_MINUTES * 60 })
      .catch((error) => console.warn("[Agent Studio] Could not record server time:", error));

    const { error: accountUpdateError } = await context.supabase.from("agent_projects")
      .update({ daytona_deployment_account: selectedAccount })
      .eq("id", data.projectId).eq("user_id", ownerUserId);
    if (accountUpdateError) {
      await deleteDaytonaProjectPreview(data.projectId, selectedAccount).catch(() => undefined);
      throw new Error("The Node.js server started, but its Daytona account assignment could not be saved: " + accountUpdateError.message);
    }

    const slug = project.slug || (baseProjectSlug(project.name).slice(0, 48).replace(/-+$/, "") + "-" + data.projectId.slice(0, 6));
    const shouldRecordDeployment = data.recordDeployment === true || !project.published || !project.deployment_url || project.deployment_url !== server.url || !project.slug;
    if (shouldRecordDeployment) {
      const releaseId = "daytona-" + new Date().toISOString().replace(/\D/g, "").slice(0, 14) + "-" + randomUUID().slice(0, 8);
      const { error: recordError } = await context.supabase.rpc("record_agent_project_deployment", {
        p_project_id: data.projectId,
        p_slug: slug,
        p_environment: "production",
        p_release_id: releaseId,
        p_deployment_url: server.url,
        p_public_url: server.url,
        p_file_count: Object.keys(files).length + binaryAssets.length,
      });
      if (recordError) {
        await deleteDaytonaProjectPreview(data.projectId, selectedAccount).catch(() => undefined);
        await context.supabase.from("agent_projects").update({ daytona_deployment_account: project.daytona_deployment_account ?? null }).eq("id", data.projectId).eq("user_id", ownerUserId);
        throw new Error("The Node.js server is running, but its production deployment could not be recorded: " + recordError.message);
      }
    }
    const previousAccount = project.daytona_deployment_account === "daytona2" ? "daytona2" : "daytona1";
    if (previousAccount !== selectedAccount) {
      await deleteDaytonaProjectPreview(data.projectId, previousAccount).catch((error) =>
        console.warn("[Agent Studio] Previous Node.js Daytona account cleanup failed:", error)
      );
    }
    return { slug, deploymentUrl: server.url, provider: "daytona" as const, idleTimeoutMinutes, accountId: selectedAccount };
  });

export const stopNodeProjectDeployment = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => nodeDeploymentRequest.parse(input))
  .handler(async ({ data, context }) => {
    const ownerUserId = await assertProjectOwnership(context.supabase, data.projectId, context.userId);
    const { data: project, error } = await context.supabase.from("agent_projects")
      .select("framework,daytona_deployment_account").eq("id", data.projectId).eq("user_id", ownerUserId).single();
    if (error || !project) throw new Error("Project not found or access denied.");
    if (!["node", "node.js", "nodejs"].includes(String(project.framework).toLowerCase())) return { stopped: true, skipped: true };
    const accountId = project.daytona_deployment_account === "daytona2" ? "daytona2" : "daytona1";
    const { deleteDaytonaProjectPreview } = await import("./daytona-terminal.server");
    const result = await deleteDaytonaProjectPreview(data.projectId, accountId);
    const { error: clearError } = await context.supabase.from("agent_projects")
      .update({ daytona_deployment_account: null }).eq("id", data.projectId).eq("user_id", ownerUserId);
    if (clearError) throw new Error("Node.js server stopped, but its Daytona account assignment could not be cleared: " + clearError.message);
    return result;
  });

export const stopAgentTerminal = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({ projectId: z.string().uuid(), sandboxName: z.string().min(20).max(80) }).parse(input))
  .handler(async ({ data, context }) => {
    await assertProjectOwnership(context.supabase, data.projectId, context.userId);
    if (data.sandboxName.startsWith("codespaces:")) return { stopped: false, persistent: true };
    if (data.sandboxName.startsWith("upstash:")) {
      return (await import("./upstash-box-terminal.server")).stopUpstashBoxTerminalSession(
        context.userId, data.projectId, data.sandboxName.slice("upstash:".length),
      );
    }
    if (data.sandboxName.startsWith("instabox:")) {
      return (await import("./instabox-terminal.server")).stopInstaBoxTerminalSession(context.userId, data.projectId, data.sandboxName.slice("instabox:".length));
    }
    const { getUserDevStudioProviderCredential } = await import("./devstudio-provider-credentials.server");
    const credential = await getUserDevStudioProviderCredential(context.userId, "daytona");
    if (!credential?.apiKey) throw new Error("Your Daytona connection is missing. Reconnect it before stopping this terminal.");
    const { assertDaytonaTerminalSandboxName, stopDaytonaProjectTerminal } = await import("./daytona-terminal.server");
    const machineName = assertDaytonaTerminalSandboxName(context.userId, data.sandboxName, data.projectId);
    const stopped = await stopDaytonaProjectTerminal(machineName, credential.apiKey);
    await (await import("./studio-usage.server")).recordSharedMachine({ userId: context.userId, projectId: data.projectId, machineName, kind: "agent", event: "end" })
      .catch((error) => console.warn("[Agent Studio] Could not close the machine time record:", error));
    return stopped;
  });


export const deleteAgentProjectTerminals = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({ projectId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    await assertProjectOwnership(context.supabase, data.projectId, context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    // The generated Supabase schema does not yet include this runtime-owned table.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const adminDb = supabaseAdmin as any;
    const { data: instaboxSessions, error: instaboxSessionError } = await adminDb.from("instabox_terminal_sessions")
      .select("machine_id").eq("user_id", context.userId).eq("project_id", data.projectId)
      .in("status", ["starting", "running", "stopped", "error", "deleting"]);
    if (instaboxSessionError) throw new Error("Could not inspect InstaBox sessions for project cleanup: " + instaboxSessionError.message);
    const instaboxResults: Array<{ machineId: string; stopped: boolean; error?: string }> = [];
    const { deleteInstaBoxTerminalSession } = await import("./instabox-terminal.server");
    for (const session of instaboxSessions ?? []) {
      try {
        const result = await deleteInstaBoxTerminalSession(context.userId, data.projectId, session.machine_id);
        instaboxResults.push({ machineId: session.machine_id, stopped: result.stopped });
      } catch (error) {
        instaboxResults.push({ machineId: session.machine_id, stopped: false, error: String(error) });
      }
    }
    const { getUserDevStudioProviderCredential } = await import("./devstudio-provider-credentials.server");
    let upstashDeletedCount = 0;
    let upstashDeleteError: string | null = null;
    try {
      const credential = await getUserDevStudioProviderCredential(context.userId, "upstash");
      if (credential?.boxApiKey) {
        const cleanup = await (await import("./upstash-box-terminal.server")).deleteUpstashBoxProjectTerminal(context.userId, data.projectId);
        upstashDeletedCount = cleanup.deleted;
      }
    } catch (error) {
      upstashDeleteError = error instanceof Error ? error.message : String(error);
    }
    const { deleteDaytonaProjectTerminals } = await import("./daytona-terminal.server");
    const userDaytona = await getUserDevStudioProviderCredential(context.userId, "daytona");
    const accounts = ([
      ["daytona1", process.env.DAYTONA_API_KEY, undefined],
      ["daytona2", process.env.DAYTONA_API_KEY_2, undefined],
      ["daytona1", userDaytona?.apiKey, userDaytona?.apiKey],
    ] as const).filter(([, key]) => Boolean(key?.trim()));
    const results = await Promise.all(accounts.map(async ([accountId, , apiKeyOverride]) => {
      try {
        const cleanup = await deleteDaytonaProjectTerminals(context.userId, data.projectId, accountId, apiKeyOverride);
        return { accountId, deleted: cleanup.deleted.length, failures: cleanup.failures };
      } catch (error) {
        return {
          accountId,
          deleted: 0,
          failures: [{ name: "project sandbox listing", error: String(error) }],
        };
      }
    }));
    let codespaceDeleted = false;
    let codespaceError: string | null = null;
    try {
      const { deleteGitHubCodespaceForProject } = await import("./github-codespaces.functions");
      codespaceDeleted = await deleteGitHubCodespaceForProject(context.userId, data.projectId);
    } catch (error) {
      codespaceError = error instanceof Error ? error.message : String(error);
    }
    return {
      deleted: results.filter((result) => result.failures.length === 0).map((result) => result.accountId),
      deletedCount: results.reduce((total, result) => total + result.deleted, 0),
      failures: results.flatMap((result) => result.failures.map((failure) => ({ ...failure, accountId: result.accountId }))),
      skippedAccounts: (["daytona1", "daytona2"] as const).filter((accountId) => !accounts.some(([configured]) => configured === accountId)),
      instaboxDeletedCount: instaboxResults.filter((item) => item.stopped).length,
      instaboxFailures: instaboxResults.filter((item) => !item.stopped),
      upstashDeletedCount,
      upstashDeleteError,
      codespaceDeleted,
      codespaceError,
    };
  });

export const refreshAgentTerminal = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({ projectId: z.string().uuid(), sandboxName: z.string().min(20).max(80) }).parse(input))
  .handler(async ({ data, context }) => {
    await assertProjectOwnership(context.supabase, data.projectId, context.userId);
    if (data.sandboxName.startsWith("codespaces:")) {
      return (await import("./github-codespaces.functions")).startGitHubCodespaceTerminalForProject(context.userId, data.projectId);
    }
    if (data.sandboxName.startsWith("instabox:")) {
      return (await import("./instabox-terminal.server")).refreshInstaBoxTerminalSession(context.userId, data.projectId, data.sandboxName.slice("instabox:".length));
    }
    if (data.sandboxName.startsWith("upstash:")) {
      return (await import("./upstash-box-terminal.server")).refreshUpstashBoxTerminalSession(
        context.userId, data.projectId, data.sandboxName.slice("upstash:".length),
      );
    }
    const { getUserDevStudioProviderCredential } = await import("./devstudio-provider-credentials.server");
    const credential = await getUserDevStudioProviderCredential(context.userId, "daytona");
    if (!credential?.apiKey) throw new Error("Your Daytona connection is missing. Reconnect it before restoring this terminal.");
    const { assertDaytonaTerminalSandboxName, refreshDaytonaProjectTerminal } = await import("./daytona-terminal.server");
    const machineName = assertDaytonaTerminalSandboxName(context.userId, data.sandboxName, data.projectId);
    const session = await refreshDaytonaProjectTerminal(machineName, credential.apiKey);
    await (await import("./studio-usage.server")).recordSharedMachine({ userId: context.userId, projectId: data.projectId, machineName, kind: "agent", event: "start" });
    return session;
  });

const aiProviderInput = z.object({
  provider: z.enum(["openai", "anthropic", "gemini", "openrouter", "groq", "together", "deepseek", "mistral", "xai", "custom"]),
  model: z.string().trim().min(1).max(160),
  baseUrl: z.string().trim().max(500).optional(),
  apiKey: z.string().trim().min(8).max(4096),
});

export const saveUserAiProvider = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => aiProviderInput.parse(input))
  .handler(async ({ data, context }) => {
    const db = context.supabase as unknown as AiProviderRpcClient;
    const { error } = await db.rpc("save_user_ai_provider_credential", {
      p_provider: data.provider,
      p_model: data.model,
      p_base_url: data.baseUrl ?? null,
      p_api_key: data.apiKey,
    });
    if (error) throw new Error("Could not securely save your AI provider: " + getAgentErrorMessage(error));
    return { connected: true, provider: data.provider, model: data.model };
  });

export const getUserAiProviderStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({}).parse(input))
  .handler(async ({ context }) => {
    const db = context.supabase as unknown as AiProviderRpcClient;
    const { data, error } = await db.rpc("get_user_ai_provider_status");
    if (error) throw new Error("Could not load AI provider settings: " + getAgentErrorMessage(error));
    const row = Array.isArray(data) ? data[0] : data;
    if (!row || typeof row !== "object") return null;
    const record = row as Record<string, unknown>;
    if (typeof record.provider !== "string" || typeof record.model !== "string") return null;
    return {
      provider: record.provider,
      model: record.model,
      updatedAt: typeof record.updated_at === "string" ? record.updated_at : null,
    };
  });

export const disconnectUserAiProvider = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({}).parse(input))
  .handler(async ({ context }) => {
    const db = context.supabase as unknown as AiProviderRpcClient;
    const { data, error } = await db.rpc("delete_user_ai_provider_credential");
    if (error) throw new Error("Could not disconnect AI provider: " + getAgentErrorMessage(error));
    return { disconnected: Boolean(data) };
  });

export const testUserAiProvider = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => aiProviderInput.parse(input))
  .handler(async ({ data }) => {
    const { generateExpertAiContent } = await import("./kilo-gateway.server");
    const response = await generateExpertAiContent({
      systemInstruction: { parts: [{ text: "You are validating an AI provider connection. Reply with a short confirmation only." }] },
      contents: [{ role: "user", parts: [{ text: "Reply exactly: ExpertsTeam AI connection successful." }] }],
      // Reasoning models spend part of this before they answer.
      generationConfig: { maxOutputTokens: 1024 },
    }, {
      fallbackToKilo: false,
      userProvider: {
        provider: data.provider,
        model: data.model,
        baseUrl: data.baseUrl ?? null,
        apiKey: data.apiKey,
      },
    });
    const message = response.candidates?.[0]?.content?.parts?.map((part) => part.text ?? "").join("").trim();
    if (!message) throw new Error("The provider returned no test response.");
    return { ok: true, message };
  });


export const scanProjectDependencyAdvisories = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({ projectId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const ownerUserId = await assertProjectOwnership(context.supabase, data.projectId, context.userId);
    const files = await loadProjectSourceFiles(context.supabase, data.projectId, ownerUserId);
    const lockfile = parseProjectDependencyLockfile(files);
    if (!lockfile) {
      return {
        status: "unsupported" as const,
        lockfileType: null,
        message: files["bun.lockb"]
          ? "This project has a binary bun.lockb file. Convert it to the text bun.lock format to scan exact package versions."
          : "No supported lockfile was found. Add package-lock.json, pnpm-lock.yaml, yarn.lock or bun.lock.",
        packagesScanned: 0,
        totalPackages: 0,
        truncated: false,
        findings: [],
        checkedAt: new Date().toISOString(),
      };
    }
    const lockfilePath = {
      npm: "package-lock.json",
      pnpm: "pnpm-lock.yaml",
      yarn: "yarn.lock",
      bun: "bun.lock",
    }[lockfile.lockfileType];
    if ((files[lockfilePath]?.length ?? 0) > 15_000_000) {
      throw new Error(lockfilePath + " is too large for an advisory scan.");
    }
    const packages = lockfile.packages;
    if (!packages.length) {
      return {
        status: "unsupported" as const,
        lockfileType: lockfile.lockfileType,
        message: "No exact package versions could be read from " + lockfilePath + ". Regenerate the lockfile with its package manager.",
        packagesScanned: 0,
        totalPackages: 0,
        truncated: false,
        findings: [],
        checkedAt: new Date().toISOString(),
      };
    }
    const selected = packages.slice(0, 500);
    const findings = [];
    for (let offset = 0; offset < selected.length; offset += 100) {
      const batch = selected.slice(offset, offset + 100);
      const response = await fetch("https://api.osv.dev/v1/querybatch", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          queries: batch.map((item) => ({
            package: { name: item.name, ecosystem: "npm" },
            version: item.version,
          })),
        }),
        signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok) {
        throw new Error("OSV dependency advisory service returned HTTP " + response.status + ". Retry the scan later.");
      }
      const payload: unknown = await response.json();
      findings.push(...mapOsvAdvisories(batch, payload));
    }
    return {
      status: "complete" as const,
      lockfileType: lockfile.lockfileType,
      message: selected.length < packages.length
        ? "The first 500 unique locked packages from " + lockfilePath + " were checked. Reduce dependencies to scan the full lockfile."
        : "Locked packages from " + lockfilePath + " checked against OSV.dev.",
      packagesScanned: selected.length,
      totalPackages: packages.length,
      truncated: selected.length < packages.length,
      findings,
      checkedAt: new Date().toISOString(),
    };
  });


/**
 * Deliver a complete, independent copy of a project to an existing account
 * identified by its exact email address. The sender keeps their original.
 */
export const copyAgentProjectByEmail = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({
    projectId: z.string().uuid(),
    recipientEmail: z.string().trim().email().max(320),
  }).parse(input))
  .handler(async ({ data, context }) => {
    const ownerId = await assertProjectOwnership(context.supabase, data.projectId, context.userId);
    if (ownerId !== context.userId) throw new Error("Only the project owner can send a project copy.");

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const email = data.recipientEmail.trim().toLowerCase();
    let recipient: { id: string; email?: string } | null = null;
    for (let page = 1; page <= 100 && !recipient; page++) {
      const { data: users, error } = await supabaseAdmin.auth.admin.listUsers({ page, perPage: 1000 });
      if (error) throw new Error("Could not find the recipient account: " + error.message);
      const match = users.users.find((candidate) => (candidate.email ?? "").toLowerCase() === email);
      if (match) recipient = { id: match.id, ...(match.email ? { email: match.email } : {}) };
      if (users.users.length < 1000) break;
    }
    if (!recipient) throw new Error("No ExpertsTeam account was found for that email address. Ask the recipient to create an account first.");
    if (recipient.id === context.userId) throw new Error("Choose a different email address; this is your own account.");

    const { data: source, error: sourceError } = await supabaseAdmin.from("agent_projects")
      .select("name,description,framework,messages,files")
      .eq("id", data.projectId).eq("user_id", context.userId).single();
    if (sourceError || !source) throw new Error("The source project could not be loaded.");

    const { data: sourceFiles, error: filesError } = await supabaseAdmin.from("agent_project_files")
      .select("file_path,content").eq("project_id", data.projectId).eq("user_id", context.userId);
    if (filesError) throw new Error("Could not read the saved project files: " + filesError.message);
    const textFiles = (sourceFiles ?? []).filter((file) =>
      !isInternalRuntimeProjectPath(file.file_path) && !isSensitiveProjectPath(file.file_path),
    );
    const legacyFiles = source.files && typeof source.files === "object" && !Array.isArray(source.files)
      ? Object.fromEntries(Object.entries(source.files as Record<string, unknown>).filter(([path, value]) =>
          typeof value === "string" && !isInternalRuntimeProjectPath(path) && !isSensitiveProjectPath(path),
        )) as Record<string, string>
      : {};
    const { data: sourceAssets, error: assetsError } = await supabaseAdmin.from("agent_project_assets")
      .select("file_path,storage_path,mime_type,size_bytes,sha256")
      .eq("project_id", data.projectId).eq("user_id", context.userId);
    if (assetsError) throw new Error("Could not inspect project assets: " + assetsError.message);

    const { data: created, error: createError } = await supabaseAdmin.from("agent_projects").insert({
      user_id: recipient.id,
      name: (source.name || "Shared project").slice(0, 100),
      description: source.description || "",
      framework: source.framework || "vite",
      files: textFiles.length ? {} : legacyFiles,
      messages: Array.isArray(source.messages) ? source.messages : [],
      published: false,
      slug: null,
      workspace_settings: {},
    }).select("id").single();
    if (createError || !created) throw new Error("Could not create the recipient's project copy: " + (createError?.message ?? "project not created"));

    const copiedStoragePaths: string[] = [];
    try {
      if (textFiles.length) {
        for (let offset = 0; offset < textFiles.length; offset += 100) {
          const batch = textFiles.slice(offset, offset + 100).map((file) => ({
            project_id: created.id,
            user_id: recipient!.id,
            file_path: file.file_path,
            content: file.content,
          }));
          const { error } = await supabaseAdmin.from("agent_project_files").insert(batch);
          if (error) throw new Error("Could not copy source files: " + error.message);
        }
        const { error } = await supabaseAdmin.from("agent_projects")
          .update({ file_storage_ready_at: new Date().toISOString() })
          .eq("id", created.id).eq("user_id", recipient.id);
        if (error) throw new Error("Could not finalize the recipient's project files: " + error.message);
      }

      const copiedAssets: Array<{
        project_id: string; user_id: string; file_path: string; storage_path: string;
        mime_type: string; size_bytes: number; sha256: string;
      }> = [];
      for (const asset of (sourceAssets ?? []).filter((item) =>
        !isInternalRuntimeProjectPath(item.file_path) && !isSensitiveProjectPath(item.file_path),
      )) {
        const { data: blob, error: downloadError } = await supabaseAdmin.storage
          .from("builder-project-assets").download(asset.storage_path);
        if (downloadError || !blob) throw new Error("Could not read asset " + asset.file_path + ": " + (downloadError?.message ?? "asset unavailable"));
        const storagePath = recipient.id + "/" + created.id + "/" + randomUUID() + "/" + asset.file_path;
        const { error: uploadError } = await supabaseAdmin.storage.from("builder-project-assets")
          .upload(storagePath, blob, { contentType: asset.mime_type || "application/octet-stream", upsert: false });
        if (uploadError) throw new Error("Could not copy asset " + asset.file_path + ": " + uploadError.message);
        copiedStoragePaths.push(storagePath);
        copiedAssets.push({
          project_id: created.id, user_id: recipient.id, file_path: asset.file_path,
          storage_path: storagePath, mime_type: asset.mime_type || "application/octet-stream",
          size_bytes: asset.size_bytes, sha256: asset.sha256,
        });
      }
      if (copiedAssets.length) {
        const { error } = await supabaseAdmin.from("agent_project_assets").insert(copiedAssets);
        if (error) throw new Error("Could not attach copied project assets: " + error.message);
      }
    } catch (error) {
      if (copiedStoragePaths.length) await supabaseAdmin.storage.from("builder-project-assets").remove(copiedStoragePaths);
      await supabaseAdmin.from("agent_projects").delete().eq("id", created.id).eq("user_id", recipient.id);
      throw error;
    }

    return { projectId: created.id, recipientEmail: recipient.email ?? email };
  });
