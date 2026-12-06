/* eslint-disable @typescript-eslint/no-explicit-any */
import { createServerFn } from "@tanstack/react-start";
import { createHash } from "node:crypto";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { pushToGithub } from "@/lib/agent.server";
import { isInternalRuntimeProjectPath } from "@/lib/agent-project-paths";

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
    let manifest:{scripts?:Record<string,unknown>;dependencies?:Record<string,unknown>;devDependencies?:Record<string,unknown>}={};
    if(packageFile){try{manifest=JSON.parse(packageFile) as typeof manifest;}catch{throw new Error("package.json contains invalid JSON.");}}
    const buildOutput=["dist/","build/","out/"].find(prefix=>entries.some(entry=>entry.path.startsWith(prefix)));
    const packageNames=new Set([...Object.keys(manifest.dependencies??{}),...Object.keys(manifest.devDependencies??{})]);
    const needsBuild=typeof manifest.scripts?.build==="string"||["vite","next","@sveltejs/kit","react-scripts","astro","nuxt","@angular/cli"].some(name=>packageNames.has(name));
    if(packageFile&&needsBuild&&!buildOutput){
      throw new Error("This project needs a production build before Netlify can publish it. Build the project first so its dist/, build/, or out/ output exists, then deploy again. Netlify's file-digest API publishes built files; it does not run your package build.");
    }
    const deployEntries=buildOutput?entries.filter(entry=>entry.path.startsWith(buildOutput)).map(entry=>({...entry,path:entry.path.slice(buildOutput.length)})):entries;
    if(!deployEntries.some(entry=>entry.path==="index.html")) throw new Error("Netlify needs a deployable index.html in the project root or in dist/, build/, or out/.");
    if(deployEntries.length>1000||deployEntries.reduce((n,item)=>n+item.bytes.length,0)>45_000_000) throw new Error("Netlify deployment exceeds the safe limit (1,000 files / 45 MB).");
    const {token,connectionId}=await getProviderToken(context.supabase,context.userId,"netlify");
    const projectName=String(project.name||"expertsteam-app").toLowerCase().replace(/[^a-z0-9-]+/g,"-").replace(/^-+|-+$/g,"").slice(0,55)||"expertsteam-app";
    const adminDb=supabaseAdmin as any;
    const {data:link,error:linkError}=await adminDb.from("project_netlify_links").select("netlify_site_id,netlify_site_name,site_url")
      .eq("project_id",data.projectId).eq("user_id",context.userId).maybeSingle();
    if(linkError) throw new Error("Could not load the linked Netlify site.");
    let site:{id:string;name:string;url?:string;ssl_url?:string};
    if(link?.netlify_site_id){
      site=await netlifyRequest<{id:string;name:string;url?:string;ssl_url?:string}>("https://api.netlify.com/api/v1/sites/"+encodeURIComponent(link.netlify_site_id),token);
    }else{
      site=await netlifyRequest<{id:string;name:string;url?:string;ssl_url?:string}>("https://api.netlify.com/api/v1/sites",token,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({name:projectName})});
    }
    if(!site.id) throw new Error("Netlify did not return a site ID.");
    if(deployEntries.some(entry=>entry.path.includes("#")||entry.path.includes("?")||entry.path.split("/").some(part=>part===".."||part==="."))) throw new Error("A project file has an unsafe path for Netlify deployment.");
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
    const {error:saveError}=await adminDb.from("project_netlify_links").upsert({
      project_id:data.projectId,user_id:context.userId,connection_id:connectionId,netlify_site_id:site.id,
      netlify_site_name:site.name,site_url:siteUrl,updated_at:new Date().toISOString()
    },{onConflict:"project_id"});
    if(saveError) throw new Error("Netlify deployment was created, but the site link could not be saved: "+saveError.message);
    return {url:siteUrl,deployUrl:latest.deploy_url||null,siteId:site.id,state:latest.state||"building",siteName:site.name};
  });


