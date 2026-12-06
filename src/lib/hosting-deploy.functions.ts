import { createServerFn } from "@tanstack/react-start";\nimport { createHash } from "node:crypto";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { pushToGithub } from "@/lib/agent.server";
import { isInternalRuntimeProjectPath } from "@/lib/agent-project-paths";

type SourceFile = { path: string; content: string };

async function loadSavedProjectFiles(db: any, userId: string, projectId: string) {
  const { data: project, error: projectError } = await db.from("agent_projects")
    .select("id,name,framework,files,file_storage_ready_at").eq("id",projectId).eq("user_id",userId).single();
  if(projectError||!project) throw new Error("Project not found.");
  let files: Record<string,string> = {};
  if(project.file_storage_ready_at) {
    const {data,error}=await db.from("agent_project_files").select("file_path,content").eq("project_id",projectId).eq("user_id",userId);
    if(error) throw new Error("Could not load saved project files: "+error.message);
    files=Object.fromEntries((data??[]).map((row:any)=>[row.file_path,row.content]));
  } else files=(project.files??{}) as Record<string,string>;
  const {data:assets,error:assetError}=await db.from("agent_project_assets").select("file_path,storage_path").eq("project_id",projectId).eq("user_id",userId);
  if(assetError) throw new Error("Could not load project assets.");
  const binaryAssets:Array<{path:string;buffer:Buffer}>=[];
  for(const asset of assets??[]) {
    if(isInternalRuntimeProjectPath(asset.file_path)||asset.file_path.startsWith(".git/")||asset.file_path.startsWith(".env")) continue;
    const {data:blob,error}=await supabaseAdmin.storage.from("builder-project-assets").download(asset.storage_path);
    if(error||!blob) throw new Error("Could not load project asset "+asset.file_path);
    binaryAssets.push({path:asset.file_path,buffer:Buffer.from(await blob.arrayBuffer())});
  }
  const safeFiles=Object.fromEntries(Object.entries(files).filter(([path])=>!isInternalRuntimeProjectPath(path)&&!path.startsWith(".git/")&&!path.startsWith(".env")));
  return {project,files:safeFiles,binaryAssets};
}

async function getProviderToken(db:any,userId:string,provider:"netlify"|"github") {
  const {data:connection,error}=await db.from("user_plugin_connections").select("id")
    .eq("user_id",userId).eq("provider",provider).eq("status","connected")
    .order("connected_at",{ascending:false}).limit(1).maybeSingle();
  if(error||!connection) throw new Error("Connect your "+(provider==="netlify"?"Netlify":"GitHub")+" account in Connections first.");
  const {data:secret,error:secretError}=await supabaseAdmin.rpc("get_user_plugin_connection_secret",{p_connection_id:connection.id,p_user_id:userId});
  const payload=secret&&typeof secret==="object"?(secret as Record<string,unknown>).token_payload as Record<string,unknown>|undefined:undefined;
  if(secretError||typeof payload?.access_token!=="string") throw new Error("Your "+provider+" credential is unavailable. Reconnect the account.");
  return {token:payload.access_token,connectionId:connection.id};
}

async function netlifyRequest<T>(url:string,token:string,init:RequestInit={}):Promise<T>{
  const headers=new Headers(init.headers);
  headers.set("Authorization","Bearer "+token);
  headers.set("Accept","application/json");
  const response=await fetch(url,{...init,headers,signal:AbortSignal.timeout(60000)});
  const raw=await response.text();
  let body:unknown={}; try{body=raw?JSON.parse(raw):{};}catch{body={};}
  if(!response.ok){const detail=body&&typeof body==="object"?(body as Record<string,unknown>).message:undefined;throw new Error("Netlify API "+response.status+": "+(typeof detail==="string"?detail:raw.slice(0,700)));}
  return body as T;
}

