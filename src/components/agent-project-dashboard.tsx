import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Link, useNavigate } from "@tanstack/react-router";
import { Code2, FolderCode, Plus, Search, Copy, ExternalLink, Sparkles, Zap, Github, MoreHorizontal, X, GitBranch, Lock, Globe, RefreshCw, Pencil, Trash2, Rocket, Eye, EyeOff } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/use-auth";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { deleteAgentProjectTerminals, deployNodeProjectToDaytona, runCodingAgent, stopNodeProjectDeployment } from "@/lib/agent.functions";
import { createFrameworkStarterFiles, detectAgentFramework, FRAMEWORK_OPTIONS, type AgentFramework } from "@/lib/framework-scaffolds";
import { saveProjectFiles } from "@/lib/project-files";
import { isInternalRuntimeProjectPath } from "@/lib/agent-project-paths";
import { getConnectedGitHubAccount, listConnectedGitHubRepositories, importConnectedGitHubRepository, createPrivateGitHubRepositoryForProject } from "@/lib/github-import.functions";
import { removeProjectCustomDomain } from "@/lib/deployment.functions";
import { PluginCenterPanel } from "@/components/plugin-center";

type AgentProject = { id:string; name:string; description:string; framework:string; updated_at:string; thumbnail_url:string|null; slug:string|null; deployment_url:string|null; published:boolean };

