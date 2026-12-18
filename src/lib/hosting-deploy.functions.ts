/* eslint-disable @typescript-eslint/no-explicit-any */
import { createServerFn } from "@tanstack/react-start";
import { createHash } from "node:crypto";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { pushToGithub } from "@/lib/agent.server";
import { isInternalRuntimeProjectPath } from "@/lib/agent-project-paths";
import { loadNormalUserProjectBinaryAssetsFromDrive, loadNormalUserProjectFilesFromDrive } from "@/lib/platform-storage.functions";
import { downloadPlatformDriveFile } from "@/lib/platform-storage.server";

async function resolveProjectOwner(db: any, viewerUserId: string, projectId: string): Promise<string> {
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

async function loadSavedProjectFiles(db: any, ownerUserId: string, projectId: string, skipDriveFiles = false) {
  const { data: project, error: projectError } = await db.from("agent_projects")
    .select("id,name,framework,files,file_storage_ready_at")
    .eq("id", projectId).eq("user_id", ownerUserId).single();
  if (projectError || !project) throw new Error("Project not found.");

  let files: Record<string, string> = {};
  let driveHandled = false;
  if (!skipDriveFiles) {
    const driveFiles = await loadNormalUserProjectFilesFromDrive({ data: { projectId } });
    if (driveFiles.handled && driveFiles.files) {
      files = driveFiles.files;
      driveHandled = true;
    }
  }

  if (!driveHandled && project.file_storage_ready_at) {
    const rows: { file_path: string; content: string }[] = [];
    for (let offset = 0; ; offset += 500) {
      const { data, error } = await db.from("agent_project_files")
        .select("file_path,content").eq("project_id", projectId).eq("user_id", ownerUserId)
        .order("file_path", { ascending: true }).range(offset, offset + 499);
      if (error) throw new Error("Could not load saved project files: " + error.message);
      rows.push(...(data ?? []));
      if (!data || data.length < 500) break;
    }
    files = Object.fromEntries(rows.map((row) => [row.file_path, row.content]));
  } else if (!Object.keys(files).length) {
    files = (project.files ?? {}) as Record<string, string>;
    if (skipDriveFiles && !Object.keys(files).length) {
      const driveFallback = await loadNormalUserProjectFilesFromDrive({ data: { projectId } });
      if (driveFallback.handled && driveFallback.files) files = driveFallback.files;
    }
  }

  const safeFiles = Object.fromEntries(
    Object.entries(files).filter(([filePath]) => !isInternalRuntimeProjectPath(filePath)),
  );
  const binaryAssets: Array<{ path: string; buffer: Buffer }> = [];
  const driveAssets = skipDriveFiles
    ? { handled: false as const, assets: [] as Array<{ filePath: string; base64: string }> }
    : await loadNormalUserProjectBinaryAssetsFromDrive({ data: { projectId } });
  if (driveAssets.handled) {
    for (const asset of driveAssets.assets) {
      if (isInternalRuntimeProjectPath(asset.filePath)) continue;
      binaryAssets.push({ path: asset.filePath, buffer: Buffer.from(asset.base64, "base64") });
    }
  } else {
    const { data: assets, error: assetsError } = await supabaseAdmin
      .from("agent_project_assets")
      .select("file_path,storage_path")
      .eq("project_id", projectId)
      .eq("user_id", ownerUserId);
    if (assetsError) throw new Error("Could not load project binary assets: " + assetsError.message);
    for (const asset of assets ?? []) {
      if (isInternalRuntimeProjectPath(asset.file_path)) continue;
      let buffer: Buffer;
      if (asset.storage_path.startsWith("Users/" + ownerUserId + "/Projects/" + projectId + "/Assets/")) {
        const stored = await downloadPlatformDriveFile(asset.storage_path);
        buffer = Buffer.from(stored.bytes);
      } else {
        const { data: blob, error: downloadError } = await supabaseAdmin.storage
          .from("builder-project-assets").download(asset.storage_path);
        if (downloadError || !blob) throw new Error("Could not download project asset " + asset.file_path + ".");
        buffer = Buffer.from(await blob.arrayBuffer());
      }
      binaryAssets.push({ path: asset.file_path, buffer });
    }
  }

  return { project, files: safeFiles, binaryAssets };
}

async function getProviderToken(
  db: any,
  userId: string,
  provider: "netlify" | "github",
): Promise<{ token: string; connectionId: string }> {
  const { data: connection, error: connectionError } = await db
    .from("user_plugin_connections")
    .select("id")
    .eq("user_id", userId)
    .eq("provider", provider)
    .eq("status", "connected")
    .order("connected_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (connectionError || !connection?.id) {
    throw new Error("Connect " + (provider === "netlify" ? "Netlify" : "GitHub") + " in Connections before deploying.");
  }
  const { data: secret, error: secretError } = await supabaseAdmin.rpc("get_user_plugin_oauth_secret", {
    p_user_id: userId,
    p_provider: provider,
  });
  const payload = secret as { access_token?: unknown } | null;
  if (secretError || !payload || typeof payload.access_token !== "string" || !payload.access_token) {
    throw new Error("The connected " + provider + " account has no usable access token. Reconnect it in Connections.");
  }
  return { token: payload.access_token, connectionId: connection.id };
}

async function netlifyRequest<T>(
  url: string,
  token: string,
  init: RequestInit = {},
): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("Authorization", "Bearer " + token);
  headers.set("Accept", "application/json");
  if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  const response = await fetch(url, {
    ...init,
    headers,
    signal: init.signal ?? AbortSignal.timeout(30_000),
  });
  const responseText = await response.text();
  let payload: unknown = {};
  if (responseText) {
    try { payload = JSON.parse(responseText) as unknown; }
    catch { payload = { message: responseText.slice(0, 1000) }; }
  }
  if (!response.ok) {
    const detail = payload && typeof payload === "object"
      ? String((payload as Record<string, unknown>).message ?? (payload as Record<string, unknown>).error ?? "")
      : "";
    if (response.status === 401) throw new Error("Your Netlify connection expired. Reconnect Netlify and try again.");
    if (response.status === 403) throw new Error("Netlify denied this operation. Check the connected account's site permissions.");
    throw new Error(detail || "Netlify API request failed (HTTP " + response.status + ").");
  }
  return payload as T;
}