export const deployProjectToGitHubPages=createServerFn({method:"POST"})
  .middleware([requireSupabaseAuth])
  .validator((input:unknown)=>z.object({projectId:z.string().uuid()}).parse(input))
  .handler(async({data,context})=>{
    const {project,files,binaryAssets}=await loadSavedProjectFiles(context.supabase,data.projectId,context.userId);
    const {data:link,error:linkError}=await context.supabase.from("project_repos")
      .select("repo_owner,repo_name,active_branch,default_branch").eq("project_id",data.projectId).eq("user_id",context.userId).maybeSingle();
    if(linkError||!link) throw new Error("Link a GitHub repository to this project before deploying to GitHub Pages.");
    const {token}=await getProviderToken(context.supabase,context.userId,"github");
    const branch=String(link.active_branch||link.default_branch||"main");
    if(branch.length>255||/[\r\n"\\]/.test(branch)) throw new Error("The linked GitHub branch name is invalid for a Pages workflow.");
    const owner=String(link.repo_owner),repoName=String(link.repo_name);
    const packageSource=files["package.json"];
    let manifest:{scripts?:Record<string,unknown>;devDependencies?:Record<string,unknown>;dependencies?:Record<string,unknown>}={};
    if(packageSource){try{manifest=JSON.parse(packageSource) as typeof manifest;}catch{throw new Error("package.json contains invalid JSON.");}}
    const isVite=Boolean(manifest.dependencies?.vite||manifest.devDependencies?.vite||files["vite.config.ts"]||files["vite.config.js"]);
    const hasBuild=typeof manifest.scripts?.build==="string";
    const workflow=`name: Deploy ExpertsTeam project to GitHub Pages
on:
  push:
    branches: ["${branch}"]
  workflow_dispatch:
permissions:
  contents: read
  pages: write
  id-token: write
concurrency:
  group: pages
  cancel-in-progress: true
jobs:
  build-and-deploy:
    environment:
      name: github-pages
      url: ${"$"}{{ steps.deployment.outputs.page_url }}
    runs-on: ubuntu-latest
    steps:
      - name: Checkout
        uses: actions/checkout@v4
      - name: Setup Pages
        uses: actions/configure-pages@v5
      - name: Setup Node
        if: hashFiles('package.json') != ''
        uses: actions/setup-node@v4
        with:
          node-version: 22
      - name: Install dependencies
        if: hashFiles('package.json') != ''
        run: |
          if [ -f package-lock.json ]; then npm ci; else npm install; fi
      - name: Build
        if: hashFiles('package.json') != '' && ${hasBuild ? "true" : "false"}
        run: ${isVite ? "npm run build -- --base=./" : "npm run build"}
      - name: Select publish directory
        id: output
        run: |
          if [ -d dist ]; then echo "dir=dist" >> "$GITHUB_OUTPUT"
          elif [ -d build ]; then echo "dir=build" >> "$GITHUB_OUTPUT"
          elif [ -d out ]; then echo "dir=out" >> "$GITHUB_OUTPUT"
          elif [ -d public ]; then echo "dir=public" >> "$GITHUB_OUTPUT"
          elif [ -f package.json ]; then echo "No static output folder found. Configure a static export or build output (dist/, build/, or out/)." >&2; exit 1
          else echo "dir=." >> "$GITHUB_OUTPUT"; fi
      - name: Upload Pages artifact
        uses: actions/upload-pages-artifact@v4
        with:
          path: ${"$"}{{ steps.output.outputs.dir }}
      - name: Deploy to GitHub Pages
        id: deployment
        uses: actions/deploy-pages@v4
`;
    const apiBase="https://api.github.com/repos/"+encodeURIComponent(owner)+"/"+encodeURIComponent(repoName);
    const headers={Authorization:"Bearer "+token,Accept:"application/vnd.github+json","X-GitHub-Api-Version":"2022-11-28","Content-Type":"application/json","User-Agent":"ExpertsTeam-Studio"};
    const pagesEndpoint=apiBase+"/pages";
    const pagesBody=JSON.stringify({build_type:"workflow"});
    let pagesResponse=await fetch(pagesEndpoint,{method:"PUT",headers,body:pagesBody});
    if(pagesResponse.status===404) pagesResponse=await fetch(pagesEndpoint,{method:"POST",headers,body:pagesBody});
    if(!pagesResponse.ok&&pagesResponse.status!==409) throw new Error("GitHub Pages could not be enabled (HTTP "+pagesResponse.status+"): "+(await pagesResponse.text()).slice(0,900)+". Check repository Pages permissions and account plan.");
    await pushToGithub({token,repo:owner+"/"+repoName,files,binaryAssets,message:"Sync project files and prepare GitHub Pages deployment",branch,makePrivate:true});
    const currentResponse=await fetch(apiBase+"/contents/.github/workflows/deploy.yml?ref="+encodeURIComponent(branch),{headers});
    if(!currentResponse.ok) throw new Error("GitHub workflow file could not be read after syncing project files.");
    const current=await currentResponse.json() as {sha?:string};
    const commitResponse=await fetch(apiBase+"/contents/.github/workflows/deploy.yml",{method:"PUT",headers,body:JSON.stringify({
      message:"Configure ExpertsTeam GitHub Pages build and deployment",
      content:Buffer.from(workflow,"utf8").toString("base64"),
      branch,
      sha:current.sha,
    })});
    if(!commitResponse.ok) throw new Error("GitHub Pages workflow could not be configured: "+(await commitResponse.text()).slice(0,900));
    const pagesUrl=repoName.toLowerCase()===owner.toLowerCase()+".github.io"?"https://"+owner+".github.io/":"https://"+owner+".github.io/"+repoName+"/";
    return {url:pagesUrl,workflowUrl:"https://github.com/"+owner+"/"+repoName+"/actions/workflows/deploy.yml",repository:owner+"/"+repoName,branch,state:"building"};
  });

function createSha1(bytes:Buffer):string{
  return createHash("sha1").update(bytes).digest("hex");
}
