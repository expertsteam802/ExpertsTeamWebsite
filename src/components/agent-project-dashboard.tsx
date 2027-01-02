import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Link, useNavigate } from "@tanstack/react-router";
import { Code2, FolderCode, Plus, Search, Copy, Download, Send, ExternalLink, Sparkles, Zap, Github, MoreHorizontal, X, GitBranch, Lock, Globe, RefreshCw, Pencil, Trash2, Rocket, Eye, EyeOff } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/use-auth";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { copyAgentProjectByEmail, deleteAgentProjectTerminals, deployNodeProjectToDaytona, runCodingAgent, stopNodeProjectDeployment } from "@/lib/agent.functions";
import { createFrameworkStarterFiles, detectAgentFramework, FRAMEWORK_OPTIONS, type AgentFramework } from "@/lib/framework-scaffolds";
import { downloadProjectArchive, loadProjectFiles, saveProjectFiles } from "@/lib/project-files";
import { mergeProjectFiles } from "@/lib/project-file-merge";
import { confirmDialog, promptDialog, useOverlay } from "@/components/studio/studio-dialogs";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { isInternalRuntimeProjectPath } from "@/lib/agent-project-paths";
import { getConnectedGitHubAccount, listConnectedGitHubRepositories, importConnectedGitHubRepository, createPrivateGitHubRepositoryForProject } from "@/lib/github-import.functions";
import { removeProjectCustomDomain } from "@/lib/deployment.functions";
import { PluginCenterPanel } from "@/components/plugin-center";

type AgentProject = { id:string; name:string; description:string; framework:string; updated_at:string; thumbnail_url:string|null; slug:string|null; deployment_url:string|null; published:boolean };

function ExpertBackground() {
  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-0 overflow-hidden bg-[#0B0F17]" style={{ backgroundImage: "linear-gradient(180deg, rgba(3,7,15,.48), rgba(3,7,15,.82)), var(--et-site-background-image, url('/experts-team-background.svg?v=20261205-1'))", backgroundSize: "cover", backgroundPosition: "center", backgroundRepeat: "no-repeat" }}>
      <div className="absolute -right-40 -top-48 h-[34rem] w-[34rem] rounded-full bg-[#2563EB]/[0.08] blur-3xl" />
      <div className="absolute -bottom-64 -left-40 h-[30rem] w-[30rem] rounded-full bg-[#1D4ED8]/[0.06] blur-3xl" />
    </div>
  );
}

const templates = [
  { label:"🎮 3D Racing Game", prompt:"Build a polished 3D racing game with a playable car, track, lap counter, and responsive controls.", framework:"vite" },
  { label:"🚀 Next.js SaaS Starter", prompt:"Build a full-stack SaaS starter with authentication screens, pricing, dashboard, and API route.", framework:"nextjs" },
  { label:"⚡ TanStack Full-Stack App", prompt:"Build a full-stack application with TanStack Start routes, data views, and server endpoints.", framework:"tanstack" },
  { label:"💚 Vue 3 Dashboard", prompt:"Build a modern Vue 3 analytics dashboard with charts, filters, and responsive navigation.", framework:"vue" },
] as const;