function ExpertBackground() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    let width = 0, height = 0, frame = 0, raf = 0, lastFrameAt = 0;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const particles = Array.from({ length: 76 }, (_, i) => ({
      x: ((i * 7919) % 1000) / 1000,
      y: ((i * 3571 + 173) % 1000) / 1000,
      radius: 0.45 + ((i * 13) % 12) / 10,
      phase: i * 1.71,
      speed: 0.12 + ((i * 7) % 10) / 45,
    }));
    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = width + "px";
      canvas.style.height = height + "px";
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    const draw = (timestamp = performance.now()) => {
      if (document.hidden) return;
      // 30 FPS is visually smooth for this ambient background while cutting
      // canvas work in half on low-power devices.
      if (!reducedMotion && lastFrameAt && timestamp - lastFrameAt < 1000 / 30) {
        raf = window.requestAnimationFrame(draw);
        return;
      }
      const delta = lastFrameAt ? timestamp - lastFrameAt : 1000 / 60;
      lastFrameAt = timestamp;
      frame += reducedMotion ? 0.25 : delta / (1000 / 60);
      const t = frame * 0.006;
      ctx.clearRect(0, 0, width, height);
      ctx.fillStyle = "#04070f";
      ctx.fillRect(0, 0, width, height);

      // Soft, layered aurora ribbons.
      ctx.save();
      ctx.globalCompositeOperation = "screen";
      ctx.filter = "blur(30px)";
      const aurora = (color: string, offset: number, lift: number) => {
        const gradient = ctx.createLinearGradient(0, height * 0.04, width, height * 0.54);
        gradient.addColorStop(0, "rgba(4, 7, 15, 0)");
        gradient.addColorStop(0.32, color);
        gradient.addColorStop(0.72, color);
        gradient.addColorStop(1, "rgba(4, 7, 15, 0)");
        ctx.beginPath();
        ctx.moveTo(-width * 0.1, height * (0.25 + lift));
        ctx.bezierCurveTo(width * 0.18, height * (0.02 + Math.sin(t + offset) * 0.08), width * 0.34, height * (0.45 + Math.cos(t * 0.8 + offset) * 0.08), width * 0.57, height * (0.2 + lift));
        ctx.bezierCurveTo(width * 0.76, height * (0.02 + Math.sin(t * 0.7 + offset) * 0.1), width * 0.86, height * (0.36 + Math.cos(t + offset) * 0.08), width * 1.12, height * (0.12 + lift));
        ctx.strokeStyle = gradient;
        ctx.lineWidth = Math.max(54, width * 0.085);
        ctx.lineCap = "round";
        ctx.stroke();
      };
      aurora("rgba(59, 130, 246, 0.30)", 0.4, 0.02);
      aurora("rgba(59, 130, 246, 0.34)", 2.7, 0.12);
      ctx.restore();

      // Floating light forms replace the distracting perspective grids.
      // Slow, translucent orbital halos and soft light blooms add depth without UI-like lines.
      ctx.save();
      const blooms = [
        { x: 0.12, y: 0.36, r: 0.23, color: "rgba(59, 130, 246, 0.10)", phase: 0.2 },
        { x: 0.86, y: 0.28, r: 0.27, color: "rgba(59, 130, 246, 0.11)", phase: 2.1 },
        { x: 0.68, y: 0.72, r: 0.18, color: "rgba(45, 212, 191, 0.07)", phase: 4.0 },
        { x: 0.28, y: 0.78, r: 0.16, color: "rgba(96, 165, 250, 0.06)", phase: 5.2 },
      ];
      for (const bloom of blooms) {
        const driftX = Math.sin(t * 0.22 + bloom.phase) * width * 0.025;
        const driftY = Math.cos(t * 0.18 + bloom.phase) * height * 0.018;
        const x = width * bloom.x + driftX;
        const y = height * bloom.y + driftY;
        const radius = Math.min(width, height) * bloom.r;
        const glow = ctx.createRadialGradient(x, y, 0, x, y, radius);
        glow.addColorStop(0, bloom.color);
        glow.addColorStop(0.48, bloom.color.replace(/0\.\d+\)$/, "0.035)"));
        glow.addColorStop(1, "rgba(4, 7, 15, 0)");
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "rgba(125, 211, 252, 0.055)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.ellipse(x, y, radius * 0.72, radius * 0.19, Math.sin(t * 0.12 + bloom.phase) * 0.35, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();

      // Twinkling particles: independent points, with no connecting lines or grid.
      const points = particles.map((p) => ({
        x: p.x * width + Math.sin(t * p.speed + p.phase) * 10,
        y: p.y * height + Math.cos(t * p.speed + p.phase) * 7,
        alpha: 0.16 + (Math.sin(t * 1.8 + p.phase) + 1) * 0.22,
        radius: p.radius,
      }));
      ctx.save();
      for (let i = 0; i < points.length; i++) {
        const point = points[i];
        if (!point) continue;
        ctx.beginPath();
        ctx.arc(point.x, point.y, point.radius, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(186, 230, 253, ${point.alpha})`;
        ctx.fill();
      }
      ctx.restore();

      // Edge vignette preserves legibility in the central workspace.
      const vignette = ctx.createRadialGradient(width * 0.5, height * 0.42, Math.min(width, height) * 0.12, width * 0.5, height * 0.5, Math.max(width, height) * 0.78);
      vignette.addColorStop(0, "rgba(4, 7, 15, 0.02)");
      vignette.addColorStop(0.58, "rgba(4, 7, 15, 0.18)");
      vignette.addColorStop(1, "rgba(2, 4, 10, 0.88)");
      ctx.fillStyle = vignette;
      ctx.fillRect(0, 0, width, height);
      if (!reducedMotion && !document.hidden) raf = window.requestAnimationFrame(draw);
    };
    const handleResize = () => {
      resize();
      if (reducedMotion) draw();
    };
    const handleVisibilityChange = () => {
      if (document.hidden) {
        window.cancelAnimationFrame(raf);
        raf = 0;
      } else if (!reducedMotion && !raf) {
        lastFrameAt = 0;
        raf = window.requestAnimationFrame(draw);
      } else if (reducedMotion) {
        resize();
        draw();
      }
    };
    resize();
    draw();
    window.addEventListener("resize", handleResize);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener("resize", handleResize);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, []);

  return <canvas id="expert-bg-canvas" ref={canvasRef} aria-hidden="true" className="pointer-events-none fixed inset-0 z-0" />;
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
  const deployNodeProject = useServerFn(deployNodeProjectToDaytona);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [projectName,setProjectName] = useState("");
  const [description,setDescription] = useState("");
  const [connectionsOpen,setConnectionsOpen] = useState(false);
  useEffect(() => { const params = new URLSearchParams(window.location.search); if (params.has("connections") || params.has("plugin_connected") || params.has("plugin_error")) setConnectionsOpen(true); }, []);
  const [framework,setFramework] = useState<"auto"|AgentFramework>("auto");
  const [modelTier,setModelTier] = useState<"fast"|"architect">("fast");
  const [search,setSearch] = useState("");
  const [filter,setFilter] = useState("all");
  const [busy,setBusy] = useState(false);
  const [menuId,setMenuId] = useState<string|null>(null);
  const [githubOpen,setGithubOpen] = useState(false);
  const [githubRepos,setGithubRepos] = useState<Array<{id:number;name:string;full_name:string;description:string|null;private:boolean;default_branch:string;html_url:string;updated_at:string;owner:{login:string;avatar_url:string}}>>([]);
  const [githubAccount,setGithubAccount] = useState<{login:string;name:string|null;avatar_url:string;html_url:string}|null>(null);
  const [githubLoading,setGithubLoading] = useState(false);
  const [githubImporting,setGithubImporting] = useState<string|null>(null);
  const [githubSearch,setGithubSearch] = useState("");
  const [githubPublicUrl,setGithubPublicUrl] = useState("");
  const [githubError,setGithubError] = useState("");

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

  const startProject = async (initialPrompt:string, blank=false) => {
    if(!user){toast.error("Sign in to create a project.");return;}
    if(busy)return;
    if(!blank && !projectName.trim()){toast.error("Please enter a project name to get started.");return;}
    if(!blank && !initialPrompt.trim()){toast.error("Please describe what you would like to build.");return;}
    if(!blank && projectName.trim().length>100){toast.error("Project names must be 100 characters or fewer.");return;}
    setBusy(true);
    // Blank Project must start exactly empty: no scaffold, manifest, index.html,
    // placeholder source files, or background starter-file save.
    // Keep the selected framework only as workspace metadata when one was chosen.
    const chosen = framework==="auto" ? (blank ? "html" : detectAgentFramework(initialPrompt)) : framework;
    const name = blank ? "Untitled Project" : projectName.trim().replace(/\s+/g," ");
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
      await createPrivateGitHubRepositoryForProject({ data: { projectId: data.id } });
      if (Object.keys(starter).length > 0) await saveProjectFiles(data.id,user.id,starter);

      // Open the project workspace as soon as its record and starter files exist.
      // AI generation must never keep the user stranded on the welcome dashboard.
      await queryClient.invalidateQueries({queryKey:["agent-studio-projects",user.id]});
      await navigate({to:"/studio/$projectId",params:{projectId:data.id}});
      toast.success(blank?"Blank project created.":"Workspace opened. Building your project…");

      if(!blank){
        try {
          const result = await runCodingAgent({data:{prompt:initialPrompt,mode:"build",modelTier,framework:chosen,files:starter,history:[],}});
          const generated = (result as {files?:Record<string,string|null>}).files ?? {};
          const merged = {...starter};
          for(const [path,value] of Object.entries(generated)){if(typeof value==="string") merged[path]=value; else if(value===null) delete merged[path];}
          await saveProjectFiles(data.id,user.id,merged);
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
        }
      }
    } catch(error) {
      toast.error(error instanceof Error?error.message:"Could not create your project.");
    } finally {setBusy(false);}
  };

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
    const entered = window.prompt("Rename project", project.name);
    if (entered === null) return;
    const name = entered.trim().replace(/\s+/g, " ");
    if (!name) { toast.error("Project name cannot be empty."); return; }
    if (name.length > 100) { toast.error("Project names must be 100 characters or fewer."); return; }
    if (name === project.name) return;
    const { error } = await supabase.from("agent_projects").update({ name }).eq("id", project.id).eq("user_id", user!.id);
    if (error) { toast.error("Could not rename this project: " + error.message); return; }
    await queryClient.invalidateQueries({ queryKey: ["agent-studio-projects", user!.id] });
    setMenuId(null);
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
      setMenuId(null);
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

  const toggleShowcase = async (project: AgentProject) => {
    if (!user) return;
    if (!project.published && (!project.slug || !project.deployment_url)) {
      toast.error("Publish this project to production first. Then you can add it to the public Showcase.");
      setMenuId(null);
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
        setMenuId(null);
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
    setMenuId(null);
    toast.success(nextPublished ? "Project added to the public Showcase." : "Project removed from the public Showcase.");
  };

  const deleteProject = async (project: AgentProject) => {
    if (!user || !window.confirm('Permanently delete "' + project.name + '" and all its saved files and assets? This cannot be undone.')) return;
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
        throw new Error("Could not delete every temporary Daytona sandbox. The project was not deleted; retry when Daytona is available. " + details);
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
      setMenuId(null);
      toast.success("Project deleted.");
      if (terminalCleanup.failures.length) toast.info("One or more Daytona terminal sandboxes could not be deleted and may need cleanup in Daytona.");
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

  if(!user) return <main className="relative isolate min-h-screen overflow-hidden bg-[#04070f] px-5 text-slate-100"><ExpertBackground/><div className="relative z-10 flex min-h-screen items-center justify-center"><div className="max-w-sm text-center"><Code2 className="mx-auto mb-4 h-10 w-10 text-blue-400"/><h1 className="text-xl font-semibold">Sign in to DevStudio</h1><p className="mt-2 text-sm text-slate-400">Your projects are saved in your private workspace.</p><Link to="/auth"><Button className="mt-5">Sign in</Button></Link></div></div></main>;

  return <main className="relative isolate min-h-screen overflow-hidden bg-[#04070f] text-slate-100"><ExpertBackground/>
    <header className="sticky top-0 z-20 flex h-[52px] items-center justify-between border-b border-[#1e293b]/80 bg-[#070b14]/75 backdrop-blur-xl px-4 sm:px-7">
      <div className="flex items-center gap-3"><div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-400/10 text-blue-300"><Code2 size={18}/></div><span className="text-sm font-semibold tracking-wide">DevStudio</span><span className="hidden text-xs text-slate-500 sm:inline">·</span><Link to="/" className="hidden text-xs text-slate-400 hover:text-white sm:inline">← Back to ExpertsTeam</Link></div>
      <div className="flex items-center gap-2"><button type="button" onClick={()=>setConnectionsOpen(value=>!value)} className="inline-flex h-8 items-center gap-2 rounded-lg border border-[#1E293B] bg-[#111827] px-3 text-xs font-medium text-slate-300 transition hover:border-[#3B82F6]/50 hover:text-white"><Code2 size={13}/> Connections</button><Link to="/earn" className="rounded-full border border-amber-300/30 bg-amber-300/10 px-3 py-1.5 text-xs font-semibold text-amber-200">⚡ Credits</Link><div className="flex h-8 w-8 items-center justify-center rounded-full bg-slate-700 text-xs font-bold">{(user.email??"U").slice(0,1).toUpperCase()}</div></div>
    </header>\n    {githubOpen && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 backdrop-blur-sm sm:p-6" role="dialog" aria-modal="true" aria-labelledby="github-import-title">
      <div className="flex max-h-[min(760px,92vh)] w-full max-w-[680px] flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#0b1220] shadow-2xl shadow-black/50">
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
          <div className="flex items-center gap-3"><div className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/5 text-white"><Github size={21}/></div><div><h2 id="github-import-title" className="text-base font-semibold text-white">Import from GitHub</h2><p className="mt-0.5 text-xs text-slate-400">Import your repositories or any public GitHub repository</p></div></div>
          <button type="button" onClick={()=>setGithubOpen(false)} aria-label="Close GitHub import" className="rounded-lg p-2 text-slate-400 hover:bg-white/10 hover:text-white"><X size={18}/></button>
        </div>
        <div className="border-b border-white/10 p-4">
          <div className="mb-3 flex gap-2">
            <Input value={githubPublicUrl} onChange={e=>setGithubPublicUrl(e.target.value)} placeholder="Public repo: https://github.com/owner/repository" className="h-10 border-white/10 bg-[#070c15] text-sm text-white"/>
            <Button type="button" onClick={()=>void importGitHubByUrl()} disabled={Boolean(githubImporting)||!githubPublicUrl.trim()} className="h-10 shrink-0 bg-[#2563EB] text-white hover:bg-[#3B82F6]">{githubImporting ? "Importing…" : "Import URL"}</Button>
          </div>
          <p className="mb-3 text-[10px] text-slate-500">Import any public GitHub repository, including repositories owned by other people or organizations. No connection to the owner is needed. Connect your own GitHub account only to browse your private and connected repositories.</p>
          {githubAccount && <div className="mb-3 flex items-center gap-3 rounded-xl border border-emerald-400/20 bg-emerald-400/5 p-3"><img src={githubAccount.avatar_url} alt="" referrerPolicy="no-referrer" className="h-10 w-10 rounded-full border border-white/10"/><div className="min-w-0 flex-1"><p className="text-xs font-semibold text-blue-200">Connected GitHub account</p><a href={githubAccount.html_url} target="_blank" rel="noreferrer" className="text-sm font-medium text-white hover:underline">{githubAccount.name || githubAccount.login} · @{githubAccount.login}</a></div><span className="rounded-full bg-emerald-400/10 px-2 py-1 text-[10px] text-emerald-200">Authorized</span></div>}
          <div className="relative"><Search size={15} className="absolute left-3 top-3 text-slate-500"/><Input value={githubSearch} onChange={e=>setGithubSearch(e.target.value)} placeholder="Search your connected repositories…" className="h-10 border-white/10 bg-[#070c15] pl-9 text-sm text-white"/></div>
          <div className="mt-3 flex items-center gap-2 text-[11px] text-slate-500"><Lock size={12}/> Private repositories are included when your GitHub authorization allows access.</div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          {githubLoading ? <div className="flex items-center justify-center gap-2 py-16 text-sm text-slate-400"><RefreshCw size={16} className="animate-spin"/> Loading your GitHub repositories…</div>
          : githubError && !githubRepos.length ? <div className="py-12 text-center"><Github size={30} className="mx-auto mb-3 text-slate-600"/><p className="mx-auto max-w-md text-sm text-rose-300">{githubError}</p><Button type="button" onClick={()=>void openGitHubImport()} className="mt-4 gap-2 bg-white/10 text-white hover:bg-white/15"><RefreshCw size={14}/> Try again</Button><p className="mt-3 text-xs text-slate-500">If GitHub is not connected yet, open DevStudio Connections.</p><button type="button" onClick={()=>{setGithubOpen(false);setConnectionsOpen(true);}} className="mt-2 inline-block text-xs text-blue-300 hover:text-blue-200">Open DevStudio Connections</button></div>
          : filteredGitHubRepos.length ? <div className="space-y-2">{filteredGitHubRepos.map(repo=><div key={repo.id} className="flex items-center gap-3 rounded-xl border border-white/8 bg-white/[0.025] p-3 transition hover:border-emerald-400/25 hover:bg-white/[0.045]">
            <img src={repo.owner.avatar_url} alt="" className="h-9 w-9 shrink-0 rounded-full border border-white/10"/><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><p className="truncate text-sm font-semibold text-slate-100">{repo.full_name}</p>{repo.private?<span className="inline-flex items-center gap-1 rounded-full bg-amber-400/10 px-2 py-0.5 text-[10px] text-amber-200"><Lock size={10}/> Private</span>:<span className="inline-flex items-center gap-1 rounded-full bg-sky-400/10 px-2 py-0.5 text-[10px] text-sky-200"><Globe size={10}/> Public</span>}</div><p className="mt-1 truncate text-xs text-slate-500">{repo.description || "No description"} · <span className="inline-flex items-center gap-1"><GitBranch size={10}/>{repo.default_branch}</span></p></div><Button type="button" size="sm" disabled={Boolean(githubImporting)} onClick={()=>void importGitHubRepo(repo)} className="shrink-0 bg-blue-500 text-xs font-semibold text-slate-950 hover:bg-emerald-400">{githubImporting===repo.full_name?"Importing…":"Import"}</Button>
          </div>)}</div> : <div className="py-14 text-center text-sm text-slate-500">{githubRepos.length ? "No repositories match your search." : "No repositories were returned for this GitHub account."}</div>}
          {githubError && githubRepos.length>0 && <p className="mt-3 rounded-lg border border-rose-400/20 bg-rose-400/5 p-3 text-xs text-rose-300">{githubError}</p>}
        </div>
        <div className="flex items-center justify-between border-t border-white/10 px-5 py-3 text-[11px] text-slate-500"><span>{githubRepos.length} repositories available</span><button type="button" onClick={()=>void openGitHubImport()} disabled={githubLoading||Boolean(githubImporting)} className="inline-flex items-center gap-1.5 text-slate-300 hover:text-white disabled:opacity-50"><RefreshCw size={12}/> Refresh list</button></div>
      </div>
    </div>}

    <section className="relative z-10 mx-auto max-w-[1240px] px-4 pb-12 pt-12 sm:px-7 sm:pt-16">
      <div className="grid items-center gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(420px,0.92fr)] lg:gap-14">
        <div className="max-w-xl">
          <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-[#3B82F6]/25 bg-[#3B82F6]/10 px-3 py-1.5 text-[10px] font-semibold uppercase tracking-[0.2em] text-[#93C5FD]"><Sparkles size={13}/> DevStudio workspace</div>
          <h1 className="text-4xl font-semibold leading-[1.08] tracking-tight text-white sm:text-5xl xl:text-6xl">Turn your next idea into a <span className="text-[#60A5FA]">real project.</span></h1>
          <p className="mt-5 max-w-lg text-sm leading-7 text-[#94A3B8] sm:text-base">Start with a name and a clear description. DevStudio sets up your workspace, then you can build, edit, preview and ship from one place.</p>
          <div className="mt-8 flex flex-wrap gap-5 text-xs text-[#94A3B8]">
            <span className="inline-flex items-center gap-2"><Code2 size={14} className="text-[#60A5FA]"/> Full-stack workspace</span>
            <span className="inline-flex items-center gap-2"><GitBranch size={14} className="text-[#60A5FA]"/> Git-backed projects</span>
            <span className="inline-flex items-center gap-2"><Zap size={14} className="text-[#60A5FA]"/> Free to get started</span>
          </div>
        </div>
        <div className="rounded-2xl border border-[#26364D] bg-[#0D1422]/95 p-5 shadow-[0_24px_90px_rgba(0,0,0,0.35)] sm:p-7">
          <div className="mb-6 flex items-start justify-between gap-4">
            <div><p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-[#60A5FA]">New workspace</p><h2 className="mt-2 text-xl font-semibold text-white sm:text-2xl">Get started</h2><p className="mt-1 text-xs leading-5 text-[#94A3B8]">Give your project an identity and tell us what it should do.</p></div>
            <div className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-[#3B82F6]/25 bg-[#3B82F6]/10 text-[#93C5FD]"><FolderCode size={21}/></div>
          </div>
          <div className="space-y-5">
            <div className="space-y-2"><label htmlFor="devstudio-project-name" className="block text-xs font-semibold text-[#CBD5E1]">Project name</label><Input id="devstudio-project-name" value={projectName} onChange={e=>setProjectName(e.target.value)} maxLength={100} required placeholder="e.g. Atlas Commerce" className="h-12 border-[#26364D] bg-[#080E18] px-4 text-sm text-white placeholder:text-[#64748B] focus-visible:ring-[#3B82F6]"/></div>
            <div className="space-y-2"><label htmlFor="devstudio-project-description" className="block text-xs font-semibold text-[#CBD5E1]">Project description</label><textarea id="devstudio-project-description" value={description} onChange={e=>setDescription(e.target.value)} rows={5} maxLength={500} placeholder="Describe the product, its main features, who will use it, and what you want it to accomplish…" className="min-h-[142px] w-full resize-y rounded-xl border border-[#26364D] bg-[#080E18] px-4 py-3 text-sm leading-6 text-white outline-none transition placeholder:text-[#64748B] focus:border-[#3B82F6] focus:ring-2 focus:ring-[#3B82F6]/15"/></div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-2"><label className="block text-[11px] font-medium text-[#94A3B8]">Framework</label><select value={framework} onChange={e=>setFramework(e.target.value as "auto"|AgentFramework)} className="h-10 w-full rounded-lg border border-[#26364D] bg-[#080E18] px-3 text-xs text-[#E2E8F0]">{FRAMEWORK_OPTIONS.map(o=><option key={o.value} value={o.value}>{o.label}</option>)}</select></div>
              <div className="space-y-2"><label className="block text-[11px] font-medium text-[#94A3B8]">Build mode</label><select value={modelTier} onChange={e=>setModelTier(e.target.value as "fast"|"architect")} className="h-10 w-full rounded-lg border border-[#26364D] bg-[#080E18] px-3 text-xs text-[#E2E8F0]"><option value="fast">Fast · 1 EC</option><option value="architect">Architect · 3 EC</option></select></div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#1E293B] pt-4">
              <button type="button" onClick={()=>void openGitHubImport()} className="inline-flex items-center gap-2 rounded-lg px-2 py-2 text-xs text-[#94A3B8] transition hover:bg-white/5 hover:text-white"><Github size={14}/> Import from GitHub</button>
              <Button disabled={busy||!projectName.trim()||!description.trim()} onClick={()=>void startProject(description)} className="h-11 bg-[#2563EB] px-6 text-xs font-semibold text-white hover:bg-[#3B82F6]">{busy?"Creating workspace…":"Get started →"}</Button>
            </div>
          </div>
          <p className="mt-4 text-[10px] leading-5 text-[#64748B]">You can change the framework and project details later. Your project files remain in your workspace.</p>
          <div className="mt-5 flex flex-wrap gap-2">{templates.map(t=><button key={t.label} type="button" onClick={()=>{setDescription(t.prompt);setFramework(t.framework as AgentFramework);}} className="rounded-full border border-[#26364D] bg-[#111827] px-3 py-2 text-[10px] text-[#CBD5E1] transition hover:border-[#3B82F6]/50 hover:text-white">{t.label}</button>)}</div>
        </div>
      </div>
      {connectionsOpen && <section className="mt-12 rounded-2xl border border-[#26364D] bg-[#0B1220]/95 p-4 sm:p-6"><PluginCenterPanel/><div className="mt-5 border-t border-[#1E293B] pt-4 text-xs text-[#94A3B8]">Need a Supabase project URL and publishable key? <Link to="/connections" className="text-[#93C5FD] underline">Configure Supabase project credentials</Link>.</div></section>}
      <section className="mt-16">
        <div className="mb-5 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div><h2 className="text-lg font-semibold">Your Projects <span className="ml-1 text-sm font-normal text-slate-500">({projects.data?.length??0})</span></h2><p className="mt-1 text-xs text-slate-500">Your private workspaces, all in one place.</p></div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative"><Search size={14} className="absolute left-3 top-2.5 text-slate-500"/><Input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search projects" className="h-9 w-[180px] border-white/10 bg-[#111827] pl-8 text-xs"/></div>
            {["all","nextjs","tanstack","vite","vue"].map(f=><button key={f} type="button" onClick={()=>setFilter(f)} className={`rounded-full px-3 py-2 text-[11px] capitalize ${filter===f?"bg-emerald-400/15 text-emerald-300":"text-slate-400 hover:bg-white/5"}`}>{f==="all"?"All":f==="nextjs"?"Next.js":f==="vite"?"Vite":f==="vue"?"Vue":"TanStack"}</button>)}
            <Button onClick={()=>void startProject("",true)} disabled={busy} className="h-9 gap-1.5 bg-white/10 text-xs text-white hover:bg-white/15"><Plus size={14}/> Blank Project</Button>
          </div>
        </div>
        {projects.isLoading?<div className="py-16 text-center text-sm text-slate-500">Loading projects…</div>:projects.isError?<div className="py-16 text-center text-sm text-rose-300">Could not load projects. Refresh and try again.</div>:visibleProjects.length?<div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{visibleProjects.map(project=><article key={project.id} className={`group relative overflow-visible rounded-xl border border-white/10 bg-[#111827] transition hover:border-emerald-400/30 ${menuId===project.id?"z-30":""}`}>
          <div className="relative z-10 h-36 rounded-t-xl bg-gradient-to-br from-slate-800 via-[#111827] to-blue-950/40">{project.thumbnail_url?<img src={project.thumbnail_url} alt="" loading="lazy" decoding="async" fetchPriority="low" className="h-full w-full object-cover"/>:<div className="flex h-full items-center justify-center"><div className="rounded-2xl border border-white/10 bg-black/20 p-5 text-emerald-300"><FolderCode size={34}/></div></div>}<span className="absolute left-3 top-3 rounded-md border border-white/10 bg-black/50 px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-slate-200">{project.framework||"Project"}</span><button type="button" onClick={()=>setMenuId(menuId===project.id?null:project.id)} className="absolute right-3 top-3 rounded-md bg-black/50 p-2 text-white hover:bg-black/70" aria-label="Project menu"><MoreHorizontal size={16}/></button>{menuId===project.id&&<div className="absolute right-3 top-12 z-30 min-w-44 rounded-lg border border-white/10 bg-[#0b0f17] p-1 shadow-xl"><Link to="/studio/$projectId" params={{projectId:project.id}} className="block rounded px-3 py-2 text-xs hover:bg-white/5">Open</Link><button type="button" onClick={()=>void copyProjectLink(project.id)} className="block w-full rounded px-3 py-2 text-left text-xs hover:bg-white/5">Copy link</button><button type="button" onClick={()=>void renameProject(project)} className="flex w-full items-center gap-2 rounded px-3 py-2 text-left text-xs hover:bg-white/5"><Pencil size={12}/> Rename</button><button type="button" disabled={busy} onClick={()=>void duplicateProject(project)} className="flex w-full items-center gap-2 rounded px-3 py-2 text-left text-xs hover:bg-white/5 disabled:opacity-50"><Copy size={12}/> Duplicate</button><button type="button" onClick={()=>void toggleShowcase(project)} className="flex w-full items-center gap-2 rounded px-3 py-2 text-left text-xs hover:bg-white/5">{project.published?<><EyeOff size={12}/> Remove from Showcase</>:<><Rocket size={12}/> Add to Showcase</>}</button><div className="my-1 border-t border-white/10"/><button type="button" disabled={busy} onClick={()=>void deleteProject(project)} className="flex w-full items-center gap-2 rounded px-3 py-2 text-left text-xs text-rose-300 hover:bg-rose-500/10 disabled:opacity-50"><Trash2 size={12}/> Delete project</button></div>}</div>
          <div className="p-4"><h3 className="truncate text-sm font-semibold">{project.name}</h3><p className="mt-1 min-h-8 line-clamp-2 text-xs text-slate-500">{project.description||"No description yet"}</p><div className="mt-4 flex items-center justify-between border-t border-white/5 pt-3"><button type="button" onClick={()=>void copyProjectLink(project.id)} className="flex items-center gap-1.5 text-xs text-slate-400 hover:text-white"><Copy size={13}/> {project.published && project.slug ? "Copy public app link" : "Copy workspace link"}</button><Link to="/studio/$projectId" params={{projectId:project.id}} className="flex items-center gap-1 text-xs font-semibold text-emerald-300 hover:text-emerald-200">Open <ExternalLink size={13}/></Link></div></div>
        </article>)}</div>:<div className="rounded-2xl border border-dashed border-white/10 px-5 py-16 text-center"><FolderCode className="mx-auto mb-3 h-9 w-9 text-slate-600"/><h3 className="font-medium">No projects found</h3><p className="mt-2 text-sm text-slate-500">Enter a project name and description above, or create a blank project.</p></div>}
      </section>
    </section>
  </main>;
}
