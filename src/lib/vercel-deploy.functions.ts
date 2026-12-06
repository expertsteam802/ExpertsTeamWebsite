import { createHash } from "node:crypto";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { loadProjectEnvironment } from "@/lib/project-secrets.server";
import { isInternalRuntimeProjectPath } from "@/lib/agent-project-paths";

type VercelProject = { id: string; name: string };
type VercelDeployment = {
  id: string;
  url: string;
  readyState?: string;
  errorMessage?: string;
};

type DeploymentFile = { file: string; bytes: Buffer };

async function vercelRequest<T>(
  url: string,
  token: string,
  init: RequestInit = {},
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
    throw new Error("Vercel API " + response.status + ": " + (message || "Request failed"));
  }
  return body as T;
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

export const deployProjectToVercel = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({ projectId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { data: project, error: projectError } = await context.supabase
      .from("agent_projects")
      .select("id,name,framework,files,file_storage_ready_at")
      .eq("id", data.projectId)
      .eq("user_id", context.userId)
      .single();
    if (projectError || !project) throw new Error("Project not found.");

    const { data: connection, error: connectionError } = await context.supabase
      .from("user_plugin_connections")
      .select("id")
      .eq("user_id", context.userId)
      .eq("provider", "vercel")
      .eq("status", "connected")
      .order("connected_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (connectionError || !connection) {
      throw new Error("Connect your Vercel account in Connections first.");
    }

    const { data: secret, error: secretError } = await supabaseAdmin.rpc(
      "get_user_plugin_connection_secret",
      { p_connection_id: connection.id, p_user_id: context.userId },
    );
    const secretRecord = secret && typeof secret === "object" && !Array.isArray(secret)
      ? secret as Record<string, unknown>
      : {};
    const tokenPayload = secretRecord.token_payload && typeof secretRecord.token_payload === "object"
      ? secretRecord.token_payload as Record<string, unknown>
      : {};
    if (secretError || typeof tokenPayload.access_token !== "string") {
      throw new Error("Vercel credential unavailable. Reconnect Vercel.");
    }
    const token = tokenPayload.access_token;
    const teamId = typeof tokenPayload.team_id === "string" ? tokenPayload.team_id : null;
    const teamQuery = teamId ? "?teamId=" + encodeURIComponent(teamId) : "";
    const projectName = project.name
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 80) || "expertsteam-app";

    let files: Record<string, string> = {};
    if (project.file_storage_ready_at) {
      const { data: rows, error } = await context.supabase
        .from("agent_project_files")
        .select("file_path,content")
        .eq("project_id", data.projectId)
        .eq("user_id", context.userId);
      if (error) throw new Error("Could not load saved source files: " + error.message);
      files = Object.fromEntries((rows ?? []).map((row) => [row.file_path, row.content]));
    } else {
      files = (project.files ?? {}) as Record<string, string>;
    }

    const { data: assets, error: assetError } = await context.supabase
      .from("agent_project_assets")
      .select("file_path,storage_path")
      .eq("project_id", data.projectId)
      .eq("user_id", context.userId);
    if (assetError) throw new Error("Could not load project assets: " + assetError.message);

    const deploymentFiles: DeploymentFile[] = Object.entries(files)
      .filter(([path]) => !isInternalRuntimeProjectPath(path))
      .filter(([path]) => !path.startsWith(".git/") && !path.startsWith(".env"))
      .map(([file, content]) => ({ file, bytes: Buffer.from(content, "utf8") }));

    for (const asset of assets ?? []) {
      if (isInternalRuntimeProjectPath(asset.file_path) || asset.file_path.startsWith(".git/")) continue;
      const { data: blob, error } = await supabaseAdmin.storage
        .from("builder-project-assets")
        .download(asset.storage_path);
      if (error || !blob) throw new Error("Could not load asset " + asset.file_path);
      deploymentFiles.push({
        file: asset.file_path,
        bytes: Buffer.from(await blob.arrayBuffer()),
      });
    }

    if (!deploymentFiles.length) throw new Error("This project has no deployable files.");
    const totalBytes = deploymentFiles.reduce((total, file) => total + file.bytes.byteLength, 0);
    if (deploymentFiles.length > 1000 || totalBytes > 45_000_000) {
      throw new Error("Deployment exceeds the current safe upload limit (1,000 files / 45 MB).");
    }

    let linked: { vercel_project_id: string | null; vercel_project_name: string } | null = null;
    const { data: existing, error: linkReadError } = await supabaseAdmin
      .from("project_vercel_links")
      .select("vercel_project_id,vercel_project_name")
      .eq("project_id", data.projectId)
      .eq("user_id", context.userId)
      .maybeSingle();
    if (linkReadError) throw new Error("Could not load the linked Vercel project.");
    linked = existing;

    let vercelProjectId = linked?.vercel_project_id ?? null;
    if (!vercelProjectId) {
      try {
        const created = await vercelRequest<VercelProject>(
          "https://api.vercel.com/v10/projects" + teamQuery,
          token,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              name: projectName,
              framework: project.framework === "nextjs"
                ? "nextjs"
                : project.framework === "vite"
                  ? "vite"
                  : null,
            }),
          },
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
        const existingProject = await vercelRequest<VercelProject>(
          "https://api.vercel.com/v9/projects/" + encodeURIComponent(projectName) + teamQuery,
          token,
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

    const environment = await loadProjectEnvironment(
      context.supabase as Parameters<typeof loadProjectEnvironment>[0],
      context.userId,
      data.projectId,
    );
    const envEntries = Object.entries(environment);
    if (envEntries.length > 100) {
      throw new Error("Vercel supports up to 100 environment variables per deployment request. Remove unused project variables first.");
    }
    if (envEntries.length) {
      await vercelRequest<unknown>(
        "https://api.vercel.com/v10/projects/" + encodeURIComponent(vercelProjectId) + "/env?upsert=true" +
          (teamId ? "&teamId=" + encodeURIComponent(teamId) : ""),
        token,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(envEntries.map(([key, value]) => ({
            key,
            value,
            type: "encrypted",
            target: ["production", "preview", "development"],
          }))),
        },
      );
    }

    const uploadedFiles = await uploadInBatches(deploymentFiles, token, teamQuery);
    const deployment = await vercelRequest<VercelDeployment>(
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
            framework: project.framework === "nextjs"
              ? "nextjs"
              : project.framework === "vite"
                ? "vite"
                : null,
          },
        }),
      },
    );

    const liveUrl = deployment.url.startsWith("http")
      ? deployment.url
      : "https://" + deployment.url;
    let readyState = deployment.readyState ?? "QUEUED";
    let latestDeployment = deployment;
    for (let attempt = 0; attempt < 10 && !["READY", "ERROR", "CANCELED"].includes(readyState); attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 2500));
      latestDeployment = await vercelRequest<VercelDeployment>(
        "https://api.vercel.com/v13/deployments/" + encodeURIComponent(deployment.id) + teamQuery,
        token,
      );
      readyState = latestDeployment.readyState ?? readyState;
    }

    const { error: saveDeploymentError } = await supabaseAdmin
      .from("project_vercel_links")
      .upsert({
        project_id: data.projectId,
        user_id: context.userId,
        connection_id: connection.id,
        vercel_project_id: vercelProjectId,
        vercel_project_name: projectName,
        team_id: teamId,
        production_url: liveUrl,
        last_deployment_id: deployment.id,
        last_deployed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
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
    };
  });