export function AgentProjectDashboard() {
  const { user } = useAuth();
  const removeDomain = useServerFn(removeProjectCustomDomain);
  const stopNodeDeployment = useServerFn(stopNodeProjectDeployment);
  const deleteProjectTerminals = useServerFn(deleteAgentProjectTerminals);
  const copyProjectToEmail = useServerFn(copyAgentProjectByEmail);
  const deployNodeProject = useServerFn(deployNodeProjectToDaytona);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [projectName,setProjectName] = useState("");
  const [description,setDescription] = useState("");
  const [connectionsOpen,setConnectionsOpen] = useState(false);
  const [authPromptOpen,setAuthPromptOpen] = useState(false);
  const resumeDraftHandledRef = useRef(false);
  useEffect(() => { const params = new URLSearchParams(window.location.search); if (params.has("connections") || params.has("plugin_connected") || params.has("plugin_error") || params.has("cloud_connected")) setConnectionsOpen(true); if (params.has("cloud_connected")) { toast.success("Supabase project connected to DevStudio."); params.delete("cloud_connected"); window.history.replaceState({}, "", window.location.pathname + (params.size ? "?" + params.toString() : "")); } }, []);
  const [framework,setFramework] = useState<"auto"|AgentFramework>("auto");
  const [modelTier,setModelTier] = useState<"fast"|"architect">("fast");
  const [search,setSearch] = useState("");
  const [filter,setFilter] = useState("all");
  const [busy,setBusy] = useState(false);
  const [githubOpen,setGithubOpen] = useState(false);
  const [githubRepos,setGithubRepos] = useState<Array<{id:number;name:string;full_name:string;description:string|null;private:boolean;default_branch:string;html_url:string;updated_at:string;owner:{login:string;avatar_url:string}}>>([]);
  const [githubAccount,setGithubAccount] = useState<{login:string;name:string|null;avatar_url:string;html_url:string}|null>(null);
  const [githubLoading,setGithubLoading] = useState(false);
  const [githubImporting,setGithubImporting] = useState<string|null>(null);
  const [githubSearch,setGithubSearch] = useState("");
  const [githubPublicUrl,setGithubPublicUrl] = useState("");
  const [githubError,setGithubError] = useState("");
  const githubRef = useOverlay<HTMLDivElement>(githubOpen, ()=>setGithubOpen(false));
  const connectionsRef = useOverlay<HTMLElement>(connectionsOpen, ()=>setConnectionsOpen(false));
  const authPromptRef = useOverlay<HTMLDivElement>(authPromptOpen && !user, ()=>setAuthPromptOpen(false));

  const projects = useQuery({
    queryKey:["agent-studio-projects",user?.id], enabled:Boolean(user),
    queryFn:async()=> {
      if(!user) return [];
      const {data,error}=await supabase.from("agent_projects").select("id,name,description,framework,updated_at,thumbnail_url,slug,deployment_url,published").eq("user_id",user.id).order("updated_at",{ascending:false});
      if(error) throw error; return (data??[]) as AgentProject[];
    }
  });

  const visibleProjects = useMemo(()=> (projects.data??[]).filter(p=>{
    const matchesSearch=(p.name+" "+(p.description??"")).toLowerCase().includes(search.toLowerCase());
    const f=(p.framework??"").toLowerCase();
    const matchesFilter=filter==="all" || (filter==="nextjs" && f.includes("next")) || (filter==="tanstack" && f.includes("tanstack")) || (filter==="vite" && (f.includes("vite")||f==="react")) || (filter==="vue" && f.includes("vue"));
    return matchesSearch&&matchesFilter;
  }),[projects.data,search,filter]);

  const startProject = async (initialPrompt:string, blank=false, draftName?:string, draftFramework: "auto"|AgentFramework = framework, draftModelTier: "fast"|"architect" = modelTier) => {
    if(!user){
      try { localStorage.setItem("devstudio.pending-project", JSON.stringify({ name: draftName ?? projectName, description: initialPrompt, blank, framework: draftFramework, modelTier: draftModelTier })); } catch { /* Continue to the sign-in prompt if browser storage is unavailable. */ }
      setAuthPromptOpen(true);
      return;
    }
    if(busy)return;
    if(!blank && !(draftName ?? projectName).trim()){toast.error("Please enter a project name to get started.");return;}
    if(!blank && !initialPrompt.trim()){toast.error("Please describe what you would like to build.");return;}
    if(!blank && (draftName ?? projectName).trim().length>100){toast.error("Project names must be 100 characters or fewer.");return;}
    setBusy(true);
    // Blank Project must start exactly empty: no scaffold, manifest, index.html,
    // placeholder source files, or background starter-file save.
    // Keep the selected framework only as workspace metadata when one was chosen.
    const chosen = draftFramework==="auto" ? (blank ? "html" : detectAgentFramework(initialPrompt)) : draftFramework;
    const name = blank ? "Untitled Project" : (draftName ?? projectName).trim().replace(/\s+/g," ");
    const starter = blank ? {} : createFrameworkStarterFiles(chosen,name);
    try {
      const {data,error}=await supabase.from("agent_projects").insert({
        user_id:user.id,name,description:initialPrompt.trim().slice(0,500),framework:chosen,files:{},
        messages: blank ? [] : [{ role:"user", content:initialPrompt.trim(), createdAt:new Date().toISOString() }],
        workspace_settings:{}
      }).select("id").single();
      if(error) throw error;
      // Every new DevStudio project gets a private repository in the central organization before any source files are saved.
      // This makes GitHub the source of truth from the first write and prevents new projects from falling back to Drive.
      try {
        await createPrivateGitHubRepositoryForProject({ data: { projectId: data.id } });
      } catch (repositoryError) {
        // Do not leave an empty project behind for every failed attempt.
        await supabase.from("agent_projects").delete().eq("id",data.id).eq("user_id",user.id);
        throw repositoryError;
      }
      if (Object.keys(starter).length > 0) await saveProjectFiles(data.id,user.id,starter);

      // Open the project workspace as soon as its record and starter files exist.
      // AI generation must never keep the user stranded on the welcome dashboard.
      await queryClient.invalidateQueries({queryKey:["agent-studio-projects",user.id]});
      await navigate({to:"/studio/$projectId",params:{projectId:data.id}});
      toast.success(blank?"Blank project created.":"Workspace opened. Building your project…");

      if(!blank){
        // Generation runs in this page, so closing it would lose the result.
        const warnBeforeUnload = (event: BeforeUnloadEvent) => { event.preventDefault(); };
        window.addEventListener("beforeunload", warnBeforeUnload);
        try {
          const result = await runCodingAgent({data:{prompt:initialPrompt,mode:"build",modelTier:draftModelTier,framework:chosen,files:starter,history:[],}});
          const generated = (result as {files?:Record<string,string|null>}).files ?? {};
          const merged = {...starter};
          for(const [path,value] of Object.entries(generated)){if(typeof value==="string") merged[path]=value; else if(value===null) delete merged[path];}
          // The workspace is already open: keep anything edited there meanwhile.
          const current = await loadProjectFiles(data.id);
          await saveProjectFiles(data.id,user.id,mergeProjectFiles({ base: starter, local: current, incoming: merged, applyIncomingDeletes: true }).files);
          const assistantMessage = result.message || ("The first implementation batch is ready. Continue asking the Agent to finish the remaining work.");
          const { error: messageError } = await supabase.from("agent_projects").update({
            messages: [
              { role:"user", content:initialPrompt.trim(), createdAt:new Date().toISOString() },
              { role:"assistant", content:assistantMessage, createdAt:new Date().toISOString() }
            ]
          }).eq("id",data.id).eq("user_id",user.id);
          if(messageError) console.warn("[Agent Studio] Project files were saved, but the initial chat response could not be saved:",messageError.message);
          await queryClient.invalidateQueries({queryKey:["agent-studio-workspace",data.id,user.id]});
          toast.success("Project generation completed.");
        } catch (generationError) {
          console.error("[Agent Studio] Initial project generation failed:", generationError);
          const failureText = generationError instanceof Error ? generationError.message : "Generation failed. Your workspace is still available.";
          await supabase.from("agent_projects").update({
            messages: [
              { role:"user", content:initialPrompt.trim(), createdAt:new Date().toISOString() },
              { role:"assistant", content:"I couldn't complete the initial build: " + failureText, createdAt:new Date().toISOString() }
            ]
          }).eq("id",data.id).eq("user_id",user.id);
          await queryClient.invalidateQueries({queryKey:["agent-studio-workspace",data.id,user.id]});
          toast.error(failureText);
        } finally {
          window.removeEventListener("beforeunload", warnBeforeUnload);
        }
      }
    } catch(error) {
      toast.error(error instanceof Error?error.message:"Could not create your project.");
    } finally {setBusy(false);}
  };

  // Work sent over from the AI chat fills the form and waits for the person to press build.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("draft") !== "chat") return;
    try {
      const draft = JSON.parse(localStorage.getItem("devstudio.chat-draft") || "null") as { name?: string; description?: string } | null;
      localStorage.removeItem("devstudio.chat-draft");
      if (draft?.description) { setProjectName(draft.name ?? ""); setDescription(draft.description); }
    } catch { /* The form simply starts empty. */ }
    params.delete("draft");
    window.history.replaceState({}, "", window.location.pathname + (params.size ? "?" + params.toString() : ""));
  }, []);

  useEffect(() => {
    if (!user || resumeDraftHandledRef.current) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("resume") !== "1") return;
    resumeDraftHandledRef.current = true;
    let draft: { name?: string; description?: string; blank?: boolean; framework?: "auto"|AgentFramework; modelTier?: "fast"|"architect" } | null = null;
    try { draft = JSON.parse(localStorage.getItem("devstudio.pending-project") || "null"); } catch { /* The missing or invalid draft is handled by the check below. */ }
    if (!draft) { toast.error("Your saved project draft could not be restored. Please enter it again."); return; }
    try { localStorage.removeItem("devstudio.pending-project"); } catch { /* The restored draft is already in memory; continue creating the workspace. */ }
    if (draft.framework) setFramework(draft.framework);
    if (draft.modelTier) setModelTier(draft.modelTier);
    setProjectName(draft.name ?? "");
    setDescription(draft.description ?? "");
    params.delete("resume");
    window.history.replaceState({}, "", window.location.pathname + (params.size ? "?" + params.toString() : ""));
    void startProject(draft.description ?? "", Boolean(draft.blank), draft.name, draft.framework ?? "auto", draft.modelTier ?? "fast");
  }, [user]);

  const openGitHubImport = async () => {
    // Public repository imports must work even when the user has not connected GitHub.
    setGithubOpen(true);
    setGithubError("");
    setGithubLoading(true);
    setGithubAccount(null);
    setGithubRepos([]);
    try {
      const account = await getConnectedGitHubAccount({ data: {} });
      setGithubAccount(account);
      try {
        const repositories = await listConnectedGitHubRepositories({ data: {} });
        setGithubRepos(repositories);
      } catch (error) {
        setGithubError(error instanceof Error ? error.message : "Could not load connected repositories. Public URL import is still available above.");
      }
    } catch {
      setGithubError("GitHub is not connected. You can still import any public repository using its URL above. Connect GitHub only to browse your private and connected repositories.");
    } finally {
      setGithubLoading(false);
    }
  };

  const importGitHubRepo = async (repo: typeof githubRepos[number]) => {
    if (!user || githubImporting) return;
    setGithubImporting(repo.full_name);
    setGithubError("");
    try {
      const imported = await importConnectedGitHubRepository({
        data: { owner: repo.owner.login, repo: repo.name, branch: repo.default_branch },
      });
      await queryClient.invalidateQueries({ queryKey: ["agent-studio-projects", user.id] });
      setGithubOpen(false);
      toast.success(`Imported ${imported.importedCount} files, including ${imported.binaryAssetCount} binary assets, from ${repo.full_name}.`);
      void navigate({
        to: "/studio/$projectId",
        params: {
          projectId: imported.projectId,
        },
      });
    } catch (error) {
      setGithubError(error instanceof Error ? error.message : "Could not import this repository.");
      toast.error(error instanceof Error ? error.message : "Could not import this repository.");
    } finally {
      setGithubImporting(null);
    }
  };

  const importGitHubByUrl = async () => {
    if (!user || githubImporting) return;
    const raw = githubPublicUrl.trim();
    let parsedUrl: URL;
    try { parsedUrl = new URL(/^https?:\/\//i.test(raw) ? raw : "https://" + raw); } catch { setGithubError("Enter a valid GitHub repository URL."); return; }
    if (!/^(?:www\.)?github\.com$/i.test(parsedUrl.hostname)) { setGithubError("Only github.com repository URLs are supported."); return; }
    const segments = parsedUrl.pathname.split("/").filter(Boolean);
    const owner = segments[0] ?? "";
    const repoName = (segments[1] ?? "").replace(/\.git$/i, "");
    if (!/^[A-Za-z0-9_.-]+$/.test(owner) || !/^[A-Za-z0-9_.-]+$/.test(repoName)) { setGithubError("Enter a repository URL such as https://github.com/owner/repository."); return; }
    const branch = segments[2] === "tree" && segments.length > 3 ? decodeURIComponent(segments.slice(3).join("/")) : undefined;
    setGithubImporting(owner + "/" + repoName);
    setGithubError("");
    try {
      const imported = await importConnectedGitHubRepository({ data: { owner, repo: repoName, ...(branch ? { branch } : {}) } });
      await queryClient.invalidateQueries({ queryKey: ["agent-studio-projects", user.id] });
      setGithubOpen(false);
      toast.success("Imported " + imported.importedCount + " files from " + owner + "/" + repoName + ".");
      void navigate({ to: "/studio/$projectId", params: { projectId: imported.projectId } });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not import this public repository.";
      setGithubError(message);
      toast.error(message);
    } finally { setGithubImporting(null); }
  };

  const filteredGitHubRepos = githubRepos.filter((repo) =>
    (repo.full_name + " " + (repo.description ?? "")).toLowerCase().includes(githubSearch.toLowerCase())
  );

  const renameProject = async (project: AgentProject) => {
    const entered = await promptDialog({ title: "Rename project", action: "Rename", field: { label: "Project name", defaultValue: project.name, maxLength: 100, validate: (value) => value.trim() ? null : "Enter a project name." } });
    if (entered === null) return;
    const name = entered.trim().replace(/\s+/g, " ");
    if (!name) { toast.error("Project name cannot be empty."); return; }
    if (name.length > 100) { toast.error("Project names must be 100 characters or fewer."); return; }
    if (name === project.name) return;
    const { error } = await supabase.from("agent_projects").update({ name }).eq("id", project.id).eq("user_id", user!.id);
    if (error) { toast.error("Could not rename this project: " + error.message); return; }
    await queryClient.invalidateQueries({ queryKey: ["agent-studio-projects", user!.id] });
    toast.success("Project renamed.");
  };

  const duplicateProject = async (project: AgentProject) => {
    if (!user || busy) return;
    setBusy(true);
    const createdStoragePaths: string[] = [];
    let newProjectId: string | null = null;
    try {
      const [{ data: source, error: sourceError }, sourceFiles, { data: sourceAssets, error: assetError }] = await Promise.all([
        supabase.from("agent_projects").select("name,description,framework,messages").eq("id", project.id).eq("user_id", user.id).single(),
        import("@/lib/project-files").then(({ loadProjectFiles }) => loadProjectFiles(project.id)),
        supabase.from("agent_project_assets").select("file_path,storage_path,mime_type,size_bytes,sha256").eq("project_id", project.id).eq("user_id", user.id),
      ]);
      if (sourceError) throw sourceError;
      if (assetError) throw assetError;
      const newName = (source.name || project.name) + " copy";
      const { data: created, error: createError } = await supabase.from("agent_projects").insert({
        user_id: user.id,
        name: newName.slice(0, 100),
        description: source.description || "",
        framework: source.framework || project.framework || "vite",
        files: {},
        messages: Array.isArray(source.messages) ? source.messages : [],
        published: false,
        slug: null,
        workspace_settings: {},
      }).select("id").single();
      if (createError) throw createError;
      newProjectId = created.id;
      await createPrivateGitHubRepositoryForProject({ data: { projectId: created.id } });

      if (Object.keys(sourceFiles).length) {
        const { saveProjectFiles: saveFiles } = await import("@/lib/project-files");
        await saveFiles(created.id, user.id, sourceFiles);
      }

      const copiedAssetRows: Array<{ project_id: string; user_id: string; file_path: string; storage_path: string; mime_type: string; size_bytes: number; sha256: string }> = [];
      for (const asset of (sourceAssets ?? []).filter((item) => !isInternalRuntimeProjectPath(item.file_path))) {
        const { data: blob, error: downloadError } = await supabase.storage.from("builder-project-assets").download(asset.storage_path);
        if (downloadError || !blob) throw new Error("Could not copy asset " + asset.file_path + ": " + (downloadError?.message || "file unavailable"));
        const storagePath = user.id + "/" + created.id + "/" + crypto.randomUUID() + "/" + asset.file_path;
        const { error: uploadError } = await supabase.storage.from("builder-project-assets").upload(storagePath, blob, { contentType: asset.mime_type, upsert: false });
        if (uploadError) throw new Error("Could not duplicate asset " + asset.file_path + ": " + uploadError.message);
        createdStoragePaths.push(storagePath);
        copiedAssetRows.push({ project_id: created.id, user_id: user.id, file_path: asset.file_path, storage_path: storagePath, mime_type: asset.mime_type, size_bytes: asset.size_bytes, sha256: asset.sha256 });
      }
      if (copiedAssetRows.length) {
        const { error: insertAssetsError } = await supabase.from("agent_project_assets").insert(copiedAssetRows);
        if (insertAssetsError) throw insertAssetsError;
      }
      await queryClient.invalidateQueries({ queryKey: ["agent-studio-projects", user.id] });
      toast.success("Project duplicated, including its saved files and assets.");
      await navigate({ to: "/studio/$projectId", params: { projectId: created.id } });
    } catch (error) {
      if (createdStoragePaths.length) await supabase.storage.from("builder-project-assets").remove(createdStoragePaths);
      if (newProjectId) await supabase.from("agent_projects").delete().eq("id", newProjectId).eq("user_id", user.id);
      toast.error(error instanceof Error ? error.message : "Could not duplicate this project.");
    } finally {
      setBusy(false);
    }
  };

  const downloadProject = async (project: AgentProject) => {
    if (!user || busy) return;
    setBusy(true);
    try {
      await downloadProjectArchive(project.id, user.id, project.name);
      toast.success("Project ZIP download started.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not download this project.");
    } finally {
      setBusy(false);
    }
  };

  const transferProjectByEmail = async (project: AgentProject) => {
    if (!user || busy) return;
    const recipientEmail = await promptDialog({
      title: "Send a copy of “" + project.name + "”",
      description: "The recipient gets a complete copy in their DevStudio account. Your project stays in yours.",
      action: "Send copy",
      field: { label: "Email of their ExpertsTeam account", type: "email", placeholder: "name@example.com", validate: (value) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim()) ? null : "Enter a valid email address." },
    });
    if (recipientEmail === null) return;
    const normalizedEmail = recipientEmail.trim().toLowerCase();
    setBusy(true);
    try {
      const result = await copyProjectToEmail({ data: { projectId: project.id, recipientEmail: normalizedEmail } });
      toast.success("Project copy delivered to " + result.recipientEmail + "'s DevStudio account.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not transfer this project.");
    } finally {
      setBusy(false);
    }
  };

  const toggleShowcase = async (project: AgentProject) => {
    if (!user) return;
    if (!project.published && (!project.slug || !project.deployment_url)) {
      toast.error("Publish this project to production first. Then you can add it to the public Showcase.");
      return;
    }
    const nextPublished = !project.published;
    const isNodeProject = ["node", "node.js", "nodejs"].includes(String(project.framework).toLowerCase());
    if (isNodeProject) {
      setBusy(true);
      try {
        if (nextPublished) {
          await deployNodeProject({ data: { projectId: project.id, recordDeployment: true } });
        } else {
          await stopNodeDeployment({ data: { projectId: project.id } });
          const { error } = await supabase.from("agent_projects").update({ published: false }).eq("id", project.id).eq("user_id", user.id);
          if (error) throw error;
        }
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ["agent-studio-projects", user.id] }),
          queryClient.invalidateQueries({ queryKey: ["public-project-showcase"] }),
        ]);
        toast.success(nextPublished ? "Node.js API restarted and added to the public Showcase." : "Node.js API stopped and removed from the public Showcase.");
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Could not update the Node.js deployment.");
      } finally {
        setBusy(false);
      }
      return;
    }
    const { error } = await supabase.from("agent_projects").update({ published: nextPublished }).eq("id", project.id).eq("user_id", user.id);
    if (error) { toast.error("Could not update Showcase visibility: " + error.message); return; }
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["agent-studio-projects", user.id] }),
      queryClient.invalidateQueries({ queryKey: ["public-project-showcase"] }),
    ]);
    toast.success(nextPublished ? "Project added to the public Showcase." : "Project removed from the public Showcase.");
  };

  const deleteProject = async (project: AgentProject) => {
    if (!user || busy) return;
    if (!(await confirmDialog({ title: "Delete “" + project.name + "”?", description: "Its files, assets, published releases and agent machines are deleted for good.", action: "Delete project", danger: true }))) return;
    setBusy(true);
    try {
      if (["node", "node.js", "nodejs"].includes(String(project.framework).toLowerCase()) && project.deployment_url && !project.deployment_url.includes("/storage/v1/object/public/published-apps/")) {
        await stopNodeDeployment({ data: { projectId: project.id } });
      }
      const terminalCleanup = await deleteProjectTerminals({ data: { projectId: project.id } });
      if (terminalCleanup.failures.length) {
        const details = terminalCleanup.failures
          .map((failure) => failure.accountId + " · " + failure.name + " · " + failure.error)
          .join("; ")
          .slice(0, 600);
        throw new Error("Could not delete every project terminal workspace. The project was not deleted; retry in a moment. " + details);
      }
      const { data: linkedDomains, error: linkedDomainsError } = await supabase.from("agent_project_domains")
        .select("id").eq("project_id", project.id).eq("user_id", user.id);
      if (linkedDomainsError) throw new Error("Could not load custom domains: " + linkedDomainsError.message);
      for (const domain of linkedDomains ?? []) {
        await removeDomain({ data: { domainId: domain.id } });
      }

      // Remove every public production release before deleting the project row.
      // The bucket is public for downloads, but deletion is owner-scoped by its
      // first path segment and the published-apps Storage policy.
      const { data: deployments, error: deploymentError } = await supabase.from("agent_project_deployments")
        .select("release_id").eq("project_id", project.id).eq("user_id", user.id);
      if (deploymentError) throw new Error("Could not load published releases: " + deploymentError.message);
      const releaseFiles: string[] = [];
      const collectReleaseFiles = async (folder: string): Promise<void> => {
        for (let offset = 0; ; offset += 1000) {
          const { data, error: listError } = await supabase.storage.from("published-apps").list(folder, { limit: 1000, offset });
          if (listError) throw new Error("Could not inspect published release files: " + listError.message);
          for (const item of data ?? []) {
            const itemPath = folder + "/" + item.name;
            if (item.id || item.metadata) releaseFiles.push(itemPath);
            else await collectReleaseFiles(itemPath);
          }
          if (!data || data.length < 1000) break;
        }
      };
      for (const release of deployments ?? []) {
        if (release.release_id) await collectReleaseFiles(user.id + "/" + project.id + "/" + release.release_id);
      }
      for (let i = 0; i < releaseFiles.length; i += 100) {
        const { error: removeError } = await supabase.storage.from("published-apps").remove(releaseFiles.slice(i, i + 100));
        if (removeError) throw new Error("Could not remove public release files: " + removeError.message);
      }

      const { data: assets, error: assetError } = await supabase.from("agent_project_assets").select("storage_path").eq("project_id", project.id).eq("user_id", user.id);
      if (assetError) throw assetError;
      const paths = (assets ?? []).map((asset) => asset.storage_path);
      for (let i = 0; i < paths.length; i += 100) {
        const { error: removeError } = await supabase.storage.from("builder-project-assets").remove(paths.slice(i, i + 100));
        if (removeError) throw new Error("Could not remove saved project assets: " + removeError.message);
      }
      const { error } = await supabase.from("agent_projects").delete().eq("id", project.id).eq("user_id", user.id);
      if (error) throw error;
      await queryClient.invalidateQueries({ queryKey: ["agent-studio-projects", user.id] });
      await queryClient.invalidateQueries({ queryKey: ["public-project-showcase"] });
      toast.success("Project deleted.");
      if (terminalCleanup.failures.length) toast.info("One or more project terminal workspaces could not be deleted and may need another cleanup attempt.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not delete this project.");
    } finally {
      setBusy(false);
    }
  };

  const copyProjectLink=async(id:string)=>{
    try {
      const project = projects.data?.find((item) => item.id === id);
      const isPublic = Boolean(project?.published && project.slug);
      const path = isPublic ? "/apps/" + project!.slug : "/studio/" + id;
      await navigator.clipboard.writeText(new URL(path, window.location.origin).toString());
      toast.success(isPublic ? "Public app link copied." : "Private workspace link copied.");
    } catch {
      toast.error("Could not copy the project link.");
    }
  };

  return <main className="relative isolate min-h-screen overflow-hidden bg-[#04070f] text-slate-100"><ExpertBackground/>
    <header className="sticky top-0 z-20 flex h-[52px] items-center justify-between border-b border-[#1e293b]/80 bg-[#070b14]/75 backdrop-blur-xl px-4 sm:px-7">
      <div className="flex items-center gap-3"><div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#3B82F6]/10 text-[#93C5FD]"><Code2 size={18}/></div><span className="text-sm font-semibold tracking-wide">DevStudio</span><span className="hidden text-xs text-slate-500 sm:inline">·</span><Link to="/" className="hidden text-xs text-slate-400 hover:text-white sm:inline">← Back to ExpertsTeam</Link></div>
      <div className="flex items-center gap-2">{!user && <><a href="/auth?next=%2Fdevstudio&mode=signin" className="rounded-lg px-3 py-2 text-xs text-slate-300 hover:bg-white/5">Sign in</a><a href="/auth?next=%2Fdevstudio&mode=signup" className="rounded-lg bg-[#2563EB] px-3 py-2 text-xs font-semibold text-white hover:bg-[#3B82F6]">Create account</a></>}<Link to="/devstudio/pricing" className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#111827] px-3 text-xs font-medium text-slate-300 transition hover:border-[#3B82F6]/50 hover:text-white"><Zap size={13}/> <span className="max-sm:sr-only">Plans</span></Link><button type="button" onClick={()=>setConnectionsOpen(value=>!value)} className="inline-flex h-8 items-center gap-2 rounded-lg border border-[#1E293B] bg-[#111827] px-3 text-xs font-medium text-slate-300 transition hover:border-[#3B82F6]/50 hover:text-white"><Code2 size={13}/> <span className="max-sm:sr-only">Connections</span></button><Link to="/earn" className="whitespace-nowrap rounded-full border border-amber-300/30 bg-amber-300/10 px-3 py-1.5 text-xs font-semibold text-amber-200">⚡ Credits</Link>{user && <div className="flex h-8 w-8 items-center justify-center rounded-full bg-slate-700 text-xs font-bold">{(user.email??"U").slice(0,1).toUpperCase()}</div>}</div>
    </header>
    {githubOpen && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 backdrop-blur-sm sm:p-6" role="dialog" aria-modal="true" aria-labelledby="github-import-title">
      <div ref={githubRef} className="flex max-h-[min(760px,92vh)] w-full max-w-[680px] flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#0b1220] shadow-2xl shadow-black/50">
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
          <div className="flex items-center gap-3"><div className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/5 text-white"><Github size={21}/></div><div><h2 id="github-import-title" className="text-base font-semibold text-white">Import from GitHub</h2><p className="mt-0.5 text-xs text-slate-400">Import your repositories or any public GitHub repository</p></div></div>
          <button type="button" onClick={()=>setGithubOpen(false)} aria-label="Close GitHub import" className="rounded-lg p-2 text-slate-400 hover:bg-white/10 hover:text-white"><X size={18}/></button>
        </div>
        <div className="border-b border-white/10 p-4">
          <div className="mb-3 flex gap-2">
            <Input value={githubPublicUrl} onChange={e=>setGithubPublicUrl(e.target.value)} placeholder="Public repo: https://github.com/owner/repository" className="h-10 border-white/10 bg-[#070c15] text-sm text-white"/>
            <Button type="button" onClick={()=>void importGitHubByUrl()} disabled={Boolean(githubImporting)||!githubPublicUrl.trim()} className="h-10 shrink-0 bg-[#2563EB] text-white hover:bg-[#3B82F6]">{githubImporting ? "Importing…" : "Import URL"}</Button>
          </div>
          <p className="mb-3 text-[11px] text-slate-500">Import any public GitHub repository, including repositories owned by other people or organizations. No connection to the owner is needed. Connect your own GitHub account only to browse your private and connected repositories.</p>
          {githubAccount && <div className="mb-3 flex items-center gap-3 rounded-xl border border-emerald-400/20 bg-emerald-400/5 p-3"><img src={githubAccount.avatar_url} alt="" referrerPolicy="no-referrer" className="h-10 w-10 rounded-full border border-white/10"/><div className="min-w-0 flex-1"><p className="text-xs font-semibold text-blue-200">Connected GitHub account</p><a href={githubAccount.html_url} target="_blank" rel="noreferrer" className="text-sm font-medium text-white hover:underline">{githubAccount.name || githubAccount.login} · @{githubAccount.login}</a></div><span className="rounded-full bg-emerald-400/10 px-2 py-1 text-[11px] text-emerald-200">Authorized</span></div>}
          <div className="relative"><Search size={15} className="absolute left-3 top-3 text-slate-500"/><Input value={githubSearch} onChange={e=>setGithubSearch(e.target.value)} placeholder="Search your connected repositories…" className="h-10 border-white/10 bg-[#070c15] pl-9 text-sm text-white"/></div>
          <div className="mt-3 flex items-center gap-2 text-[11px] text-slate-500"><Lock size={12}/> Private repositories are included when your GitHub authorization allows access.</div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          {githubLoading ? <div className="flex items-center justify-center gap-2 py-16 text-sm text-slate-400"><RefreshCw size={16} className="animate-spin"/> Loading your GitHub repositories…</div>
          : githubError && !githubRepos.length ? <div className="py-12 text-center"><Github size={30} className="mx-auto mb-3 text-slate-600"/><p className="mx-auto max-w-md text-sm text-rose-300">{githubError}</p><Button type="button" onClick={()=>void openGitHubImport()} className="mt-4 gap-2 bg-white/10 text-white hover:bg-white/15"><RefreshCw size={14}/> Try again</Button><p className="mt-3 text-xs text-slate-500">If GitHub is not connected yet, open DevStudio Connections.</p><button type="button" onClick={()=>{setGithubOpen(false);setConnectionsOpen(true);}} className="mt-2 inline-block text-xs text-blue-300 hover:text-blue-200">Open DevStudio Connections</button></div>
          : filteredGitHubRepos.length ? <div className="space-y-2">{filteredGitHubRepos.map(repo=><div key={repo.id} className="flex items-center gap-3 rounded-xl border border-white/8 bg-white/[0.025] p-3 transition hover:border-emerald-400/25 hover:bg-white/[0.045]">
            <img src={repo.owner.avatar_url} alt="" className="h-9 w-9 shrink-0 rounded-full border border-white/10"/><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><p className="truncate text-sm font-semibold text-slate-100">{repo.full_name}</p>{repo.private?<span className="inline-flex items-center gap-1 rounded-full bg-amber-400/10 px-2 py-0.5 text-[11px] text-amber-200"><Lock size={10}/> Private</span>:<span className="inline-flex items-center gap-1 rounded-full bg-sky-400/10 px-2 py-0.5 text-[11px] text-sky-200"><Globe size={10}/> Public</span>}</div><p className="mt-1 truncate text-xs text-slate-500">{repo.description || "No description"} · <span className="inline-flex items-center gap-1"><GitBranch size={10}/>{repo.default_branch}</span></p></div><Button type="button" size="sm" disabled={Boolean(githubImporting)} onClick={()=>void importGitHubRepo(repo)} className="shrink-0 bg-blue-500 text-xs font-semibold text-slate-950 hover:bg-blue-400">{githubImporting===repo.full_name?"Importing…":"Import"}</Button>
          </div>)}</div> : <div className="py-14 text-center text-sm text-slate-500">{githubRepos.length ? "No repositories match your search." : "No repositories were returned for this GitHub account."}</div>}
          {githubError && githubRepos.length>0 && <p className="mt-3 rounded-lg border border-rose-400/20 bg-rose-400/5 p-3 text-xs text-rose-300">{githubError}</p>}
        </div>
        <div className="flex items-center justify-between border-t border-white/10 px-5 py-3 text-[11px] text-slate-500"><span>{githubRepos.length} repositories available</span><button type="button" onClick={()=>void openGitHubImport()} disabled={githubLoading||Boolean(githubImporting)} className="inline-flex items-center gap-1.5 text-slate-300 hover:text-white disabled:opacity-50"><RefreshCw size={12}/> Refresh list</button></div>
      </div>
    </div>}

    <section className="relative z-10 mx-auto max-w-[1240px] px-4 pb-12 pt-12 sm:px-7 sm:pt-16">
      <div className="grid items-center gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(420px,0.92fr)] lg:gap-14">
        <div className="max-w-xl">
          <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-[#3B82F6]/25 bg-[#3B82F6]/10 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-[0.2em] text-[#93C5FD]"><Sparkles size={13}/> DevStudio workspace</div>
          <h1 className="text-4xl font-semibold leading-[1.08] tracking-tight text-white sm:text-5xl xl:text-6xl">Turn your next idea into a <span className="text-[#60A5FA]">real project.</span></h1>
          <p className="mt-5 max-w-lg text-sm leading-7 text-[#94A3B8] sm:text-base">Start with a name and a clear description. DevStudio sets up your workspace, then you can build, edit, preview and ship from one place.</p>
          <div className="mt-8 flex flex-wrap gap-5 text-xs text-[#94A3B8]">
            <span className="inline-flex items-center gap-2"><Code2 size={14} className="text-[#60A5FA]"/> Full-stack workspace</span>
            <span className="inline-flex items-center gap-2"><GitBranch size={14} className="text-[#60A5FA]"/> Git-backed projects</span>
            <span className="inline-flex items-center gap-2"><Zap size={14} className="text-[#60A5FA]"/> Free to get started</span>
          </div>
        </div>
        <div className="rounded-2xl border border-[#26364D] bg-[#0D1422]/95 p-5 shadow-[0_24px_90px_rgba(0,0,0,0.35)] sm:p-7">
          <div className="mb-4 flex items-start justify-between gap-4">
            <div><p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-[#60A5FA]">New workspace</p><h2 className="mt-2 text-xl font-semibold text-white sm:text-2xl">Get started</h2><p className="mt-1 text-xs leading-5 text-[#94A3B8]">Give your project an identity and tell us what it should do.</p></div>
            <div className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-[#3B82F6]/25 bg-[#3B82F6]/10 text-[#93C5FD]"><FolderCode size={21}/></div>
          </div>
          <div className="space-y-3">
            <div className="space-y-1.5"><label htmlFor="devstudio-project-name" className="block text-xs font-semibold text-[#CBD5E1]">Project name</label><Input id="devstudio-project-name" value={projectName} onChange={e=>setProjectName(e.target.value)} maxLength={100} required placeholder="e.g. Atlas Commerce" className="h-10 border-[#26364D] bg-[#080E18] px-3 text-sm text-white placeholder:text-[#7C8BA1] focus-visible:ring-[#3B82F6]"/></div>
            <div className="space-y-1.5"><label htmlFor="devstudio-project-description" className="block text-xs font-semibold text-[#CBD5E1]">Project description</label><textarea id="devstudio-project-description" value={description} onChange={e=>setDescription(e.target.value)} rows={2} maxLength={500} placeholder="Describe the product, its main features, who will use it, and what you want it to accomplish…" className="min-h-[76px] max-h-28 w-full resize-y rounded-lg border border-[#26364D] bg-[#080E18] px-3 py-2 text-sm leading-5 text-white outline-none transition placeholder:text-[#7C8BA1] focus:border-[#3B82F6] focus:ring-2 focus:ring-[#3B82F6]/15"/></div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-2"><label className="block text-[11px] font-medium text-[#94A3B8]">Framework</label><select value={framework} onChange={e=>setFramework(e.target.value as "auto"|AgentFramework)} className="h-10 w-full rounded-lg border border-[#26364D] bg-[#080E18] px-3 text-xs text-[#E2E8F0]">{FRAMEWORK_OPTIONS.map(o=><option key={o.value} value={o.value}>{o.label}</option>)}</select></div>
              <div className="space-y-2"><label className="block text-[11px] font-medium text-[#94A3B8]">Build mode</label><select value={modelTier} onChange={e=>setModelTier(e.target.value as "fast"|"architect")} className="h-10 w-full rounded-lg border border-[#26364D] bg-[#080E18] px-3 text-xs text-[#E2E8F0]"><option value="fast">Fast · 1 EC</option><option value="architect">Architect · 3 EC</option></select></div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#1E293B] pt-4">
              <button type="button" onClick={()=>void openGitHubImport()} className="inline-flex items-center gap-2 rounded-lg px-2 py-2 text-xs text-[#94A3B8] transition hover:bg-white/5 hover:text-white"><Github size={14}/> Import from GitHub</button>
              <Button disabled={busy||!projectName.trim()||!description.trim()} onClick={()=>void startProject(description)} className="h-9 bg-[#2563EB] px-5 text-xs font-semibold text-white hover:bg-[#3B82F6]">{busy?"Creating workspace…":"Get started →"}</Button>
            </div>
          </div>
          <p className="mt-4 text-[11px] leading-5 text-[#7C8BA1]">You can change the framework and project details later. Your project files remain in your workspace.</p>
          <div className="mt-3 flex flex-wrap gap-2">{templates.map(t=><button key={t.label} type="button" onClick={()=>{setDescription(t.prompt);setFramework(t.framework as AgentFramework);}} className="rounded-full border border-[#26364D] bg-[#111827] px-3 py-2 text-[11px] text-[#CBD5E1] transition hover:border-[#3B82F6]/50 hover:text-white">{t.label}</button>)}</div>
        </div>
      </div>
      <section className="mt-16">
        <div className="mb-5 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div><h2 className="text-lg font-semibold">Your Projects <span className="ml-1 text-sm font-normal text-slate-500">({projects.data?.length??0})</span></h2><p className="mt-1 text-xs text-slate-500">Your private workspaces, all in one place.</p></div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative"><Search size={14} className="absolute left-3 top-2.5 text-slate-500"/><Input value={search} onChange={e=>setSearch(e.target.value)} aria-label="Search projects" placeholder="Search projects" className="h-9 w-[180px] border-white/10 bg-[#111827] pl-8 text-xs"/></div>
            {["all","nextjs","tanstack","vite","vue"].map(f=><button key={f} type="button" onClick={()=>setFilter(f)} className={`rounded-full px-3 py-2 text-[11px] ${filter===f?"bg-[#3B82F6]/15 text-[#93C5FD]":"text-slate-400 hover:bg-white/5"}`}>{f==="all"?"All":f==="nextjs"?"Next.js":f==="vite"?"Vite":f==="vue"?"Vue":"TanStack"}</button>)}
            <Button onClick={()=>void startProject("",true)} disabled={busy} className="h-9 gap-1.5 bg-white/10 text-xs text-white hover:bg-white/15"><Plus size={14}/> Blank Project</Button>
          </div>
        </div>
        {!user?<div className="py-12 text-center text-sm text-slate-400">Sign in to view and manage your saved projects.</div>:projects.isLoading?<div className="py-16 text-center text-sm text-slate-500">Loading projects…</div>:projects.isError?<div className="py-16 text-center text-sm text-rose-300">Could not load projects. Refresh and try again.</div>:visibleProjects.length?<div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{visibleProjects.map(project=><article key={project.id} className={`group relative overflow-visible rounded-xl border border-white/10 bg-[#111827] transition hover:border-[#3B82F6]/35`}>
          <div className="relative z-10 h-36 rounded-t-xl bg-gradient-to-br from-slate-800 via-[#111827] to-blue-950/40">{project.thumbnail_url?<img src={project.thumbnail_url} alt="" loading="lazy" decoding="async" fetchPriority="low" className="h-full w-full object-cover"/>:<div className="flex h-full items-center justify-center"><div className="rounded-2xl border border-white/10 bg-black/20 p-5 text-[#93C5FD]"><FolderCode size={34}/></div></div>}<span className="absolute left-3 top-3 rounded-md border border-white/10 bg-black/50 px-2 py-1 text-[11px] font-semibold uppercase tracking-wide text-slate-200">{project.framework||"Project"}</span><DropdownMenu><DropdownMenuTrigger asChild><button type="button" className="absolute right-3 top-3 grid h-8 w-8 place-items-center rounded-lg bg-black/55 text-white outline-none hover:bg-black/75 focus-visible:ring-2 focus-visible:ring-[#3B82F6]" aria-label={"Actions for " + project.name}><MoreHorizontal size={16}/></button></DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-48 border-[#26364D] bg-[#0D1322] text-[#E2E8F0]">
              <DropdownMenuItem className="h-9 gap-2 text-xs focus:bg-white/[0.07] focus:text-white" onSelect={()=>void copyProjectLink(project.id)}><Copy size={13}/> {project.published && project.slug ? "Copy public link" : "Copy workspace link"}</DropdownMenuItem>
              <DropdownMenuItem className="h-9 gap-2 text-xs focus:bg-white/[0.07] focus:text-white" onSelect={()=>void renameProject(project)}><Pencil size={13}/> Rename</DropdownMenuItem>
              <DropdownMenuItem className="h-9 gap-2 text-xs focus:bg-white/[0.07] focus:text-white" disabled={busy} onSelect={()=>void duplicateProject(project)}><Copy size={13}/> Duplicate</DropdownMenuItem>
              <DropdownMenuItem className="h-9 gap-2 text-xs focus:bg-white/[0.07] focus:text-white" disabled={busy} onSelect={()=>void downloadProject(project)}><Download size={13}/> Download ZIP</DropdownMenuItem>
              <DropdownMenuItem className="h-9 gap-2 text-xs focus:bg-white/[0.07] focus:text-white" disabled={busy} onSelect={()=>void transferProjectByEmail(project)}><Send size={13}/> Send a copy</DropdownMenuItem>
              <DropdownMenuItem className="h-9 gap-2 text-xs focus:bg-white/[0.07] focus:text-white" disabled={busy} onSelect={()=>void toggleShowcase(project)}>{project.published?<><EyeOff size={13}/> Remove from Showcase</>:<><Rocket size={13}/> Add to Showcase</>}</DropdownMenuItem>
              <DropdownMenuSeparator className="bg-[#1E293B]"/>
              <DropdownMenuItem disabled={busy} className="h-9 gap-2 text-xs text-rose-300 focus:bg-rose-500/10 focus:text-rose-200" onSelect={()=>void deleteProject(project)}><Trash2 size={13}/> Delete project</DropdownMenuItem>
            </DropdownMenuContent></DropdownMenu></div>
          <div className="p-4"><h3 className="truncate text-sm font-semibold">{project.name}</h3><p className="mt-1 min-h-8 line-clamp-2 text-xs text-slate-500">{project.description||"No description yet"}</p><div className="mt-4 flex items-center justify-between border-t border-white/5 pt-3"><button type="button" onClick={()=>void copyProjectLink(project.id)} className="flex items-center gap-1.5 text-xs text-slate-400 hover:text-white"><Copy size={13}/> {project.published && project.slug ? "Copy public app link" : "Copy workspace link"}</button><Link reloadDocument to="/studio/$projectId" params={{projectId:project.id}} className="flex items-center gap-1 text-xs font-semibold text-[#93C5FD] hover:text-white">Open <ExternalLink size={13}/></Link></div></div>
        </article>)}</div>:<div className="rounded-2xl border border-dashed border-white/10 px-5 py-16 text-center"><FolderCode className="mx-auto mb-3 h-9 w-9 text-slate-600"/><h3 className="font-medium">No projects found</h3><p className="mt-2 text-sm text-slate-500">Enter a project name and description above, or create a blank project.</p></div>}
      </section>
    </section>
      {/* Outside the section above: its z-index would put the page header over this panel. */}
      {connectionsOpen && <div className="fixed inset-0 z-[120] bg-black/60 backdrop-blur-[2px]" role="presentation" onMouseDown={(event)=>{if(event.target===event.currentTarget)setConnectionsOpen(false);}}><aside ref={connectionsRef} role="dialog" aria-modal="true" aria-labelledby="devstudio-dashboard-connections-title" className="absolute inset-y-0 right-0 flex w-full max-w-[min(520px,94vw)] flex-col overflow-hidden border-l border-[#26364D] bg-[#0B0F17] shadow-2xl"><div className="flex shrink-0 items-center justify-between border-b border-[#1E293B] px-5 py-4"><div><h2 id="devstudio-dashboard-connections-title" className="text-lg font-semibold text-white">Connections</h2><p className="mt-0.5 text-xs text-[#94A3B8]">Accounts and keys your projects can use.</p></div><button type="button" onClick={()=>setConnectionsOpen(false)} aria-label="Close connections" className="rounded-lg border border-[#26364D] p-2 text-[#94A3B8] hover:bg-white/5 hover:text-white"><X size={16}/></button></div><div className="min-h-0 flex-1 overflow-y-auto p-4"><PluginCenterPanel/></div></aside></div>}
      {authPromptOpen && !user && <div className="fixed inset-0 z-[160] grid place-items-center bg-black/75 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="devstudio-auth-title"><div ref={authPromptRef} className="w-full max-w-sm rounded-2xl border border-[#26364D] bg-[#0D1422] p-6 shadow-2xl"><div className="mb-3 grid h-10 w-10 place-items-center rounded-xl border border-[#3B82F6]/30 bg-[#3B82F6]/10 text-[#93C5FD]"><Lock size={19}/></div><h2 id="devstudio-auth-title" className="text-lg font-semibold text-white">Save your project and continue</h2><p className="mt-2 text-sm leading-6 text-[#94A3B8]">Your project name and description are saved in this browser until you continue. Sign in or create a free account and DevStudio will create your workspace automatically.</p><div className="mt-5 grid gap-2"><Button onClick={()=>window.location.assign("/auth?next="+encodeURIComponent("/devstudio?resume=1")+"&mode=signup")} className="bg-[#2563EB] text-white hover:bg-[#3B82F6]">Create account</Button><Button variant="outline" onClick={()=>window.location.assign("/auth?next="+encodeURIComponent("/devstudio?resume=1")+"&mode=signin")}>Sign in</Button><Button variant="ghost" onClick={()=>setAuthPromptOpen(false)}>Keep editing as guest</Button></div></div></div>}
  </main>;
}