export const deployProjectToNetlify=createServerFn({method:"POST"})
  .middleware([requireSupabaseAuth])
  .validator((input:unknown)=>z.object({projectId:z.string().uuid()}).parse(input))
  .handler(async({data,context})=>{
    const ownerUserId = await resolveProjectOwner(context.supabase, context.userId, data.projectId);
    const {project,files,binaryAssets}=await loadSavedProjectFiles(context.supabase,ownerUserId,data.projectId,ownerUserId!==context.userId);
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
    const { error: historyError } = await adminDb.from("provider_deployment_history").upsert({
      project_id: data.projectId, user_id: context.userId, provider: "netlify",
      provider_deployment_id: deploy.id, provider_project_id: site.id,
      provider_project_name: site.name, deployment_url: siteUrl,
      status: latest.state || "building", environment: "production",
      details: { deployUrl: latest.deploy_url || null, siteUrl: site.ssl_url || site.url || null },
      provider_created_at: new Date().toISOString(),
    }, { onConflict: "provider,provider_deployment_id" });
    if (historyError) throw new Error("Netlify deployment succeeded, but its history record could not be saved: " + historyError.message);
    return {url:siteUrl,deployUrl:latest.deploy_url||null,siteId:site.id,state:latest.state||"building",siteName:site.name};
  });


