import { assertProjectSecurityPublishable } from "@/lib/project-security-scan";
import { createHash } from "node:crypto";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { resolveVercelProjectDeploymentLinkState } from "@/lib/vercel-deployment";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { loadProjectEnvironment } from "@/lib/project-secrets.server";
import { getUserSupabaseConnectionCredentials } from "@/lib/cloud-connections.server";
import { isInternalRuntimeProjectPath, isSensitiveProjectPath } from "@/lib/agent-project-paths";
import { getVercelAccessToken } from "@/lib/vercel-token.server";
import { loadNormalUserProjectBinaryAssetsFromDrive, loadNormalUserProjectFilesFromDrive } from "@/lib/platform-storage.functions";
import { loadProjectFilesFromGitHub } from "@/lib/github-import.functions";

type VercelProject = { id: string; name: string };
type VercelDeployment = {
  id: string;
  url: string;
  readyState?: string;
  errorMessage?: string;
};

type DeploymentFile = { file: string; bytes: Buffer };

type DetectedDeploymentConfig = { framework: string | null; buildCommand?: string; installCommand?: string; outputDirectory?: string; rootDirectory?: string | null; detectedStack: string; repairs: string[] };

function detectAndRepairDeployment(files: DeploymentFile[], declaredFramework: string | null): DetectedDeploymentConfig {
  const byPath = new Map(files.map((file) => [file.file.replace(/^\.\//, ""), file]));
  const rootPackageFile = byPath.get("package.json");
  const nestedPackageFiles = files.filter((file) => /(^|\/)package\.json$/i.test(file.file) && file.file !== "package.json");
  // If the app lives in a single nested directory, tell Vercel to build from that
  // directory instead of invoking npm from a parent with no package.json.
  const nestedPackageFile = nestedPackageFiles.length === 1 ? nestedPackageFiles[0] : undefined;
  const packageFile = rootPackageFile ?? nestedPackageFile;
  const rootDirectory = !rootPackageFile && nestedPackageFile
    ? nestedPackageFile.file.replace(/\\/g, "/").replace(/\/package\.json$/i, "")
    : null;
  let manifest: Record<string, unknown> = {};
  if (packageFile) {
    try { manifest = JSON.parse(packageFile.bytes.toString("utf8")) as Record<string, unknown>; }
    catch { throw new Error("The project package.json is invalid JSON. Fix it before deploying."); }
  }
  const scripts = manifest.scripts && typeof manifest.scripts === "object" && !Array.isArray(manifest.scripts) ? { ...(manifest.scripts as Record<string, unknown>) } : {};
  const dependencies = manifest.dependencies && typeof manifest.dependencies === "object" && !Array.isArray(manifest.dependencies) ? { ...(manifest.dependencies as Record<string, unknown>) } : {};
  const devDependencies = manifest.devDependencies && typeof manifest.devDependencies === "object" && !Array.isArray(manifest.devDependencies) ? { ...(manifest.devDependencies as Record<string, unknown>) } : {};
  const packageNames = new Set([...Object.keys(dependencies), ...Object.keys(devDependencies)]);
  const paths = new Set(files.map((file) => file.file.toLowerCase()));
  const buildScript = typeof scripts.build === "string" ? scripts.build : "";
  const devScript = typeof scripts.dev === "string" ? scripts.dev : "";
  const declared = (declaredFramework || "").toLowerCase().replace(/[\s_+]/g, "-");
  const hasNext = packageNames.has("next") || [...paths].some((p) => /^next\.config\.(js|mjs|ts|cjs)$/.test(p));
  const hasSvelte = packageNames.has("@sveltejs/kit") || [...paths].some((p) => /^svelte\.config\.(js|mjs|ts)$/.test(p));
  const hasCreateReactApp = packageNames.has("react-scripts");
  const hasExpress = packageNames.has("express");
  // Detect Vite from scripts too: generated projects often omit the actual dependency.
  const invokesVite = /(?:^|[\s&|])(?:npx\s+)?vite(?:\s|$)/.test(buildScript) || /(?:^|[\s&|])(?:npx\s+)?vite(?:\s|$)/.test(devScript);
  const hasVite = packageNames.has("vite") || invokesVite || declared.includes("vite") || [...paths].some((p) => /^vite\.config\.(js|mjs|ts|mts|cts)$/.test(p));
  const hasTanStack = packageNames.has("@tanstack/react-start");
  const hasHtmlEntry = paths.has("index.html");
  let framework: string | null = null;
  let detectedStack = "static";
  if (hasNext || declared === "nextjs") { framework = "nextjs"; detectedStack = "Next.js"; }
  else if (hasSvelte || declared === "sveltekit") { framework = "sveltekit"; detectedStack = "SvelteKit"; }
  else if (hasTanStack || declared === "tanstack" || declared === "tanstack-start") { framework = "tanstack-start"; detectedStack = "TanStack Start"; }
  // CRA also has index.html + React, but its production output is build/, not dist/.
  else if (hasCreateReactApp) { framework = "create-react-app"; detectedStack = "Create React App"; }
  // The Node.js starter is Express. Pin the Express preset so Vercel detects
  // src/server.js/app.listen as a server application instead of static files.
  else if (hasExpress) { framework = "express"; detectedStack = "Node.js · Express"; }
  else if (hasVite || (declared === "vite" && Boolean(packageFile)) || (declared === "vue" && Boolean(packageFile)) || (hasHtmlEntry && (packageNames.has("vue") || packageNames.has("react") || packageNames.has("svelte")))) { framework = "vite"; detectedStack = packageNames.has("vue") || declared === "vue" ? "Vue + Vite" : "Vite"; }
  else if (declared === "node" || typeof scripts.start === "string") { detectedStack = "Node.js"; }
  else if (hasHtmlEntry) { detectedStack = "HTML/CSS/JavaScript"; }
  const repairs: string[] = [];
  if (!packageFile && ["nextjs", "sveltekit", "tanstack-start", "vite", "create-react-app", "express"].includes(framework ?? "")) {
    throw new Error("This " + detectedStack + " project has no package.json in its app directory. Add the real package manifest before deploying. DevStudio will not invent dependencies or create an index.html fallback.");
  }
  if (framework === "tanstack-start" && !buildScript && packageFile) {
    if (!packageNames.has("vite")) throw new Error("TanStack Start requires Vite in the project dependencies before production deployment.");
    scripts.build = "vite build";
    repairs.push("Added the TanStack Start production build script");
  }
  if (framework === "vite" && !packageNames.has("vite")) {
    devDependencies.vite = "^8.1.5";
    packageNames.add("vite");
    repairs.push("Added missing Vite build dependency");
  }
  if (framework === "vite" && !buildScript) {
    scripts.build = "vite build";
    repairs.push("Added missing Vite build script");
  }
  if (framework === "nextjs" && !buildScript && packageNames.has("next")) {
    scripts.build = "next build";
    repairs.push("Added missing Next.js build script");
  }
  if (framework === "sveltekit" && !buildScript && packageNames.has("vite")) {
    scripts.build = "vite build";
    repairs.push("Added missing SvelteKit build script");
  }
  if (framework === "vite" && !packageFile) {
    manifest.name = "expertsteam-app";
    manifest.private = true;
    manifest.scripts = scripts;
    manifest.dependencies = dependencies;
    manifest.devDependencies = devDependencies;
    files.push({ file: "package.json", bytes: Buffer.from(JSON.stringify(manifest, null, 2) + "\n", "utf8") });
    repairs.push("Created missing package.json for the detected Vite app");
  } else if (packageFile && (repairs.length > 0 || !manifest.scripts || !manifest.dependencies || !manifest.devDependencies)) {
    manifest.scripts = scripts;
    manifest.dependencies = dependencies;
    manifest.devDependencies = devDependencies;
    packageFile.bytes = Buffer.from(JSON.stringify(manifest, null, 2) + "\n", "utf8");
  }
  const lockFiles = new Set(files.map((file) => file.file.replace(/^\.\//, "")));
  const appLockFiles = new Set([...lockFiles].map((file) => rootDirectory && file.startsWith(rootDirectory + "/") ? file.slice(rootDirectory.length + 1) : file));
  const packageManager = typeof manifest.packageManager === "string" ? manifest.packageManager.toLowerCase() : "";
  let installCommand: string | undefined;
  if (packageManager.startsWith("pnpm") || appLockFiles.has("pnpm-lock.yaml")) installCommand = "pnpm install --no-frozen-lockfile";
  else if (packageManager.startsWith("yarn") || appLockFiles.has("yarn.lock")) installCommand = "yarn install";
  else if (packageManager.startsWith("bun") || appLockFiles.has("bun.lock") || appLockFiles.has("bun.lockb")) installCommand = "bun install";
  else if (packageFile || framework === "vite") installCommand = "npm install";
  else installCommand = "";
  // Run the package script so the local node_modules/.bin directory is resolved.
  const buildCommand = typeof scripts.build === "string" ? "npm run build" : packageFile ? undefined : "";
  const outputDirectory = framework === "vite" ? "dist" : framework === "create-react-app" ? "build" : undefined;
  return { framework, ...(buildCommand !== undefined ? { buildCommand } : {}), ...(installCommand !== undefined ? { installCommand } : {}), ...(outputDirectory ? { outputDirectory } : {}), rootDirectory, detectedStack, repairs };
}
async function getVercelBuildDiagnostics(deploymentId: string, token: string, teamQuery: string): Promise<string | null> {
  try {
    const events = await vercelRequest<unknown>(
      "https://api.vercel.com/v3/deployments/" + encodeURIComponent(deploymentId) + "/events?limit=100&direction=backward&builds=1" +
        (teamQuery ? "&" + teamQuery.slice(1) : ""),
      token,
    );
    const rows = Array.isArray(events) ? events : events && typeof events === "object" && Array.isArray((events as Record<string, unknown>).events)
      ? (events as Record<string, unknown>).events as unknown[] : [];
    const lines = rows.map((row) => {
      if (typeof row === "string") return row;
      if (!row || typeof row !== "object") return "";
      const item = row as Record<string, unknown>;
      return [item.text, typeof item.payload === "string" ? item.payload : item.payload && typeof item.payload === "object" ? JSON.stringify(item.payload) : "", item.message, item.type].filter((value) => typeof value === "string" && value.length > 0).join(" ");
    }).filter(Boolean);
    return lines.slice(-35).join("\n").slice(-12000) || null;
  } catch (error) {
    console.warn("[Vercel] Could not retrieve build diagnostics:", error);
    return null;
  }
}

async function vercelRequest<T>(
  url: string,
  token: string,
  init: RequestInit = {},
  operation = "request",
): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("Authorization", "Bearer " + token);
  headers.set("Accept", "application/json");
  const response = await fetch(url, {
    ...init,
    headers,
    signal: AbortSignal.timeout(60000),
  });
  const raw = await response.text();
  let body: Record<string, unknown> = {};
  try {
    body = raw ? JSON.parse(raw) as Record<string, unknown> : {};
  } catch {
    body = {};
  }
  if (!response.ok) {
    const error = body.error && typeof body.error === "object"
      ? body.error as Record<string, unknown>
      : {};
    const message = typeof error.message === "string"
      ? error.message
      : typeof body.message === "string"
        ? body.message
        : raw.slice(0, 700);
    const code = typeof error.code === "string" ? " [" + error.code + "]" : "";
    const invalidToken = body.invalidToken === true || error.invalidToken === true;
    const authMarker = invalidToken ? " [invalidToken]" : "";
    const path = new URL(url).pathname;
    throw new Error(
      "Vercel " + operation + " failed (HTTP " + response.status + code + authMarker + ", " +
      (init.method ?? "GET").toUpperCase() + " " + path + "): " +
      (message || "Request failed"),
    );
  }
  return body as T;
}

async function vercelRequestForConnection<T>(
  url: string,
  token: string,
  init: RequestInit,
  operation: string,
  userId: string,
  connectionId: string,
): Promise<T> {
  try {
    return await vercelRequest<T>(url, token, init, operation);
  } catch (error) {
    if (error instanceof Error && (/HTTP 401/i.test(error.message) || /invalidToken/i.test(error.message))) {
      await supabaseAdmin.from("user_plugin_connections")
        .update({ status: "needs_reauth", updated_at: new Date().toISOString() })
        .eq("id", connectionId).eq("user_id", userId);
      throw new Error("Vercel rejected this saved connection token. Reconnect the Vercel installation in Connections.");
    }
    throw error;
  }
}

async function uploadVercelFile(
  file: DeploymentFile,
  token: string,
  teamQuery: string,
): Promise<{ file: string; sha: string; size: number }> {
  const sha = createHash("sha1").update(file.bytes).digest("hex");
  const response = await fetch("https://api.vercel.com/v2/files" + teamQuery, {
    method: "POST",
    headers: {
      Authorization: "Bearer " + token,
      Accept: "application/json",
      "Content-Type": "application/octet-stream",
      "Content-Length": String(file.bytes.byteLength),
      "x-vercel-digest": sha,
    },
    body: new Blob([Uint8Array.from(file.bytes).buffer]),
    signal: AbortSignal.timeout(60000),
  });
  if (!response.ok) {
    const message = await response.text();
    if (response.status === 403 && /"invalidToken"\s*:\s*true/i.test(message)) {
      throw new Error(
        "Your saved Vercel connection token is invalid or has been revoked. Reconnect Vercel in ExpertsTeam, then retry the deployment. The rejected file was " +
        file.file + ".",
      );
    }
    throw new Error(
      "Vercel could not upload " + file.file + " (HTTP " + response.status + "): " + message.slice(0, 500),
    );
  }
  return { file: file.file, sha, size: file.bytes.byteLength };
}

async function uploadInBatches(
  files: DeploymentFile[],
  token: string,
  teamQuery: string,
): Promise<Array<{ file: string; sha: string; size: number }>> {
  const uploaded: Array<{ file: string; sha: string; size: number }> = [];
  for (let index = 0; index < files.length; index += 4) {
    const batch = files.slice(index, index + 4);
    uploaded.push(...await Promise.all(
      batch.map((file) => uploadVercelFile(file, token, teamQuery)),
    ));
  }
  return uploaded;
}

async function resolveDeploymentProjectOwner(
  db: typeof import("@/integrations/supabase/client").supabase,
  viewerUserId: string,
  projectId: string,
): Promise<string> {
  const { data: project, error } = await db.from("agent_projects")
    .select("id,user_id").eq("id", projectId).maybeSingle();
  if (error || !project) throw new Error("Project not found or access denied.");
  if (project.user_id !== viewerUserId) {
    const { data: isCreator, error: roleError } = await db.rpc("has_role", {
      _user_id: viewerUserId,
      _role: "creator",
    });
    if (roleError || !isCreator) throw new Error("Project not found or access denied.");
  }
  return project.user_id;
}

async function deployProjectToVercelCore(
  projectId: string,
  context: { supabase: typeof supabaseAdmin; userId: string },
  workspaceSnapshot?: {
    files: Record<string, string>;
    binaryAssets: Array<{ filePath: string; buffer: Buffer; mimeType: string; sha256: string }>;
  },
) {
  const data = { projectId };
    const ownerUserId = await resolveDeploymentProjectOwner(context.supabase, context.userId, data.projectId);
    const { data: project, error: projectError } = await context.supabase
      .from("agent_projects")
      .select("id,name,framework,files,file_storage_ready_at")
      .eq("id", data.projectId)
      .eq("user_id", ownerUserId)
      .single();
    if (projectError || !project) throw new Error("Project not found.");

    const { data: linked, error: linkReadError } = await supabaseAdmin
      .from("project_vercel_links")
      .select("connection_id,vercel_project_id,vercel_project_name,team_id,production_url,last_deployed_at")
      .eq("project_id", data.projectId)
      .eq("user_id", context.userId)
      .maybeSingle();
    if (linkReadError) throw new Error("Could not load the linked Vercel project.");

    // Reuse the exact account/team that owns this project's existing Vercel link.
    // Only brand-new links use the user's most recently connected Vercel account.
    const connectionResult = linked?.connection_id
      ? await context.supabase
        .from("user_plugin_connections")
        .select("id,status")
        .eq("user_id", context.userId)
        .eq("provider", "vercel")
        .eq("id", linked.connection_id)
        .maybeSingle()
      : await context.supabase
        .from("user_plugin_connections")
        .select("id,status")
        .eq("user_id", context.userId)
        .eq("provider", "vercel")
        .eq("status", "connected")
        .order("connected_at", { ascending: false })
        .limit(1)
        .maybeSingle();
    const { data: connection, error: connectionError } = connectionResult;
    if (connectionError || !connection) {
      throw new Error(linked?.connection_id
        ? "The Vercel account linked to this project is unavailable. Reconnect that Vercel account or relink the project."
        : "Connect your Vercel account in Connections first.");
    }
    if (connection.status !== "connected") {
      throw new Error("The Vercel account linked to this project needs authorization again. Reconnect it in Connections.");
    }

    // Vercel now recommends one-hour installation tokens. Mint/cache them per
    // installation with client_credentials; never rely on the deprecated
    // long-lived authorization-code token or Sign in with Vercel refresh tokens.
    const credentials = await getVercelAccessToken(context.userId, connection.id);
    const token = credentials.token;
    const teamId = credentials.teamId ?? linked?.team_id ?? null;
    const teamQuery = teamId ? "?teamId=" + encodeURIComponent(teamId) : "";
    const projectName = project.name
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 80) || "expertsteam-app";

    let files: Record<string, string> = workspaceSnapshot?.files ?? {};
    if (!workspaceSnapshot) {
    // GitHub Project Store is a first-class source of truth when a project
    // has storage_provider="github". The editor already restores from GitHub,
    // but the old Vercel path skipped that provider and looked only in Drive,
    // agent_project_files, or agent_projects.files. That made GitHub-backed
    // projects (including projects connected to Supabase for their app backend)
    // appear empty at deployment time.
    const githubFiles = ownerUserId === context.userId
      ? await loadProjectFilesFromGitHub({ data: { projectId: data.projectId } })
      : { handled: false as const, files: null };
    if (githubFiles.handled && githubFiles.files) {
      files = githubFiles.files;
    } else {
    // Normal user projects use the platform Drive manifest as their source of
    // truth. Read it before the legacy Supabase tables, otherwise deployments
    // see an empty file tree even while the workspace correctly displays files.
    // Creator edits are deliberately stored in the owner's Supabase file rows,
    // not the owner's older Drive manifest. Normal users continue to use Drive.
    const driveFiles = ownerUserId === context.userId
      ? await loadNormalUserProjectFilesFromDrive({ data: { projectId: data.projectId } })
      : { handled: false as const, files: null };
    if (driveFiles.handled && driveFiles.files) {
      files = driveFiles.files;
    } else if (project.file_storage_ready_at) {
      const rows: { file_path: string; content: string }[] = [];
      for (let offset = 0; ; offset += 500) {
        // The project owner has already been verified above. Read the owner's
        // saved source snapshot with the server-only admin client: a creator or
        // delegated project viewer may be allowed to deploy this project while
        // RLS correctly prevents their session from selecting the owner's rows.
        // Using the viewer session here silently returned [] and produced
        // "This project has no deployable files" for otherwise populated projects.
        const { data: page, error } = await supabaseAdmin
          .from("agent_project_files")
          .select("file_path,content")
          .eq("project_id", data.projectId)
          .eq("user_id", ownerUserId)
          .order("file_path", { ascending: true })
          .range(offset, offset + 499);
        if (error) throw new Error("Could not load saved source files: " + error.message);
        rows.push(...(page ?? []));
        if (!page || page.length < 500) break;
      }
      files = Object.fromEntries(rows.map((row) => [row.file_path, row.content]));
    } else {
      files = (project.files ?? {}) as Record<string, string>;
    }
    if (ownerUserId !== context.userId && !project.file_storage_ready_at && !Object.keys(files).length) {
      const driveFallback = await loadNormalUserProjectFilesFromDrive({ data: { projectId: data.projectId } });
      if (driveFallback.handled && driveFallback.files) files = driveFallback.files;
    }
    }
    }

    assertProjectSecurityPublishable(files);

    const deploymentFileMap = new Map<string, DeploymentFile>();
    for (const [path, content] of Object.entries(files)) {
      if (isInternalRuntimeProjectPath(path) || isSensitiveProjectPath(path) || path.startsWith(".git/")) continue;
      const normalizedPath = path.replace(/^\.\//, "").replace(/\\/g, "/");
      if (!normalizedPath || normalizedPath.startsWith("/") || normalizedPath.split("/").some((part) => !part || part === "." || part === "..")) continue;
      deploymentFileMap.set(normalizedPath, { file: normalizedPath, bytes: Buffer.from(content, "utf8") });
    }

    // Normal-user binary assets live in platform Drive, not the Supabase
    // Storage bucket. Use the same loader as project restore so images, audio,
    // fonts, and game data files are included in the deployment.
    if (workspaceSnapshot) {
      for (const asset of workspaceSnapshot.binaryAssets) {
        if (isInternalRuntimeProjectPath(asset.filePath) || isSensitiveProjectPath(asset.filePath)) continue;
        const normalizedPath = asset.filePath.replace(/^\.\//, "").replace(/\\/g, "/");
        if (!normalizedPath || normalizedPath.startsWith("/") || normalizedPath.split("/").some((part) => !part || part === "." || part === "..")) continue;
        deploymentFileMap.set(normalizedPath, { file: normalizedPath, bytes: Buffer.from(asset.buffer) });
      }
    } else {
      const driveAssets = await loadNormalUserProjectBinaryAssetsFromDrive({
        data: { projectId: data.projectId },
      });
      if (driveAssets.handled) {
        for (const asset of driveAssets.assets) {
          if (isInternalRuntimeProjectPath(asset.filePath) || isSensitiveProjectPath(asset.filePath)) continue;
          const normalizedPath = asset.filePath.replace(/^\.\//, "").replace(/\\/g, "/");
          if (!normalizedPath || normalizedPath.startsWith("/") || normalizedPath.split("/").some((part) => !part || part === "." || part === "..")) continue;
          deploymentFileMap.set(normalizedPath, {
            file: normalizedPath,
            bytes: Buffer.from(asset.base64, "base64"),
          });
        }
      } else {
        const { data: assets, error: assetError } = await context.supabase
          .from("agent_project_assets")
          .select("file_path,storage_path")
          .eq("project_id", data.projectId)
          .eq("user_id", ownerUserId);
        if (assetError) throw new Error("Could not load project assets: " + assetError.message);
        for (const asset of assets ?? []) {
          if (isInternalRuntimeProjectPath(asset.file_path)) continue;
          const normalizedPath = asset.file_path.replace(/^\.\//, "").replace(/\\/g, "/");
          if (!normalizedPath || normalizedPath.startsWith("/") || normalizedPath.split("/").some((part) => !part || part === "." || part === "..")) continue;
          const { data: blob, error } = await supabaseAdmin.storage
            .from("builder-project-assets")
            .download(asset.storage_path);
          if (error || !blob) throw new Error("Could not load asset " + asset.file_path);
          deploymentFileMap.set(normalizedPath, {
            file: normalizedPath,
            bytes: Buffer.from(await blob.arrayBuffer()),
          });
        }
      }
    }

    const deploymentFiles = [...deploymentFileMap.values()];
    if (!deploymentFiles.length) throw new Error("This project has no deployable files.");
    const deploymentConfig = detectAndRepairDeployment(deploymentFiles, String(project.framework ?? ""));
    const totalBytes = deploymentFiles.reduce((total, file) => total + file.bytes.byteLength, 0);
    if (deploymentFiles.length > 1000 || totalBytes > 45_000_000) {
      throw new Error("Deployment exceeds the current safe upload limit (1,000 files / 45 MB).");
    }

    let vercelProjectId = linked?.vercel_project_id ?? null;
    if (!vercelProjectId) {
      try {
        const created = await vercelRequestForConnection<VercelProject>(
          "https://api.vercel.com/v10/projects" + teamQuery,
          token,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              name: projectName,
              framework: deploymentConfig.framework,
              ...(deploymentConfig.buildCommand ? { buildCommand: deploymentConfig.buildCommand } : {}),
              ...(deploymentConfig.installCommand ? { installCommand: deploymentConfig.installCommand } : {}),
              ...(deploymentConfig.outputDirectory ? { outputDirectory: deploymentConfig.outputDirectory } : {}),
            }),
          },
          "create project", context.userId, connection.id,
        );
        vercelProjectId = created.id;
        const { error } = await supabaseAdmin.from("project_vercel_links").upsert({
          project_id: data.projectId,
          user_id: context.userId,
          connection_id: connection.id,
          vercel_project_id: created.id,
          vercel_project_name: created.name,
          team_id: teamId,
          updated_at: new Date().toISOString(),
        }, { onConflict: "project_id" });
        if (error) throw new Error("Vercel project was created, but ExpertsTeam could not save its link: " + error.message);
      } catch (error) {
        if (!(error instanceof Error) || !/already exists|name.*taken|project.*exists/i.test(error.message)) {
          throw error;
        }
        const existingProject = await vercelRequestForConnection<VercelProject>(
          "https://api.vercel.com/v9/projects/" + encodeURIComponent(projectName) + teamQuery,
          token,
          {},
          "find existing project", context.userId, connection.id,
        );
        vercelProjectId = existingProject.id;
        const { error: saveLinkError } = await supabaseAdmin.from("project_vercel_links").upsert({
          project_id: data.projectId,
          user_id: context.userId,
          connection_id: connection.id,
          vercel_project_id: existingProject.id,
          vercel_project_name: existingProject.name,
          team_id: teamId,
          updated_at: new Date().toISOString(),
        }, { onConflict: "project_id" });
        if (saveLinkError) throw new Error("Could not link the existing Vercel project: " + saveLinkError.message);
      }
    }

    // Persist dashboard defaults when permitted, but do not block deployment when
    // Project Read/Write is unavailable. The deployment request below still carries
    // projectSettings, so this deployment uses the detected build configuration.
    let settingsWarning: string | null = null;
    try {
      await vercelRequestForConnection<unknown>(
        "https://api.vercel.com/v9/projects/" + encodeURIComponent(vercelProjectId) + teamQuery,
        token,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            framework: deploymentConfig.framework,
            // Explicit nulls clear stale dashboard build commands. Omitting these
            // fields makes Vercel reuse an old npm build command, which fails for
            // projects whose uploaded root has no package.json (for example static
            // HTML projects or projects whose framework changed).
            buildCommand: deploymentConfig.buildCommand ?? null,
            installCommand: deploymentConfig.installCommand ?? null,
            outputDirectory: deploymentConfig.outputDirectory ?? null,
            rootDirectory: deploymentConfig.rootDirectory ?? null,
          }),
        },
        "save project build settings",
        context.userId, connection.id,
      );
    } catch (error) {
      if (error instanceof Error && /invalidToken/i.test(error.message)) {
        await supabaseAdmin.from("user_plugin_connections")
          .update({ status: "needs_reauth", updated_at: new Date().toISOString() })
          .eq("id", connection.id).eq("user_id", context.userId);
        throw new Error("Vercel rejected the saved installation token. Reconnect this Vercel installation in Connections.");
      }
      if (error instanceof Error && /HTTP 403/i.test(error.message)) {
        settingsWarning =
          "Vercel denied saving persistent project build defaults. This deployment still uses the detected build settings; update dashboard defaults directly in Vercel if needed.";
        console.warn("[Vercel] " + settingsWarning);
      } else {
        throw error;
      }
    }

    const environment = await loadProjectEnvironment(
      supabaseAdmin as Parameters<typeof loadProjectEnvironment>[0],
      ownerUserId,
      data.projectId,
    );

    // Automatically provision the attached Supabase project's public runtime
    // configuration in Vercel. The Management API secret key is never deployed.
    const { data: supabaseLink, error: supabaseLinkError } = await supabaseAdmin
      .from("project_supabase_links")
      .select("plugin_connection_id")
      .eq("project_id", data.projectId)
      .eq("user_id", ownerUserId)
      .maybeSingle();
    if (supabaseLinkError) {
      throw new Error("Could not load the project's attached Supabase connection before deployment.");
    }
    if (supabaseLink?.plugin_connection_id) {
      const credentials = await getUserSupabaseConnectionCredentials(supabaseLink.plugin_connection_id, ownerUserId);
      const automaticPublicEnvironment = {
        VITE_SUPABASE_URL: credentials.project_url,
        VITE_SUPABASE_PUBLISHABLE_KEY: credentials.publishable_key,
        VITE_SUPABASE_ANON_KEY: credentials.publishable_key,
        NEXT_PUBLIC_SUPABASE_URL: credentials.project_url,
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: credentials.publishable_key,
        NEXT_PUBLIC_SUPABASE_ANON_KEY: credentials.publishable_key,
      };
      // Attached Supabase connection is authoritative over stale manually-entered
      // public keys, while unrelated project environment variables are preserved.
      Object.assign(environment, automaticPublicEnvironment);
    }
    const envEntries = Object.entries(environment);
    if (envEntries.length > 100) {
      throw new Error("Vercel supports up to 100 environment variables per deployment request. Remove unused project variables first.");
    }
    if (envEntries.length) {
      const environmentUrl = "https://api.vercel.com/v10/projects/" + encodeURIComponent(vercelProjectId) + "/env";
      const publicBuildKeys = new Set([
        "VITE_SUPABASE_URL",
        "VITE_SUPABASE_PUBLISHABLE_KEY",
        "VITE_SUPABASE_ANON_KEY",
        "NEXT_PUBLIC_SUPABASE_URL",
        "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
        "NEXT_PUBLIC_SUPABASE_ANON_KEY",
      ]);
      let syncResult: {
        failed?: Array<{ key?: string; error?: { key?: string; message?: string; code?: string } }>;
      };
      try {
        syncResult = await vercelRequestForConnection<{
          failed?: Array<{ key?: string; error?: { key?: string; message?: string; code?: string } }>;
        }>(
          environmentUrl + "?upsert=true" + (teamId ? "&teamId=" + encodeURIComponent(teamId) : ""),
          token,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(envEntries.map(([key, value]) => {
              const isPublicBuildValue = publicBuildKeys.has(key);
              return {
                key,
                value,
                // Vercel's current API distinguishes write-only Secret values
                // from readable Config values. Treat every non-public variable
                // as a Secret; only the narrow Supabase client allowlist is Config.
                type: isPublicBuildValue ? "encrypted" : "sensitive",
                visibility: isPublicBuildValue ? "config" : "secret",
                target: ["production", "preview", "development"],
              };
            })),
          },
          "sync project environment variables",
          context.userId, connection.id,
        );
      } catch (error) {
        let message = error instanceof Error ? error.message : "Vercel rejected project environment variables.";
        for (const [, value] of envEntries) {
          if (value) message = message.split(value).join("[REDACTED]");
        }
        throw new Error(message);
      }
      if (Array.isArray(syncResult.failed) && syncResult.failed.length) {
        const failures = syncResult.failed.map((item) => {
          const key = typeof item.key === "string"
            ? item.key
            : typeof item.error?.key === "string" ? item.error.key : "unknown variable";
          const code = typeof item.error?.code === "string" ? item.error.code : "rejected";
          return key + ": " + code;
        });
        throw new Error("Vercel did not accept every project environment variable: " + failures.join("; "));
      }

      // Confirm the provider has each configured key in all three built-in
      // environments before creating a deployment. Never request/decrypt values.
      const remoteEnvironment = await vercelRequestForConnection<unknown>(
        environmentUrl + (teamId ? "?teamId=" + encodeURIComponent(teamId) : ""),
        token,
        { method: "GET" },
        "verify project environment variables",
        context.userId, connection.id,
      );
      const remoteRows = Array.isArray(remoteEnvironment)
        ? remoteEnvironment
        : remoteEnvironment && typeof remoteEnvironment === "object" &&
            Array.isArray((remoteEnvironment as Record<string, unknown>).envs)
          ? (remoteEnvironment as { envs: unknown[] }).envs
          : [];
      const missingVariables = envEntries.filter(([key]) => !remoteRows.some((row) => {
        if (!row || typeof row !== "object") return false;
        const item = row as { key?: unknown; target?: unknown };
        const targets = Array.isArray(item.target) ? item.target : [];
        return item.key === key &&
          ["production", "preview", "development"].every((target) => targets.includes(target));
      })).map(([key]) => key);
      if (missingVariables.length) {
        throw new Error("Vercel environment-variable verification failed for: " + missingVariables.join(", ") + ". Deployment was not started.");
      }
    }

    let uploadedFiles: Array<{ file: string; sha: string; size: number }>;
    try {
      uploadedFiles = await uploadInBatches(deploymentFiles, token, teamQuery);
    } catch (error) {
      if (error instanceof Error && (/"invalidToken"\s*:\s*true/i.test(error.message) || /HTTP 401/i.test(error.message))) {
        await supabaseAdmin.from("user_plugin_connections")
          .update({ status: "needs_reauth", updated_at: new Date().toISOString() })
          .eq("id", connection.id).eq("user_id", context.userId);
      }
      throw error;
    }
    const deployment = await vercelRequestForConnection<VercelDeployment>(
      "https://api.vercel.com/v13/deployments" + teamQuery,
      token,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: projectName,
          project: vercelProjectId,
          target: "production",
          files: uploadedFiles,
          projectSettings: {
            framework: deploymentConfig.framework,
            // Keep deployment-level settings authoritative even if Vercel has
            // stale project defaults from an earlier framework/build configuration.
            buildCommand: deploymentConfig.buildCommand ?? null,
            installCommand: deploymentConfig.installCommand ?? null,
            outputDirectory: deploymentConfig.outputDirectory ?? null,
            rootDirectory: deploymentConfig.rootDirectory ?? null,
          },
        }),
      },
      "create production deployment",
      context.userId, connection.id,
    );

    const liveUrl = deployment.url.startsWith("http")
      ? deployment.url
      : "https://" + deployment.url;
    let readyState = deployment.readyState ?? "QUEUED";
    let latestDeployment = deployment;
    for (let attempt = 0; attempt < 10 && !["READY", "ERROR", "CANCELED"].includes(readyState); attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 2500));
      latestDeployment = await vercelRequestForConnection<VercelDeployment>(
        "https://api.vercel.com/v13/deployments/" + encodeURIComponent(deployment.id) + teamQuery,
        token,
        {},
        "check deployment status",
        context.userId, connection.id,
      );
      readyState = latestDeployment.readyState ?? readyState;
    }

    const deployedAt = new Date().toISOString();
    const { error: saveDeploymentError } = await supabaseAdmin
      .from("project_vercel_links")
      .upsert({
        project_id: data.projectId,
        user_id: context.userId,
        connection_id: connection.id,
        vercel_project_id: vercelProjectId,
        vercel_project_name: projectName,
        team_id: teamId,
        ...resolveVercelProjectDeploymentLinkState(readyState, liveUrl, linked, deployedAt),
        last_deployment_id: deployment.id,
        updated_at: deployedAt,
      }, { onConflict: "project_id" });
    if (saveDeploymentError) {
      throw new Error("Vercel deployment was created, but ExpertsTeam could not save its deployment link.");
    }

    await supabaseAdmin.from("plugin_audit_logs").insert({
      user_id: context.userId,
      connection_id: connection.id,
      provider: "vercel",
      action: "deployments.create",
      resource: liveUrl,
      success: readyState !== "ERROR" && readyState !== "CANCELED",
      details: {
        deploymentId: deployment.id,
        fileCount: deploymentFiles.length,
        environmentVariableCount: envEntries.length,
        readyState,
      },
    });

    return {
      url: liveUrl,
      deploymentId: deployment.id,
      readyState,
      fileCount: deploymentFiles.length,
      environmentVariableCount: envEntries.length,
      errorMessage: latestDeployment.errorMessage ?? null,
      detectedStack: deploymentConfig.detectedStack,
      automaticRepairs: deploymentConfig.repairs,
      settingsWarning,
      buildDiagnostics: readyState === "ERROR" ? await getVercelBuildDiagnostics(deployment.id, token, teamQuery) : null,
    };
}

