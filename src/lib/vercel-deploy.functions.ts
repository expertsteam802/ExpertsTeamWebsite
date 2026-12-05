import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

async function vercelRequest<T>(url: string, token: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("Authorization", "Bearer " + token);
  headers.set("Accept", "application/json");
  const response = await fetch(url, { ...init, headers, signal: AbortSignal.timeout(60000) });
  const body = await response.json().catch(() => ({})) as { error?: { message?: string }; message?: string };
  if (!response.ok) throw new Error("Vercel API " + response.status + ": " + (body.error?.message || body.message || "Request failed"));
  return body as T;
}

export const deployProjectToVercel = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({ projectId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { data: project, error: projectError } = await context.supabase.from("agent_projects")
      .select("id,name,framework,files,file_storage_ready_at").eq("id", data.projectId).eq("user_id", context.userId).single();
    if (projectError || !project) throw new Error("Project not found.");
    const { data: connection, error: connectionError } = await context.supabase.from("user_plugin_connections")
      .select("id,display_name,status").eq("user_id", context.userId).eq("provider", "vercel").eq("status", "connected").order("connected_at", { ascending: false }).limit(1).maybeSingle();
    if (connectionError || !connection) throw new Error("Connect your Vercel account in Connections first.");
    const { data: secret, error: secretError } = await supabaseAdmin.rpc("get_user_plugin_connection_secret", { p_connection_id: connection.id, p_user_id: context.userId });
    if (secretError || typeof secret?.token_payload?.access_token !== "string") throw new Error("Vercel credential unavailable. Reconnect Vercel.");
    const token = secret.token_payload.access_token as string;
    const teamId = typeof secret.token_payload.team_id === "string" ? secret.token_payload.team_id : null;
    const query = teamId ? "?teamId=" + encodeURIComponent(teamId) : "";
    const projectName = project.name.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "expertsteam-app";
    let files: Record<string,string> = {};
    if (project.file_storage_ready_at) {
      const { data: rows, error } = await context.supabase.from("agent_project_files").select("file_path,content").eq("project_id", data.projectId).eq("user_id", context.userId);
      if (error) throw new Error("Could not load saved source files: " + error.message);
      files = Object.fromEntries((rows ?? []).map(row => [row.file_path, row.content]));
    } else files = (project.files ?? {}) as Record<string,string>;
    const { data: assets, error: assetError } = await context.supabase.from("agent_project_assets").select("file_path,storage_path").eq("project_id", data.projectId).eq("user_id", context.userId);
    if (assetError) throw new Error("Could not load project assets.");
    const deploymentFiles: Array<{ file: string; data: string; encoding: "base64" }> = Object.entries(files)
      .filter(([path]) => !path.startsWith(".") && !path.split("/").some(part => ["node_modules","dist","build",".next",".local",".daytona"].includes(part)))
      .map(([file,content]) => ({ file, data: Buffer.from(content,"utf8").toString("base64"), encoding: "base64" }));
    for (const asset of assets ?? []) {
      if (asset.file_path.startsWith(".") || asset.file_path.split("/").some((part:string)=>["node_modules","dist","build",".local",".daytona"].includes(part))) continue;
      const { data: blob, error } = await supabaseAdmin.storage.from("builder-project-assets").download(asset.storage_path);
      if (error || !blob) throw new Error("Could not load asset " + asset.file_path);
      deploymentFiles.push({ file: asset.file_path, data: Buffer.from(await blob.arrayBuffer()).toString("base64"), encoding: "base64" });
    }
    if (!deploymentFiles.length) throw new Error("This project has no deployable files.");
    const totalBytes = deploymentFiles.reduce((n,f)=>n+Buffer.byteLength(f.data,"utf8"),0);
    if (deploymentFiles.length > 1000 || totalBytes > 45_000_000) throw new Error("Deployment exceeds the current safe upload limit (1,000 files / 45 MB).");
    let linked: { vercel_project_id?: string; vercel_project_name?: string } | null = null;
    const { data: existing } = await supabaseAdmin.from("project_vercel_links").select("vercel_project_id,vercel_project_name").eq("project_id",data.projectId).eq("user_id",context.userId).maybeSingle();
    linked = existing;
    let vercelProjectId = linked?.vercel_project_id;
    if (!vercelProjectId) {
      const created = await vercelRequest<{ id:string; name:string }>("https://api.vercel.com/v10/projects"+query,token,{
        method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({name:projectName,framework:project.framework==="nextjs"?"nextjs":project.framework==="vite"?"vite":null})
      });
      vercelProjectId=created.id;
      await supabaseAdmin.from("project_vercel_links").upsert({project_id:data.projectId,user_id:context.userId,connection_id:connection.id,vercel_project_id:created.id,vercel_project_name:created.name,team_id:teamId,updated_at:new Date().toISOString()},{onConflict:"project_id"});
    }
    const deployment=await vercelRequest<{id:string;url:string;readyState?:string}>("https://api.vercel.com/v13/deployments"+query,token,{
      method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({name:projectName,project:vercelProjectId,target:"production",files:deploymentFiles,projectSettings:{framework:project.framework==="nextjs"?"nextjs":project.framework==="vite"?"vite":null}})
    });
    const liveUrl=deployment.url.startsWith("http")?deployment.url:"https://"+deployment.url;
    await supabaseAdmin.from("project_vercel_links").upsert({project_id:data.projectId,user_id:context.userId,connection_id:connection.id,vercel_project_id:vercelProjectId,vercel_project_name:projectName,team_id:teamId,production_url:liveUrl,last_deployment_id:deployment.id,last_deployed_at:new Date().toISOString(),updated_at:new Date().toISOString()},{onConflict:"project_id"});
    await supabaseAdmin.from("plugin_audit_logs").insert({user_id:context.userId,connection_id:connection.id,provider:"vercel",action:"deployments.create",resource:liveUrl,success:true,details:{deploymentId:deployment.id,fileCount:deploymentFiles.length}});
    return {url:liveUrl,deploymentId:deployment.id,readyState:deployment.readyState??"BUILDING",fileCount:deploymentFiles.length};
  });