export const deployProjectToNetlify=createServerFn({method:"POST"})
  .middleware([requireSupabaseAuth])
  .validator((input:unknown)=>z.object({projectId:z.string().uuid()}).parse(input))
  .handler(async({data,context})=>{
    const {project,files,binaryAssets}=await loadSavedProjectFiles(context.supabase,data.projectId,context.userId);
    const entries:Array<{path:string;bytes:Buffer}>=[
      ...Object.entries(files).map(([path,content])=>({path,bytes:Buffer.from(content,"utf8")})),
      ...binaryAssets.map(asset=>({path:asset.path,bytes:asset.buffer})),
    ];
    const packageFile=files["package.json"];
    let manifest:{scripts?:Record<string,unknown>}={};
    if(packageFile){try{manifest=JSON.parse(packageFile) as typeof manifest;}catch{throw new Error("package.json contains invalid JSON.");}}
    const buildOutput=["dist/","build/","out/"].find(prefix=>entries.some(entry=>entry.path.startsWith(prefix)));
    if(packageFile&&!buildOutput&&typeof manifest.scripts?.build==="string"){
      throw new Error("This project needs a production build before Netlify can publish it. Build the project first so its dist/, build/, or out/ output exists, then deploy again. Netlify's file-digest API publishes built files; it does not run your package build.");
    }
    const deployEntries=buildOutput?entries.filter(entry=>entry.path.startsWith(buildOutput)).map(entry=>({...entry,path:entry.path.slice(buildOutput.length)})):entries;
    if(!deployEntries.some(entry=>entry.path==="index.html")) throw new Error("Netlify needs a deployable index.html in the project root or in dist/, build/, or out/.");
    if(deployEntries.length>1000||deployEntries.reduce((n,item)=>n+item.bytes.length,0)>45_000_000) throw new Error("Netlify deployment exceeds the safe limit (1,000 files / 45 MB).");
    const {token,connectionId}=await getProviderToken(context.supabase,context.userId,"netlify");
    const projectName=String(project.name||"expertsteam-app").toLowerCase().replace(/[^a-z0-9-]+/g,"-").replace(/^-+|-+$/g,"").slice(0,55)||"expertsteam-app";
    const {data:link,error:linkError}=await supabaseAdmin.from("project_netlify_links").select("netlify_site_id,netlify_site_name,site_url")
      .eq("project_id",data.projectId).eq("user_id",context.userId).maybeSingle();
    if(linkError) throw new Error("Could not load the linked Netlify site.");
    let site:{id:string;name:string;url?:string;ssl_url?:string};
    if(link?.netlify_site_id){
      site=await netlifyRequest<{id:string;name:string;url?:string;ssl_url?:string}>("https://api.netlify.com/api/v1/sites/"+encodeURIComponent(link.netlify_site_id),token);
    }else{
      site=await netlifyRequest("https://api.netlify.com/api/v1/sites",token,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({name:projectName})});
    }
    if(!site.id) throw new Error("Netlify did not return a site ID.");
    const digests=Object.fromEntries(deployEntries.map(entry=>["/"+entry.path,createSha1(entry.bytes)]));
    const deploy=await netlifyRequest<{id:string;required?:string[];state?:string;deploy_url?:string;ssl_url?:string}>(
      "https://api.netlify.com/api/v1/sites/"+encodeURIComponent(site.id)+"/deploys",token,
      {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({files:digests,title:"ExpertsTeam Studio · "+project.name})});
    const required=new Set(deploy.required??[]);
    for(const entry of deployEntries){
      const sha=createSha1(entry.bytes);
      if(!required.has(sha)) continue;
      const upload=await fetch("https://api.netlify.com/api/v1/deploys/"+encodeURIComponent(deploy.id)+"/files/"+entry.path.split("/").map(encodeURIComponent).join("/"),{
        method:"PUT",headers:{Authorization:"Bearer "+token,"Content-Type":"application/octet-stream"},body:new Blob([Uint8Array.from(entry.bytes).buffer]),signal:AbortSignal.timeout(60000)});
      if(!upload.ok) throw new Error("Netlify could not upload "+entry.path+" (HTTP "+upload.status+"): "+(await upload.text()).slice(0,500));
    }
    let latest=deploy;
    for(let attempt=0;attempt<12&&!["ready","error"].includes(String(latest.state));attempt++){
      await new Promise(resolve=>setTimeout(resolve,2000));
      latest=await netlifyRequest<{id:string;state?:string;deploy_url?:string;ssl_url?:string}>("https://api.netlify.com/api/v1/deploys/"+encodeURIComponent(deploy.id),token);
    }
    const siteUrl=latest.deploy_url||latest.ssl_url||site.ssl_url||site.url||"";
    const {error:saveError}=await supabaseAdmin.from("project_netlify_links").upsert({
      project_id:data.projectId,user_id:context.userId,connection_id:connectionId,netlify_site_id:site.id,
      netlify_site_name:site.name,site_url:siteUrl,updated_at:new Date().toISOString()
    },{onConflict:"project_id"});
    if(saveError) throw new Error("Netlify deployment was created, but the site link could not be saved: "+saveError.message);
    return {url:siteUrl,deployUrl:latest.deploy_url||null,siteId:site.id,state:latest.state||"building",siteName:site.name};
  });

function createSha1(bytes:Buffer):string{
  return requireSha1(bytes);
}
function requireSha1(bytes:Buffer):string{
  // Web Crypto is not available in every Node server runtime used by the app; use the Node crypto module.
  return createHashSha1(bytes);
}
function createHashSha1(bytes:Buffer):string{
  return createHash("sha1").update(bytes).digest("hex");
}