export async function deployProjectToVercelForTerminal(
  userId: string,
  projectId: string,
  workspaceSnapshot?: {
    files: Record<string, string>;
    binaryAssets: Array<{ filePath: string; buffer: Buffer; mimeType: string; sha256: string }>;
  },
) {
  return deployProjectToVercelCore(projectId, { supabase: supabaseAdmin, userId }, workspaceSnapshot);
}

export const deployProjectToVercel = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({ projectId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => deployProjectToVercelCore(data.projectId, context));



export type VercelProjectAccessMode = "public-production" | "public" | "private";

async function loadVercelProjectAccessContext(
  db: typeof import("@/integrations/supabase/client").supabase,
  userId: string,
  projectId: string,
) {
  const { data: link, error: linkError } = await db.from("project_vercel_links")
    .select("connection_id,vercel_project_id,team_id,production_url")
    .eq("project_id", projectId).eq("user_id", userId).maybeSingle();
  if (linkError) throw new Error("Could not load the Vercel project connection.");
  if (!link?.vercel_project_id || !link.connection_id) return null;
  const { data: connection, error: connectionError } = await db.from("user_plugin_connections")
    .select("id,status").eq("id", link.connection_id).eq("user_id", userId)
    .eq("provider", "vercel").maybeSingle();
  if (connectionError || !connection || connection.status !== "connected") {
    throw new Error("Reconnect the Vercel account linked to this project before changing access.");
  }
  const credentials = await getVercelAccessToken(userId, connection.id);
  const teamId = credentials.teamId ?? link.team_id;
  return {
    link,
    connection,
    token: credentials.token,
    teamQuery: teamId ? "?teamId=" + encodeURIComponent(teamId) : "",
  };
}

type VercelProjectDomain = { name?: string; verified?: boolean; gitBranch?: string | null; redirect?: string | null; };

type VercelDeploymentListItem = {
  uid?: string;
  id?: string;
  url?: string | null;
  readyState?: string;
  state?: string;
  target?: string | null;
  created?: number;
  createdAt?: number | string;
  meta?: { githubCommitRef?: string; githubCommitSha?: string; githubCommitMessage?: string };
  aliases?: string[];
  alias?: string[];
};

export const listVercelProjectDeployments = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({ projectId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    await resolveDeploymentProjectOwner(context.supabase, context.userId, data.projectId);
    const access = await loadVercelProjectAccessContext(context.supabase, context.userId, data.projectId);
    if (!access) return { connected: false as const, mainUrl: null, deployments: [] as const };

    const response = await vercelRequestForConnection<{ deployments?: VercelDeploymentListItem[] }>(
      "https://api.vercel.com/v6/deployments?projectId=" +
        encodeURIComponent(access.link.vercel_project_id!) + "&limit=50" +
        (access.teamQuery ? "&" + access.teamQuery.slice(1) : ""),
      access.token,
      {},
      "list project deployments",
      context.userId,
      access.connection.id,
    );

    const deployments = (response.deployments ?? [])
      .filter((item) => typeof item.url === "string" && item.url.length > 0)
      .map((item) => {
        const url = item.url!.startsWith("http") ? item.url! : "https://" + item.url;
        const aliases = [...new Set([...(item.aliases ?? []), ...(item.alias ?? [])])]
          .map((alias) => alias.startsWith("http") ? alias : "https://" + alias);
        return {
          id: item.uid ?? item.id ?? url,
          url,
          aliases,
          readyState: item.readyState ?? item.state ?? "UNKNOWN",
          target: item.target ?? "preview",
          createdAt: item.createdAt ?? item.created ?? null,
          branch: item.meta?.githubCommitRef ?? null,
          commit: item.meta?.githubCommitSha?.slice(0, 8) ?? null,
          commitMessage: item.meta?.githubCommitMessage ?? null,
        };
      });

    const domainResponse = await vercelRequestForConnection<{ domains?: VercelProjectDomain[] }>(
      "https://api.vercel.com/v9/projects/" +
        encodeURIComponent(access.link.vercel_project_id!) + "/domains?limit=100" +
        (access.teamQuery ? "&" + access.teamQuery.slice(1) : ""),
      access.token,
      {},
      "list project domains",
      context.userId,
      access.connection.id,
    );
    const domains = (domainResponse.domains ?? [])
      .filter((domain) => typeof domain.name === "string" && domain.name.length > 0)
      .map((domain) => ({
        name: domain.name!,
        url: "https://" + domain.name!,
        verified: Boolean(domain.verified),
        branch: domain.gitBranch ?? null,
        redirect: domain.redirect ?? null,
      }));
    const production = deployments.find((item) => item.target === "production" && item.readyState === "READY");
    const mainDomain = domains.find((domain) => domain.verified && !domain.branch && !domain.redirect);
    const mainUrl = mainDomain?.url ?? production?.aliases[0] ?? production?.url ?? null;
    return { connected: true as const, mainUrl, domains, deployments };
  });

export const getVercelProjectAccessSettings = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({ projectId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    await resolveDeploymentProjectOwner(context.supabase, context.userId, data.projectId);
    const access = await loadVercelProjectAccessContext(context.supabase, context.userId, data.projectId);
    if (!access) return { connected: false as const, mode: "public-production" as const };
    const project = await vercelRequestForConnection<{ ssoProtection?: { deploymentType?: string } | null }>(
      "https://api.vercel.com/v9/projects/" + encodeURIComponent(access.link.vercel_project_id!) + access.teamQuery,
      access.token, {}, "read deployment access settings", context.userId, access.connection.id,
    );
    const type = project.ssoProtection?.deploymentType;
    const mode: VercelProjectAccessMode = type === "all"
      ? "private"
      : type === "prod_deployment_urls_and_all_previews"
        ? "public-production"
        : "public";
    return { connected: true as const, mode };
  });

export const rollbackVercelDeployment = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({
    projectId: z.string().uuid(),
    deploymentId: z.string().trim().min(1).max(256),
  }).parse(input))
  .handler(async ({ data, context }) => {
    await resolveDeploymentProjectOwner(context.supabase, context.userId, data.projectId);
    const access = await loadVercelProjectAccessContext(context.supabase, context.userId, data.projectId);
    if (!access) throw new Error("Connect a Vercel project before rolling back a deployment.");

    const deployment = await vercelRequestForConnection<{
      id?: string;
      projectId?: string;
      url?: string;
      target?: string | null;
      readyState?: string;
    }>(
      "https://api.vercel.com/v13/deployments/" + encodeURIComponent(data.deploymentId) + access.teamQuery,
      access.token,
      {},
      "validate production rollback target",
      context.userId,
      access.connection.id,
    );
    if (deployment.projectId !== access.link.vercel_project_id) {
      throw new Error("That deployment does not belong to this Vercel project.");
    }
    if (deployment.target !== "production" || deployment.readyState !== "READY") {
      throw new Error("Only a successful production deployment can be rolled back to. Preview deployments must be promoted through a separate production build.");
    }

    await vercelRequestForConnection<unknown>(
      "https://api.vercel.com/v10/projects/" + encodeURIComponent(access.link.vercel_project_id!) +
        "/promote/" + encodeURIComponent(data.deploymentId) + access.teamQuery,
      access.token,
      { method: "POST" },
      "roll back production deployment",
      context.userId,
      access.connection.id,
    );
    const promotedUrl = deployment.url
      ? (deployment.url.startsWith("http") ? deployment.url : "https://" + deployment.url)
      : access.link.production_url;
    const { error: linkUpdateError } = await supabaseAdmin
      .from("project_vercel_links")
      .update({
        production_url: promotedUrl,
        last_deployment_id: deployment.id ?? data.deploymentId,
        last_deployed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq("project_id", data.projectId)
      .eq("user_id", context.userId);
    if (linkUpdateError) {
      throw new Error("Vercel accepted the rollback, but the project link could not be refreshed. Reload Vercel deployment settings.");
    }

    return {
      status: "requested" as const,
      deploymentUrl: deployment.url
        ? (deployment.url.startsWith("http") ? deployment.url : "https://" + deployment.url)
        : null,
      message: "Vercel accepted the rollback request. Production domains are being reassigned to the selected release.",
    };
  });