export const deployProjectToGitHubPages=createServerFn({method:"POST"})
  .middleware([requireSupabaseAuth])
  .validator((input:unknown)=>z.object({projectId:z.string().uuid()}).parse(input))
  .handler(async({data,context})=>{
    const ownerUserId = await resolveProjectOwner(context.supabase, context.userId, data.projectId);
    const {files,binaryAssets}=await loadSavedProjectFiles(context.supabase,ownerUserId,data.projectId,ownerUserId!==context.userId);
    const {data:link,error:linkError}=await context.supabase.from("project_repos")
      .select("repo_owner,repo_name,active_branch,default_branch").eq("project_id",data.projectId).eq("user_id",ownerUserId).maybeSingle();
    if(linkError||!link) throw new Error("Link a GitHub repository to this project before deploying to GitHub Pages.");
    const {token}=await getProviderToken(context.supabase,context.userId,"github");
    const branch=String(link.default_branch||link.active_branch||"main");
    if(branch.length>255||/[\r\n"\\]/.test(branch)) throw new Error("The linked GitHub branch name is invalid for a Pages workflow.");
    const owner=String(link.repo_owner),repoName=String(link.repo_name);
    const packageSource=files["package.json"];
    let manifest:{scripts?:Record<string,unknown>;devDependencies?:Record<string,unknown>;dependencies?:Record<string,unknown>}={};
    if(packageSource){try{manifest=JSON.parse(packageSource) as typeof manifest;}catch{throw new Error("package.json contains invalid JSON.");}}
    const packageNames=new Set([...Object.keys(manifest.dependencies??{}),...Object.keys(manifest.devDependencies??{})]);
    const viteDetected=packageNames.has("vite")||Object.keys(files).some(path=>/^vite\.config\.[cm]?[jt]sx?$/.test(path));
    if(viteDetected) {
      manifest.scripts={...(manifest.scripts??{}),build:typeof manifest.scripts?.build==="string"?manifest.scripts.build:"vite build"};
      if(!packageNames.has("vite")) manifest.devDependencies={...(manifest.devDependencies??{}),vite:"latest"};
      files["package.json"]=JSON.stringify(manifest,null,2)+"\n";
    }
    const hasBuildScript=typeof manifest.scripts?.build==="string"||typeof manifest.scripts?.generate==="string";
    const hasRootIndex=typeof files["index.html"]==="string";
    const hasStaticOutput=["dist/index.html","build/index.html","out/index.html","public/index.html",".output/public/index.html"].some(path=>typeof files[path]==="string");
    if(!hasBuildScript&&!hasRootIndex&&!hasStaticOutput&&!viteDetected) {
      throw new Error("This project has no static entry point. GitHub Pages only hosts static files; add an index.html or a static-site build script before deploying.");
    }
    const pagesBase=repoName.toLowerCase()===owner.toLowerCase()+".github.io"?"/":"/"+repoName+"/";
    const workflow=[
      "name: Deploy ExpertsTeam project to GitHub Pages",
      "on:",
      "  push:",
      "    branches: ["+JSON.stringify(branch)+"]",
      "  workflow_dispatch:",
      "permissions:",
      "  contents: read",
      "  pages: write",
      "  id-token: write",
      "concurrency:",
      "  group: pages",
      "  cancel-in-progress: true",
      "jobs:",
      "  build-and-deploy:",
      "    environment:",
      "      name: github-pages",
      "      url: ${{ steps.deployment.outputs.page_url }}",
      "    runs-on: ubuntu-latest",
      "    steps:",
      "      - name: Checkout",
      "        uses: actions/checkout@v4",
      "      - name: Configure GitHub Pages",
      "        uses: actions/configure-pages@v5",
      "      - name: Set up Node",
      "        if: hashFiles('package.json') != ''",
      "        uses: actions/setup-node@v4",
      "        with:",
      "          node-version: 22",
      "      - name: Install dependencies and build",
      "        if: hashFiles('package.json') != ''",
      "        shell: bash",
      "        run: |",
      "          set -euo pipefail",
      "          if [ -f pnpm-lock.yaml ]; then",
      "            corepack enable; pnpm install --frozen-lockfile || pnpm install",
      "          elif [ -f yarn.lock ]; then",
      "            corepack enable; yarn install --immutable || yarn install --frozen-lockfile || yarn install",
      "          elif [ -f bun.lock ] || [ -f bun.lockb ]; then",
      "            npm install --global bun; bun install --frozen-lockfile || bun install",
      "          else",
      "            if [ -f package-lock.json ]; then npm ci || npm install; else npm install; fi",
      "          fi",
      "          HAS_BUILD=$(node -e \"const p=require('./package.json');process.stdout.write(p.scripts?.build?'build':p.scripts?.generate?'generate':'no')\")",
      "          HAS_VITE=$(node -e \"const p=require('./package.json');const d={...p.dependencies,...p.devDependencies};process.stdout.write(d.vite?'yes':'no')\")",
      "          if [ \"$HAS_BUILD\" = build ]; then",
      "            if [ \"$HAS_VITE\" = yes ]; then",
      "              if [ -f pnpm-lock.yaml ]; then pnpm run build -- --base="+pagesBase,
      "              elif [ -f yarn.lock ]; then yarn build --base="+pagesBase,
      "              elif [ -f bun.lock ] || [ -f bun.lockb ]; then bun run build -- --base="+pagesBase,
      "              else npm run build -- --base="+pagesBase+"; fi",
      "            else",
      "              if [ -f pnpm-lock.yaml ]; then pnpm run build",
      "              elif [ -f yarn.lock ]; then yarn build",
      "              elif [ -f bun.lock ] || [ -f bun.lockb ]; then bun run build",
      "              else npm run build; fi",
      "            fi",
      "          elif [ \"$HAS_BUILD\" = generate ]; then",
      "            if [ -f pnpm-lock.yaml ]; then pnpm run generate",
      "            elif [ -f yarn.lock ]; then yarn generate",
      "            elif [ -f bun.lock ] || [ -f bun.lockb ]; then bun run generate",
      "            else npm run generate; fi",
"          elif [ \"$HAS_VITE\" = yes ] || [ -f vite.config.js ] || [ -f vite.config.ts ] || [ -f vite.config.mjs ] || [ -f vite.config.mts ]; then",
      "            npx --yes vite build --base="+pagesBase,
      "          fi",
      "      - name: Prepare static site",
      "        shell: bash",
      "        run: |",
      "          set -euo pipefail",
      "          mkdir -p _site",
      "          OUTPUT_DIR=''",
      "          for candidate in dist build out public .output/public; do",
      "            if [ -f \"$candidate/index.html\" ]; then OUTPUT_DIR=\"$candidate\"; break; fi",
      "          done",
      "          if [ -z \"$OUTPUT_DIR\" ] && [ -d dist ]; then",
      "            NESTED_INDEX=$(find dist -mindepth 2 -maxdepth 5 -name index.html -print -quit)",
      "            if [ -n \"$NESTED_INDEX\" ]; then OUTPUT_DIR=$(dirname \"$NESTED_INDEX\"); fi",
      "          fi",
"          if [ -n \"$OUTPUT_DIR\" ]; then",
      "            cp -R \"$OUTPUT_DIR\"/. _site/",
      "          elif [ -f index.html ]; then",
      "            rsync -a --exclude='.git' --exclude='.github' --exclude='node_modules' --exclude='_site' --exclude='dist' --exclude='build' --exclude='out' . _site/",
      "          else",
      "            echo 'No static index.html was produced. Ensure the build generates dist/, build/, or out/ with index.html. Server-rendered applications need a static export.' >&2",
      "            exit 1",
      "          fi",
      "          if [ -f _site/index.html ] && [ ! -f _site/404.html ]; then cp _site/index.html _site/404.html; fi",
      "      - name: Upload Pages artifact",
      "        uses: actions/upload-pages-artifact@v4",
      "        with:",
      "          path: _site",
      "      - name: Deploy to GitHub Pages",
      "        id: deployment",
      "        uses: actions/deploy-pages@v4",
    ].join("\n")+"\n";
    const apiBase="https://api.github.com/repos/"+encodeURIComponent(owner)+"/"+encodeURIComponent(repoName);
    const headers={Authorization:"Bearer "+token,Accept:"application/vnd.github+json","X-GitHub-Api-Version":"2022-11-28","Content-Type":"application/json","User-Agent":"ExpertsTeam-Studio"};
    const pagesEndpoint=apiBase+"/pages";
    const pagesCheck=await fetch(pagesEndpoint,{headers});
    if(pagesCheck.status===404) {
      const createPages=await fetch(pagesEndpoint,{method:"POST",headers,body:JSON.stringify({build_type:"workflow"})});
      if(!createPages.ok&&createPages.status!==409) throw new Error("GitHub Pages could not be enabled (HTTP "+createPages.status+"): "+(await createPages.text()).slice(0,900)+". Check Pages and repository administration permissions and whether your GitHub plan supports Pages for this repository.");
    } else if(!pagesCheck.ok) {
      throw new Error("GitHub Pages settings could not be checked (HTTP "+pagesCheck.status+"): "+(await pagesCheck.text()).slice(0,700));
    } else {
      const updatePages=await fetch(pagesEndpoint,{method:"PUT",headers,body:JSON.stringify({build_type:"workflow"})});
      if(!updatePages.ok&&updatePages.status!==409) throw new Error("GitHub Pages could not be switched to GitHub Actions (HTTP "+updatePages.status+"): "+(await updatePages.text()).slice(0,900));
    }
    await pushToGithub({token,repo:owner+"/"+repoName,files,binaryAssets,message:"Sync project files and prepare GitHub Pages deployment",branch,makePrivate:true});
    const currentResponse=await fetch(apiBase+"/contents/.github/workflows/deploy.yml?ref="+encodeURIComponent(branch),{headers});
    if(!currentResponse.ok) throw new Error("GitHub workflow file could not be read after syncing project files: "+(await currentResponse.text()).slice(0,500));
    const current=await currentResponse.json() as {sha?:string};
    const commitResponse=await fetch(apiBase+"/contents/.github/workflows/deploy.yml",{method:"PUT",headers,body:JSON.stringify({
      message:"Configure ExpertsTeam GitHub Pages build and deployment",
      content:Buffer.from(workflow,"utf8").toString("base64"),
      branch,
      sha:current.sha,
    })});
    if(!commitResponse.ok) throw new Error("GitHub Pages workflow could not be configured: "+(await commitResponse.text()).slice(0,900));
    const pagesUrl=repoName.toLowerCase()===owner.toLowerCase()+".github.io"?"https://"+owner+".github.io/":"https://"+owner+".github.io/"+repoName+"/";
    const dispatchStartedAt=Date.now();
    const dispatch=await fetch(apiBase+"/actions/workflows/deploy.yml/dispatches",{method:"POST",headers,body:JSON.stringify({ref:branch})});
    if(!dispatch.ok) throw new Error("GitHub Pages workflow was saved, but GitHub could not start it (HTTP "+dispatch.status+"): "+(await dispatch.text()).slice(0,800)+". Check the OAuth workflow permission and repository Actions settings.");
    let workflowRun:any=null;
    for(let attempt=0;attempt<12;attempt++){
      await new Promise(resolve=>setTimeout(resolve,1500));
      const runsResponse=await fetch(apiBase+"/actions/workflows/deploy.yml/runs?branch="+encodeURIComponent(branch)+"&per_page=5",{headers});
      if(!runsResponse.ok) break;
      const runs=await runsResponse.json() as {workflow_runs?:Array<any>};
      workflowRun=(runs.workflow_runs??[]).find(run=>run.event==="workflow_dispatch"&&Date.parse(String(run.created_at||""))>=dispatchStartedAt-5000)??null;
      if(workflowRun?.status==="completed") break;
    }
    let failureStep:string|null=null;
    if(workflowRun?.status==="completed"&&workflowRun?.conclusion!=="success"&&workflowRun?.id){
      const jobsResponse=await fetch(apiBase+"/actions/runs/"+workflowRun.id+"/jobs",{headers});
      if(jobsResponse.ok){
        const jobs=await jobsResponse.json() as {jobs?:Array<{steps?:Array<{name?:string;conclusion?:string}>}>};
        failureStep=jobs.jobs?.flatMap(job=>job.steps??[]).find(step=>step.conclusion==="failure")?.name||null;
      }
    }
    const runState=workflowRun?.status==="completed"?(workflowRun.conclusion==="success"?"ready":"error"):(workflowRun?.status||"queued");
    const {error:historyError}=await (supabaseAdmin as any).from("provider_deployment_history").upsert({
      project_id:data.projectId,user_id:context.userId,provider:"github-pages",
      provider_deployment_id:String(workflowRun?.id||"dispatch-"+dispatchStartedAt),
      provider_project_id:owner+"/"+repoName,provider_project_name:owner+"/"+repoName,
      deployment_url:pagesUrl,status:runState,environment:"production",
      details:{workflowUrl:"https://github.com/"+owner+"/"+repoName+"/actions/workflows/deploy.yml",workflowRunUrl:workflowRun?.html_url||null,branch,conclusion:workflowRun?.conclusion||null,failureStep},
      provider_created_at:workflowRun?.created_at||new Date(dispatchStartedAt).toISOString(),
    },{onConflict:"provider,provider_deployment_id"});
    if(historyError) throw new Error("GitHub Pages workflow started, but its history record could not be saved: "+historyError.message);
    return {url:pagesUrl,workflowUrl:"https://github.com/"+owner+"/"+repoName+"/actions/workflows/deploy.yml",workflowRunUrl:workflowRun?.html_url||null,workflowRunId:workflowRun?.id||null,repository:owner+"/"+repoName,branch,state:runState,conclusion:workflowRun?.conclusion||null,failureStep,message:workflowRun?.conclusion==="failure"?"GitHub Actions failed"+(failureStep?" at "+failureStep:"")+". Open the workflow run for full logs.":null};
  });

export const syncExternalProviderDeploymentHistory=createServerFn({method:"GET"})
  .middleware([requireSupabaseAuth])
  .validator((input:unknown)=>z.object({projectId:z.string().uuid()}).parse(input))
  .handler(async({data,context})=>{
    const ownerUserId=await resolveProjectOwner(context.supabase,context.userId,data.projectId);
    const adminDb=supabaseAdmin as any;
    let synced=0;
    const {data:netlifyLink}=await adminDb.from("project_netlify_links")
      .select("netlify_site_id,netlify_site_name,site_url").eq("project_id",data.projectId).eq("user_id",ownerUserId).maybeSingle();
    if(netlifyLink?.netlify_site_id){
      try{
        const {token}=await getProviderToken(context.supabase,context.userId,"netlify");
        const deploys=await netlifyRequest<Array<any>>("https://api.netlify.com/api/v1/sites/"+encodeURIComponent(netlifyLink.netlify_site_id)+"/deploys?per_page=30",token);
        for(const deploy of deploys??[]){
          const url=deploy.deploy_url||deploy.ssl_url||netlifyLink.site_url;
          if(!deploy.id||!url)continue;
          const {error}=await adminDb.from("provider_deployment_history").upsert({
            project_id:data.projectId,user_id:context.userId,provider:"netlify",
            provider_deployment_id:String(deploy.id),provider_project_id:netlifyLink.netlify_site_id,
            provider_project_name:netlifyLink.netlify_site_name,deployment_url:url,
            status:deploy.state||"unknown",environment:deploy.context==="production"?"production":"preview",
            details:{deployUrl:deploy.deploy_url||null,context:deploy.context||null,branch:deploy.branch||null,commitRef:deploy.commit_ref||null},
            provider_created_at:deploy.created_at||deploy.published_at||new Date().toISOString(),
          },{onConflict:"provider,provider_deployment_id"});
          if(!error)synced++;
        }
      }catch(error){console.warn("[Deploy history] Netlify sync skipped:",error);}
    }
    const {data:repoLink}=await context.supabase.from("project_repos")
      .select("repo_owner,repo_name,active_branch,default_branch").eq("project_id",data.projectId).eq("user_id",ownerUserId).maybeSingle();
    if(repoLink?.repo_owner&&repoLink?.repo_name){
      try{
        const {token}=await getProviderToken(context.supabase,context.userId,"github");
        const response=await fetch("https://api.github.com/repos/"+encodeURIComponent(repoLink.repo_owner)+"/"+encodeURIComponent(repoLink.repo_name)+"/actions/workflows/deploy.yml/runs?per_page=30",{
          headers:{Authorization:"Bearer "+token,Accept:"application/vnd.github+json","X-GitHub-Api-Version":"2022-11-28","User-Agent":"ExpertsTeam-Studio"},
          signal:AbortSignal.timeout(20000),
        });
        if(response.ok){
          const payload=await response.json() as {workflow_runs?:Array<any>};
          const pagesUrl=repoLink.repo_name.toLowerCase()===repoLink.repo_owner.toLowerCase()+".github.io"?"https://"+repoLink.repo_owner+".github.io/":"https://"+repoLink.repo_owner+".github.io/"+repoLink.repo_name+"/";
          for(const run of payload.workflow_runs??[]){
            if(!run.id)continue;
            const state=run.status==="completed"?(run.conclusion==="success"?"ready":"error"):(run.status||"queued");
            const {error}=await adminDb.from("provider_deployment_history").upsert({
              project_id:data.projectId,user_id:context.userId,provider:"github-pages",
              provider_deployment_id:String(run.id),provider_project_id:repoLink.repo_owner+"/"+repoLink.repo_name,
              provider_project_name:repoLink.repo_owner+"/"+repoLink.repo_name,deployment_url:pagesUrl,
              status:state,environment:"production",
              details:{workflowUrl:run.html_url,workflowRunUrl:run.html_url,branch:run.head_branch||null,conclusion:run.conclusion||null},
              provider_created_at:run.created_at||new Date().toISOString(),
            },{onConflict:"provider,provider_deployment_id"});
            if(!error)synced++;
          }
        }else if(response.status!==404){console.warn("[Deploy history] GitHub Pages history sync returned HTTP",response.status);}
      }catch(error){console.warn("[Deploy history] GitHub Pages sync skipped:",error);}
    }
    return {synced};
  });

function createSha1(bytes:Buffer):string{
  return createHash("sha1").update(bytes).digest("hex");
}
