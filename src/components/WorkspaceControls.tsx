/* eslint-disable @typescript-eslint/no-explicit-any */
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Clock3, Copy, Database, ExternalLink, Github, KeyRound, Layers3, TerminalSquare, Plus, RotateCcw, Save, Share2, Trash2, X, Globe, GitBranch, Settings } from "lucide-react";
import { toast } from "sonner";
import { confirmDialog, useOverlay } from "@/components/studio/studio-dialogs";
import { DeploymentHistoryPanel } from "@/components/deployment-history-panel";
import { ProjectSecurityPanel } from "@/components/project-security-panel";
import { supabase } from "@/integrations/supabase/client";
import { beginGitHubPluginOAuth, beginSupabasePluginOAuth } from "@/lib/plugin-oauth.functions";
import { createPrivateGitHubRepositoryForProject, listConnectedGitHubRepositories, syncAgentProjectGitHub, transferProjectRepositoryToGitHub } from "@/lib/github-import.functions";

type GitHubTransferProject = { projectId: string; projectName: string; repository: string };
import { deleteProjectEnvironmentVariable, listProjectEnvironmentKeys, saveProjectEnvironmentVariable } from "@/lib/project-secrets.functions";
import { addProjectCustomDomain, removeProjectCustomDomain, verifyProjectCustomDomain } from "@/lib/deployment.functions";
import { deployProjectToVercel, getVercelProjectAccessSettings, listVercelProjectDeployments, rollbackVercelDeployment } from "@/lib/vercel-deploy.functions";
import { configureNetlifySourceBuild, deleteNetlifyEnvironmentVariable, deployProjectToGitHubPages, deployProjectToNetlify, listNetlifyDeployments, listNetlifyEnvironmentVariables, rollbackNetlifyDeployment, saveNetlifyEnvironmentVariable } from "@/lib/hosting-deploy.functions";
import { attachOwnSupabaseProject, getOwnSupabaseProjectLink, listOwnSupabaseProjects } from "@/lib/supabase-project-link.functions";

export type WorkspaceModal = "db" | "github" | "deploy" | null;
type Drawer = "checkpoints" | "secrets" | "community" | null;
type Files = Record<string, string>;

export function WorkspaceControls({ projectId, userId, files, onRestore, onFocusChat, onSave, onReload, modal, onModalChange }: {
  projectId: string; userId: string; files: Files; onRestore: (files: Files) => void | Promise<void>;
  onFocusChat: () => void; onSave: () => Promise<void>; onReload: () => Promise<void>; onPublish: () => void; publishing: boolean; publishedUrl: string; modal: WorkspaceModal; onModalChange: (modal: WorkspaceModal) => void;
}) {
  const [drawer, setDrawer] = useState<Drawer>(null);
  const [secretKey, setSecretKey] = useState("");
  const [secretValue, setSecretValue] = useState("");
  const [domainInput, setDomainInput] = useState("");
  const [selectedRepo, setSelectedRepo] = useState("");
  const [selectedBranch, setSelectedBranch] = useState("");
  const [githubTransferOwner, setGithubTransferOwner] = useState("");
  const [busy, setBusy] = useState(false);
  const [providerSettings, setProviderSettings] = useState<"netlify" | "github-pages" | "vercel" | null>(null);
  const [vercelUrl, setVercelUrl] = useState("");
  const [rollbackVercelDeploymentId, setRollbackVercelDeploymentId] = useState<string | null>(null);
  const [rollbackNetlifyDeploymentId, setRollbackNetlifyDeploymentId] = useState<string | null>(null);
  const [netlifyUrl, setNetlifyUrl] = useState("");
  const [netlifyDeployPreviewUrl, setNetlifyDeployPreviewUrl] = useState("");
  const [netlifyDashboardUrl, setNetlifyDashboardUrl] = useState("");
  const [netlifyBuildCommand, setNetlifyBuildCommand] = useState("");
  const [netlifyPublishDirectory, setNetlifyPublishDirectory] = useState("");
  const [netlifyBaseDirectory, setNetlifyBaseDirectory] = useState("");
  const [netlifyDraft, setNetlifyDraft] = useState(false);
  const [netlifyEnvKey, setNetlifyEnvKey] = useState("");
  const [netlifyEnvValue, setNetlifyEnvValue] = useState("");
  const [githubPagesUrl, setGithubPagesUrl] = useState("");
  const [githubPagesWorkflowUrl, setGithubPagesWorkflowUrl] = useState("");
  const [githubPagesRunUrl, setGithubPagesRunUrl] = useState("");
  const [activeDeployTab, setActiveDeployTab] = useState<"netlify" | "github-pages" | "vercel" | "domains" | "history">("vercel");
  const queryClient = useQueryClient();
  const githubOAuth = useServerFn(beginGitHubPluginOAuth);
  const listRepos = useServerFn(listConnectedGitHubRepositories);
  const createPrivateRepo = useServerFn(createPrivateGitHubRepositoryForProject);
  const syncGitHub = useServerFn(syncAgentProjectGitHub);
  const transferRepository = useServerFn(transferProjectRepositoryToGitHub);
  const supabaseOAuth = useServerFn(beginSupabasePluginOAuth);
  const listSecrets = useServerFn(listProjectEnvironmentKeys);
  const saveSecret = useServerFn(saveProjectEnvironmentVariable);
  const deleteSecret = useServerFn(deleteProjectEnvironmentVariable);
  const addDomain = useServerFn(addProjectCustomDomain);
  const verifyDomain = useServerFn(verifyProjectCustomDomain);
  const deployVercel = useServerFn(deployProjectToVercel);
  const getVercelAccess = useServerFn(getVercelProjectAccessSettings);
  const listVercelDeployments = useServerFn(listVercelProjectDeployments);
  const rollbackVercel = useServerFn(rollbackVercelDeployment);
  const deployNetlify = useServerFn(deployProjectToNetlify);
  const rollbackNetlify = useServerFn(rollbackNetlifyDeployment);
  const configureNetlifyBuild = useServerFn(configureNetlifySourceBuild);
  const listNetlifyEnv = useServerFn(listNetlifyEnvironmentVariables);
  const listNetlifyDeploys = useServerFn(listNetlifyDeployments);
  const saveNetlifyEnv = useServerFn(saveNetlifyEnvironmentVariable);
  const deleteNetlifyEnv = useServerFn(deleteNetlifyEnvironmentVariable);
  const deployGitHubPages = useServerFn(deployProjectToGitHubPages);
  const listSupabaseProjects = useServerFn(listOwnSupabaseProjects);
  const rollbackNetlifyRelease = async (deployId: string) => {
    if (!(await confirmDialog({title:"Restore this Netlify release?",description:"The selected release becomes the live site.",action:"Restore release"}))) return;
    setRollbackNetlifyDeploymentId(deployId);
    try {
      const result = await rollbackNetlify({ data: { projectId, deployId } });
      setNetlifyUrl(result.url);
      setNetlifyDeployPreviewUrl(result.deployUrl || "");
      await queryClient.invalidateQueries({ queryKey: ["agent-netlify-deployments", projectId] });
      toast.success(result.message);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Netlify rollback failed.");
    } finally {
      setRollbackNetlifyDeploymentId(null);
    }
  };
  const rollbackVercelRelease = async (deploymentId: string) => {
    if (!(await confirmDialog({title:"Roll production back to this release?",description:"Production domains will point to the selected deployment.",action:"Roll back"}))) return;
    setRollbackVercelDeploymentId(deploymentId);
    try {
      const result = await rollbackVercel({ data: { projectId, deploymentId } });
      toast.success(result.message);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["agent-vercel-deployments", projectId] }),
        queryClient.invalidateQueries({ queryKey: ["agent-vercel-access", projectId] }),
        queryClient.invalidateQueries({ queryKey: ["project-vercel-link", projectId] }),
      ]);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Vercel rollback failed.");
    } finally {
      setRollbackVercelDeploymentId(null);
    }
  };

  const attachSupabaseProject = useServerFn(attachOwnSupabaseProject);
  const [selectedSupabaseRef, setSelectedSupabaseRef] = useState("");

  const checkpoints = useQuery({
    queryKey: ["agent-project-checkpoints", projectId], enabled: Boolean(userId && drawer === "checkpoints"),
    queryFn: async () => {
      const { data, error } = await (supabase as any).from("agent_project_checkpoints").select("id,name,created_at,files")
        .eq("project_id", projectId).eq("user_id", userId).order("created_at", { ascending: false }).limit(30);
      if (error) throw error;
      return (data ?? []) as { id: string; name: string; created_at: string; files: Files }[];
    },
  });
  const ownSupabaseProjects = useQuery({ queryKey:["user-supabase-projects"], enabled:Boolean(userId && modal==="db"), queryFn:()=>listSupabaseProjects({data:{}}) });
  const supabaseProjectLink = useQuery({ queryKey: ["agent-supabase-link", projectId], enabled: Boolean(userId && modal === "db"), queryFn: () => getOwnSupabaseProjectLink({ data: { projectId } }) });
  useEffect(() => { if (supabaseProjectLink.data?.projectRef) setSelectedSupabaseRef(supabaseProjectLink.data.projectRef); }, [supabaseProjectLink.data?.projectRef]);
  const githubRepositories = useQuery({ queryKey: ["agent-github-repositories"], enabled: Boolean(userId && modal === "github"), queryFn: () => listRepos({ data: {} }) });
  const githubLink = useQuery({ queryKey: ["agent-github-link", projectId], enabled: Boolean(userId && (modal === "github" || modal === "deploy")), queryFn: async () => { const { data, error } = await (supabase as any).from("project_repos").select("repo_owner,repo_name,default_branch,active_branch,last_synced_sha").eq("project_id",projectId).eq("user_id",userId).maybeSingle(); if(error)throw error; return data; } });
  const userRoles = useQuery({ queryKey: ["current-user-roles", userId], enabled: Boolean(userId && modal === "github"), queryFn: async () => { const { data, error } = await supabase.from("user_roles").select("role").eq("user_id", userId); if (error) throw error; return data ?? []; } });
  const githubTransferProjects = useQuery({ queryKey: ["github-transfer-projects", userId], enabled: Boolean(userId && modal === "github"), queryFn: async (): Promise<GitHubTransferProject[]> => {
    const [{ data: projects, error: projectsError }, { data: repositories, error: repositoriesError }] = await Promise.all([
      supabase.from("agent_projects").select("id,name").eq("user_id", userId),
      (supabase as any).from("project_repos").select("project_id,repo_owner,repo_name").eq("user_id", userId).ilike("repo_owner", "Expert-Dev-Studio"),
    ]);
    if (projectsError || repositoriesError) throw new Error("Could not load your existing project repositories.");
    const projectRows = (projects ?? []) as Array<{ id: string; name: string }>;
    const repositoryRows = (repositories ?? []) as Array<{ project_id: string; repo_owner: string; repo_name: string }>;
    const names = new Map<string, string>(projectRows.map((project) => [project.id, project.name]));
    return repositoryRows.map((repository) => ({
      projectId: repository.project_id,
      projectName: names.get(repository.project_id) || repository.repo_name,
      repository: repository.repo_owner + "/" + repository.repo_name,
    })).filter((item) => names.has(item.projectId));
  } });
  const vercelAccess = useQuery({
    queryKey: ["agent-vercel-access", projectId],
    enabled: Boolean(userId && modal === "deploy"),
    queryFn: () => getVercelAccess({ data: { projectId } }),
  });
  const netlifyDeployments = useQuery({
    queryKey: ["agent-netlify-deployments", projectId],
    enabled: Boolean(userId && modal === "deploy" && (netlifyDashboardUrl || netlifyUrl)),
    queryFn: () => listNetlifyDeploys({ data: { projectId } }),
    staleTime: 15_000,
  });
  const netlifyEnvironment = useQuery({
    queryKey: ["agent-netlify-env", projectId],
    enabled: Boolean(userId && modal === "deploy" && (netlifyDashboardUrl || netlifyUrl)),
    queryFn: () => listNetlifyEnv({ data: { projectId } }),
    staleTime: 20_000,
  });
  const vercelDeployments = useQuery({
    queryKey: ["agent-vercel-deployments", projectId],
    enabled: Boolean(userId && modal === "deploy" && vercelAccess.data?.connected),
    queryFn: () => listVercelDeployments({ data: { projectId } }),
    staleTime: 15_000,
  });
  const domains = useQuery({
    queryKey: ["agent-project-domains", projectId], enabled: Boolean(userId && modal === "deploy"),
    queryFn: async () => { const { data, error } = await (supabase as any).from("agent_project_domains").select("id,domain,status,verification_host,verification_token,dns_target").eq("project_id",projectId).eq("user_id",userId).order("created_at",{ascending:false}); if(error)throw error; return data ?? []; },
  });
  const communityPosts = useQuery({
    queryKey: ["agent-community-showcase"], enabled: Boolean(drawer === "community"),
    queryFn: async () => { const { data, error } = await supabase.from("community_posts").select("id,title,kind,created_at,profiles:profiles!community_posts_profile_fk(username,display_name)").order("created_at",{ascending:false}).limit(6); if(error)throw error; return (data ?? []) as unknown as {id:string;title:string;kind:string;created_at:string;profiles:{username:string;display_name:string|null}|null}[]; },
  });
  const secrets = useQuery({
    queryKey: ["agent-project-secrets", projectId], enabled: Boolean(userId && drawer === "secrets"),
    queryFn: () => listSecrets({ data: { projectId } }),
  });

  useEffect(() => {
    const handleOAuthMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin || !event.data || event.data.type !== "experts-plugin-oauth" || event.data.provider !== "github") return;
      if (event.data.success) {
        void Promise.all([
          queryClient.invalidateQueries({ queryKey: ["agent-github-repositories"] }),
          queryClient.invalidateQueries({ queryKey: ["agent-github-link", projectId] }),
        ]);
        toast.success("GitHub connected. You're back in this project.");
      } else {
        toast.error(typeof event.data.error === "string" ? event.data.error : "GitHub connection failed.");
      }
      setBusy(false);
    };
    window.addEventListener("message", handleOAuthMessage);
    return () => window.removeEventListener("message", handleOAuthMessage);
  }, [projectId, queryClient]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const connected = params.get("github_connected");
    const error = params.get("github_error");
    if (!connected && !error) return;
    if (connected) {
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: ["agent-github-repositories"] }),
        queryClient.invalidateQueries({ queryKey: ["agent-github-link", projectId] }),
      ]);
      toast.success("GitHub connected. You're back in this project.");
    } else if (error) {
      toast.error(error);
    }
    params.delete("github_connected");
    params.delete("github_error");
    window.history.replaceState(window.history.state, "", window.location.pathname + (params.size ? "?" + params.toString() : ""));
  }, [projectId, queryClient]);

  useEffect(() => {
    if (!drawer && !modal) return;
    const close = (event: KeyboardEvent) => { if (event.key === "Escape") { setDrawer(null); onModalChange(null); } };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [drawer, modal, onModalChange]);

  const createCheckpoint = async () => {
    setBusy(true);
    try {
      const { error } = await (supabase as any).from("agent_project_checkpoints").insert({
        project_id: projectId, user_id: userId, name: "Manual checkpoint", files,
      });
      if (error) throw error;
      await queryClient.invalidateQueries({ queryKey: ["agent-project-checkpoints", projectId] });
      toast.success("Checkpoint created.");
    } catch (error) { toast.error(error instanceof Error ? error.message : "Could not create checkpoint."); }
    finally { setBusy(false); }
  };

  const activeRepository = selectedRepo || (githubLink.data ? githubLink.data.repo_owner + "/" + githubLink.data.repo_name : "");
  const linkedBranch = githubLink.data?.active_branch || githubLink.data?.default_branch || "";
  const branchNeedsLink = Boolean(selectedBranch && selectedBranch !== linkedBranch);
  const linkRepository = async () => {
    if (!selectedRepo) { toast.error("Choose a GitHub repository first."); return; }
    const repository = githubRepositories.data?.find(item => item.full_name === selectedRepo);
    if (!repository) { toast.error("The selected repository is no longer available. Refresh and try again."); return; }
    const [owner, name] = selectedRepo.split("/");
    setBusy(true);
    try {
      const { error } = await (supabase as any).from("project_repos").upsert({
        project_id: projectId, user_id: userId, repo_owner: owner, repo_name: name,
        default_branch: repository.default_branch, active_branch: selectedBranch || repository.default_branch,
        last_synced_sha: null, auto_sync_enabled: false, updated_at: new Date().toISOString(),
      }, { onConflict: "project_id" });
      if (error) throw error;
      await queryClient.invalidateQueries({ queryKey: ["agent-github-link", projectId] });
      await queryClient.invalidateQueries({ queryKey: ["devstudio-github-codespace", projectId] });
      toast.success("GitHub repository linked.");
    } catch (error) { toast.error(error instanceof Error ? error.message : "Could not link repository."); }
    finally { setBusy(false); }
  };
  const transferLinkedRepository = async () => {
    const linked = githubLink.data;
    if (!linked || linked.repo_owner.toLowerCase() !== "expert-dev-studio") {
      toast.error("This project is not stored in the ExpertsTeam GitHub organization.");
      return;
    }
    const destination = githubTransferOwner.trim() || "your connected GitHub account";
    if (!(await confirmDialog({ title: "Transfer " + linked.repo_owner + "/" + linked.repo_name + " to " + destination + "?", action: "Transfer repository", danger: true, description: "GitHub will move the existing repository, preserving its commit history, branches, issues, pull requests, releases, and repository settings. GitHub may adjust collaborator access or features based on the destination account plan. This cannot be undone from DevStudio." }))) return;
    setBusy(true);
    try {
      await onSave();
      await syncGitHub({ data: { projectId, direction: "push" } });
      const result = await transferRepository({ data: {
        projectId,
        ...(githubTransferOwner.trim() ? { destinationOwner: githubTransferOwner.trim() } : {}),
        confirmed: true,
      } });
      setGithubTransferOwner("");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["agent-github-link", projectId] }),
        queryClient.invalidateQueries({ queryKey: ["agent-github-repositories"] }),
      ]);
      toast.success("Repository transferred to " + result.repository + ". DevStudio is now linked to your GitHub-owned project.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "GitHub repository transfer failed.");
    } finally {
      setBusy(false);
    }
  };

  const transferAllLinkedRepositories = async () => {
    const projects = githubTransferProjects.data ?? [];
    if (!projects.length) { toast.info("There are no existing project repositories in the ExpertsTeam organization to transfer."); return; }
    const destination = githubTransferOwner.trim() || "your connected GitHub account";
    const projectList = projects.slice(0, 8).map(item => item.projectName).join(", ");
    if (!(await confirmDialog({ title: "Transfer all " + projects.length + " project repositories to " + destination + "?", action: "Transfer all", danger: true, description: projectList + (projects.length > 8 ? ", and " + (projects.length - 8) + " more" : "") + ". DevStudio will push each latest saved project first. GitHub preserves repository history, branches, issues, pull requests, releases, and settings. GitHub may adjust collaborator access or features based on the destination account plan. This action cannot be undone from DevStudio." }))) return;
    setBusy(true);
    const transferred: string[] = [];
    const failed: string[] = [];
    try {
      await onSave();
      for (const item of projects) {
        try {
          await syncGitHub({ data: { projectId: item.projectId, direction: "push" } });
          const result = await transferRepository({ data: {
            projectId: item.projectId,
            ...(githubTransferOwner.trim() ? { destinationOwner: githubTransferOwner.trim() } : {}),
            confirmed: true,
          } });
          transferred.push(result.repository);
        } catch (error) {
          failed.push(item.repository + ": " + (error instanceof Error ? error.message : "Transfer failed"));
        }
      }
      setGithubTransferOwner("");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["agent-github-link", projectId] }),
        queryClient.invalidateQueries({ queryKey: ["agent-github-repositories"] }),
        queryClient.invalidateQueries({ queryKey: ["github-transfer-projects", userId] }),
      ]);
      if (failed.length) {
        toast.error("Transferred " + transferred.length + " of " + projects.length + " repositories. " + failed.slice(0, 2).join(" · "));
      } else {
        toast.success("Transferred all " + transferred.length + " project repositories to your GitHub account.");
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Bulk project transfer could not finish.");
    } finally {
      setBusy(false);
    }
  };

  const syncRepository = async (direction: "push" | "pull") => {
    if (!activeRepository) { toast.error("Connect GitHub and select a repository first."); return; }
    const linkedRepository = githubLink.data ? githubLink.data.repo_owner + "/" + githubLink.data.repo_name : "";
    if (selectedRepo && selectedRepo !== linkedRepository) { toast.error("Link the selected repository before syncing."); return; }
    if (branchNeedsLink) { toast.error("Link the selected branch before syncing."); return; }
    if (direction === "pull" && !(await confirmDialog({ title: "Replace the files here with the ones on GitHub?", description: "Save a checkpoint first if you may want the current version back.", action: "Pull from GitHub", danger: true }))) return;
    setBusy(true);
    try {
      await onSave();
      const result = await syncGitHub({ data: { projectId, direction } });
      if (result.direction === "pull") {
        // Pull persists source files and private binary assets on the server;
        // reload the full snapshot rather than returning a large file payload.
        await onReload();
        toast.success("Pulled " + result.textFileCount + " source files and " + result.binaryAssetCount + " binary assets from " + result.repository + ".");
      } else {
        await queryClient.invalidateQueries({ queryKey: ["agent-github-link", projectId] });
        toast.success("Pushed " + result.count + " files to " + result.repository + " (" + result.branch + ").");
      }
    } catch (error) { toast.error(error instanceof Error ? error.message : "GitHub sync failed."); }
    finally { setBusy(false); }
  };

  const createDomain = async () => { setBusy(true); try { await addDomain({data:{projectId,domain:domainInput}}); setDomainInput(""); await queryClient.invalidateQueries({queryKey:["agent-project-domains",projectId]}); toast.success("Domain verification details created."); } catch(error) { toast.error(error instanceof Error?error.message:"Could not add custom domain."); } finally { setBusy(false); } };
  const checkDomain = async (id:string) => { setBusy(true); try { const result = await verifyDomain({data:{domainId:id}}); await queryClient.invalidateQueries({queryKey:["agent-project-domains",projectId]}); toast.success(result.status==="active"?"Custom domain is active.":"DNS verification is still pending."); } catch(error) { toast.error(error instanceof Error?error.message:"Could not verify custom domain."); } finally { setBusy(false); } };
  const removeDomain = useServerFn(removeProjectCustomDomain);
  const deleteDomain = async (id: string) => {
    if (!(await confirmDialog({ title: "Remove this custom domain?", description: "The domain stops opening this project.", action: "Remove domain", danger: true }))) return;
    setBusy(true);
    try {
      await removeDomain({ data: { domainId: id } });
      await queryClient.invalidateQueries({ queryKey: ["agent-project-domains", projectId] });
      toast.success("Custom domain removed.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not remove custom domain.");
    } finally { setBusy(false); }
  };

  const connect = async (provider: "github" | "supabase") => {
    setBusy(true);
    let popup: Window | null = null;
    try {
      if (provider === "github") {
        // Open synchronously from the click so popup blockers allow it. The
        // workspace stays mounted while GitHub authorization happens.
        popup = window.open("about:blank", "expersteam-github-oauth", "popup=yes,width=620,height=760");
        const result = await githubOAuth({ data: { projectId } });
        if (popup && !popup.closed) {
          popup.location.replace(result.url);
          setBusy(false);
        } else {
          window.location.assign(result.url);
        }
        return;
      }
      const result = await supabaseOAuth({ data: { projectId } });
      window.location.assign(result.url);
    } catch (error) {
      try { if (popup && !popup.closed) popup.close(); } catch { /* popup may already be gone */ }
      toast.error(error instanceof Error ? error.message : "Could not start OAuth.");
      setBusy(false);
    }
  };

  const saveSecretValue = async () => {
    setBusy(true);
    try {
      await saveSecret({ data: { projectId, key: secretKey.trim(), value: secretValue } });
      setSecretKey(""); setSecretValue("");
      await queryClient.invalidateQueries({ queryKey: ["agent-project-secrets", projectId] });
      toast.success("Encrypted secret saved.");
    } catch (error) { toast.error(error instanceof Error ? error.message : "Could not save secret."); }
    finally { setBusy(false); }
  };

  const modalRef = useOverlay<HTMLElement>(Boolean(modal), () => onModalChange(null));

  const rail = [
    { id: "chat", label: "Expert Agent", icon: TerminalSquare },
    { id: "checkpoints", label: "Checkpoints", icon: Clock3 },
    { id: "secrets", label: "Secrets", icon: KeyRound },
    { id: "community", label: "Community", icon: Share2 },
  ] as const;

  return <>
    <aside aria-label="Project tools" className="z-20 flex w-12 shrink-0 flex-col items-center gap-2 border-r border-[#1E293B] bg-[#0D1322] py-3">
      {rail.map(item => { const Icon=item.icon; return <button key={item.id} type="button" title={item.label} aria-label={item.label} aria-pressed={item.id==="chat"?undefined:drawer===item.id}
        onClick={() => item.id==="chat" ? onFocusChat() : setDrawer(drawer===item.id?null:item.id)}
        className={`grid h-9 w-9 place-items-center rounded-lg transition ${drawer===item.id?"bg-[#2563EB]/20 text-[#60A5FA]":"text-[#94A3B8] hover:bg-white/[0.06] hover:text-white"}`}><Icon size={17}/></button>; })}
      <div className="flex-1"/>
      <button type="button" title="Database and sign-in" aria-label="Database and sign-in" onClick={()=>onModalChange("db")} className="grid h-9 w-9 place-items-center rounded-lg text-[#94A3B8] hover:bg-white/[0.06] hover:text-white"><Database size={17}/></button>
    </aside>

    {drawer && <section className="z-30 flex w-[310px] max-w-[calc(100vw-48px)] max-lg:absolute max-lg:inset-y-0 max-lg:left-12 max-lg:shadow-2xl shrink-0 flex-col border-r border-[#1E293B] bg-[#0D1322]">
      <header className="flex h-11 shrink-0 items-center justify-between border-b border-[#1E293B] px-3"><h2 className="text-xs font-semibold text-[#E2E8F0]">{drawer==="checkpoints"?"Checkpoints":drawer==="secrets"?"Secrets":"Community"}</h2><button type="button" onClick={()=>setDrawer(null)} aria-label="Close drawer" className="rounded p-1 text-[#94A3B8] hover:bg-white/10"><X size={15}/></button></header>
      {drawer==="checkpoints" && <div className="min-h-0 flex-1 overflow-y-auto p-3">
        <button type="button" disabled={busy} onClick={()=>void createCheckpoint()} className="mb-3 flex w-full items-center justify-center gap-2 rounded-lg border border-[#2563EB]/40 bg-[#2563EB]/15 px-3 py-2 text-xs font-semibold text-[#93C5FD] hover:bg-[#2563EB]/25"><Save size={14}/> Save checkpoint</button>
        {checkpoints.isLoading?<p className="p-3 text-xs text-[#94A3B8]">Loading history…</p>:checkpoints.data?.length?checkpoints.data.map(point=><article key={point.id} className="mb-2 rounded-lg border border-[#1E293B] bg-[#070B14] p-3"><p className="text-xs font-medium text-[#E2E8F0]">{point.name}</p><p className="mt-1 text-[11px] text-[#94A3B8]">{new Date(point.created_at).toLocaleString()} · {Object.keys(point.files??{}).length} files</p><button type="button" onClick={async()=>{if(await confirmDialog({title:"Restore “"+point.name+"”?",description:"The current files are replaced by this version.",action:"Restore version",danger:true})){void Promise.resolve(onRestore(point.files??{})).then(()=>toast.success("Checkpoint restored and saved.")).catch(error=>toast.error(error instanceof Error?error.message:"Could not restore checkpoint."));}}} className="mt-2 flex items-center gap-1.5 text-[11px] text-[#60A5FA]"><RotateCcw size={12}/> Restore version</button></article>):<p className="p-3 text-xs text-[#94A3B8]">No checkpoints yet.</p>}
      </div>}
      {drawer==="secrets" && <div className="min-h-0 flex-1 overflow-y-auto p-3">
        <p className="mb-3 text-[11px] leading-5 text-[#94A3B8]">Secrets are encrypted at rest and never shown again after saving.</p>
        <div className="space-y-2 rounded-lg border border-[#1E293B] bg-[#070B14] p-3">
          <input value={secretKey} onChange={e=>setSecretKey(e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g,"_"))} placeholder="SECRET_KEY" className="h-9 w-full rounded-md border border-[#1E293B] bg-[#0D1322] px-2 text-xs text-white outline-none placeholder:text-[#7C8BA1]"/>
          <input type="password" value={secretValue} onChange={e=>setSecretValue(e.target.value)} placeholder="Secret value" className="h-9 w-full rounded-md border border-[#1E293B] bg-[#0D1322] px-2 text-xs text-white outline-none placeholder:text-[#7C8BA1]"/>
          <button type="button" disabled={busy||!secretKey.trim()||!secretValue} onClick={()=>void saveSecretValue()} className="w-full rounded-md bg-[#2563EB] px-3 py-2 text-xs font-semibold text-white hover:bg-[#3B82F6] disabled:opacity-50"><Plus size={13} className="mr-1 inline"/> Save encrypted secret</button>
        </div>
        <div className="mt-4 space-y-2">{secrets.data?.variables.map((item: { key: string })=><div key={item.key} className="flex items-center gap-2 rounded-lg border border-[#1E293B] bg-[#070B14] px-3 py-2"><div className="min-w-0 flex-1"><p className="truncate font-mono text-[11px] text-[#E2E8F0]">{item.key}</p><p className="text-[11px] text-[#94A3B8]">Encrypted · configured</p></div><button type="button" title={"Delete "+item.key} onClick={async()=>{if(!(await confirmDialog({title:"Delete "+item.key+"?",description:"The stored value cannot be recovered.",action:"Delete secret",danger:true})))return;try{await deleteSecret({data:{projectId,key:item.key}});await queryClient.invalidateQueries({queryKey:["agent-project-secrets",projectId]});toast.success("Secret deleted.");}catch(error){toast.error(error instanceof Error?error.message:"Could not delete secret.");}}} className="rounded p-1.5 text-[#94A3B8] hover:bg-rose-500/10 hover:text-rose-300"><Trash2 size={13}/></button></div>)}</div>
      </div>}
      {drawer==="community" && <div className="min-h-0 flex-1 overflow-y-auto p-3"><div className="mb-3 rounded-xl border border-[#1E293B] bg-[#070B14] p-3"><div className="mb-2 grid h-9 w-9 place-items-center rounded-xl bg-[#2563EB]/15 text-[#60A5FA]"><Share2 size={18}/></div><h3 className="text-sm font-semibold text-[#E2E8F0]">Community Showcase</h3><p className="mt-1 text-[11px] leading-5 text-[#94A3B8]">Recent ideas, questions and projects shared by builders.</p><a href="/community" className="mt-3 inline-flex rounded-lg bg-[#2563EB] px-3 py-2 text-xs font-semibold text-white hover:bg-[#3B82F6]">Open Community ↗</a></div>{communityPosts.isLoading?<p className="p-3 text-xs text-[#94A3B8]">Loading community posts…</p>:communityPosts.isError?<p className="p-3 text-xs text-rose-300">Could not load the community feed.</p>:communityPosts.data?.length?communityPosts.data.map(post=><article key={post.id} className="mb-2 rounded-lg border border-[#1E293B] bg-[#070B14] p-3"><p className="text-[11px] uppercase tracking-wide text-[#60A5FA]">{post.kind}</p><p className="mt-1 text-xs font-medium text-[#E2E8F0]">{post.title}</p><p className="mt-2 text-[11px] text-[#94A3B8]">{post.profiles?.display_name||post.profiles?.username||"Community member"} · {new Date(post.created_at).toLocaleDateString()}</p></article>):<p className="p-3 text-xs text-[#94A3B8]">No public posts yet. Be the first to share an idea.</p>}</div>}
    </section>}

    {modal && <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 p-3 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label={modal==="db"?"Database and sign-in":modal==="github"?"GitHub repository sync":"Deploy project"} onMouseDown={e=>{if(e.target===e.currentTarget)onModalChange(null);}}>
      <section ref={modalRef} className="flex max-h-[92dvh] w-full max-w-[840px] flex-col overflow-hidden rounded-2xl border border-[#1E293B] bg-[#0D1322] shadow-2xl shadow-black/50">
        <header className="flex h-12 shrink-0 items-center justify-between border-b border-[#1E293B] px-4"><h2 className="text-sm font-semibold text-[#E2E8F0]">{modal==="db"?"Supabase · Database & Auth":modal==="github"?"GitHub · Repository sync":"Deploy project"}</h2><button type="button" aria-label="Close" onClick={()=>onModalChange(null)} className="rounded-lg p-1.5 text-[#94A3B8] hover:bg-white/10"><X size={16}/></button></header>
        <div className="min-h-0 overflow-y-auto p-4">
          {modal==="db" && <div className="rounded-xl border border-[#1E293B] bg-[#070B14] p-4"><div className="flex items-center gap-2 text-[#60A5FA]"><Database size={18}/><strong className="text-sm text-[#E2E8F0]">Supabase Management OAuth</strong></div><p className="mt-2 text-xs leading-5 text-[#94A3B8]">Authorize Supabase, then attach one of your projects here.</p><button type="button" disabled={busy} onClick={()=>void connect("supabase")} className="mt-4 rounded-lg bg-[#2563EB] px-4 py-2 text-xs font-semibold text-white hover:bg-[#3B82F6] disabled:opacity-50">{busy?"Connecting…":"Connect Supabase with OAuth"}</button><div className="mt-4 space-y-2">{supabaseProjectLink.isLoading ? <p className="text-[11px] text-[#94A3B8]">Checking this project’s saved Supabase link…</p> : supabaseProjectLink.data ? <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/[0.07] p-3"><div className="flex items-center gap-2 text-[11px] font-semibold text-emerald-300"><Database size={13}/> Supabase project attached</div><p className="mt-1 text-xs font-semibold text-[#E2E8F0]">{supabaseProjectLink.data.projectName}</p><p className="mt-1 break-all font-mono text-[11px] text-[#94A3B8]">{supabaseProjectLink.data.projectRef}</p></div> : supabaseProjectLink.isError ? <p className="text-[11px] text-rose-300">Could not verify the saved Supabase link: {supabaseProjectLink.error instanceof Error ? supabaseProjectLink.error.message : "Unknown error"}</p> : <p className="text-[11px] text-[#94A3B8]">No Supabase project is attached to this DevStudio project yet.</p>}<label className="block text-[11px] font-medium text-[#94A3B8]">{supabaseProjectLink.data ? "Change attached Supabase project" : "Your Supabase projects"}</label><select value={selectedSupabaseRef} onChange={e=>setSelectedSupabaseRef(e.target.value)} className="h-9 w-full rounded-md border border-[#1E293B] bg-[#0D1322] px-3 text-xs text-[#E2E8F0]"><option value="">Select Supabase project</option>{ownSupabaseProjects.data?.map(p=><option key={p.id} value={p.id}>{p.name} · {p.id}</option>)}</select><button type="button" disabled={busy||!selectedSupabaseRef} onClick={async()=>{setBusy(true);try{const linked=await attachSupabaseProject({data:{projectId,supabaseProjectRef:selectedSupabaseRef}});await queryClient.invalidateQueries({queryKey:["agent-supabase-link",projectId]});await supabaseProjectLink.refetch();toast.success("Connected "+linked.projectName+" to this project.");}catch(error){toast.error(error instanceof Error?error.message:"Could not attach Supabase project.");}finally{setBusy(false);}}} className="w-full rounded-lg bg-[#2563EB] px-4 py-2 text-xs font-semibold text-white hover:bg-[#3B82F6] disabled:opacity-50">{busy?"Connecting…":"Attach selected Supabase project"}</button></div><p className="mt-3 text-[11px] text-[#94A3B8]">Management connection and runtime database attachment are separate. <a href="/devstudio?connections=1" className="text-[#60A5FA] underline">Manage DevStudio connections</a>.</p></div>}
          {modal==="github" && <div className="rounded-xl border border-[#1E293B] bg-[#070B14] p-4"><div className="flex items-center gap-2 text-[#E2E8F0]"><Github size={18}/><strong className="text-sm">GitHub repository access</strong></div><p className="mt-2 text-xs leading-5 text-[#94A3B8]">Connect GitHub, choose a repository, then link it to this workspace. Pull replaces local files; Push sends saved files to GitHub.</p><button type="button" disabled={busy} onClick={()=>void connect("github")} className="mt-3 rounded-lg bg-[#2563EB] px-4 py-2 text-xs font-semibold text-white hover:bg-[#3B82F6] disabled:opacity-50">{busy?"Connecting…":"Connect GitHub OAuth"}</button>{userRoles.data?.some(role=>["developer","creator","admin"].includes(role.role)) && (githubLink.data?.repo_owner?.toLowerCase()==="expert-dev-studio" || (githubTransferProjects.data?.length ?? 0) > 0) && <div className="mt-4 rounded-lg border border-emerald-500/25 bg-emerald-500/[0.06] p-3"><div className="text-xs font-semibold text-emerald-300">Move your projects to GitHub</div><p className="mt-1 text-[11px] leading-5 text-[#94A3B8]">Transfer private repositories out of the ExpertsTeam organization. You can move this project or all linked projects at once. Leave the destination blank to use your connected personal account, or enter an organization you belong to.</p><input value={githubTransferOwner} onChange={e=>setGithubTransferOwner(e.target.value)} placeholder="GitHub username or organization (optional)" className="mt-2 h-9 w-full rounded-md border border-[#1E293B] bg-[#0D1322] px-3 text-xs text-[#E2E8F0] placeholder:text-[#7C8BA1]"/>{githubLink.data?.repo_owner?.toLowerCase()==="expert-dev-studio" ? <button type="button" disabled={busy} onClick={()=>void transferLinkedRepository()} className="mt-2 w-full rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-[11px] font-semibold text-emerald-300 hover:bg-emerald-500/15 disabled:opacity-50">{busy?"Transferring…":"Transfer current repository to GitHub"}</button> : null}{githubTransferProjects.data?.length ? <button type="button" disabled={busy||githubTransferProjects.isLoading} onClick={()=>void transferAllLinkedRepositories()} className="mt-2 w-full rounded-md border border-[#2563EB]/35 bg-[#2563EB]/10 px-3 py-2 text-[11px] font-semibold text-[#93C5FD] hover:bg-[#2563EB]/15 disabled:opacity-50">{busy?"Transferring projects…":"Transfer all " + githubTransferProjects.data.length + " existing projects"}</button> : null}</div>}<div className="mt-4 space-y-2"><button type="button" disabled={busy} onClick={async()=>{setBusy(true);try{const created=await createPrivateRepo({data:{projectId}});setSelectedRepo(created.repository);await syncGitHub({data:{projectId,direction:"push"}});await queryClient.invalidateQueries({queryKey:["agent-github-repositories"]});await queryClient.invalidateQueries({queryKey:["agent-github-link",projectId]});toast.success("Created private repository and moved this project into GitHub Project Store: "+created.repository);}catch(error){toast.error(error instanceof Error?error.message:"Could not create private repository.");}finally{setBusy(false);}}} className="w-full rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-[11px] font-semibold text-emerald-300 hover:bg-emerald-500/15 disabled:opacity-50">＋ Create private repository</button><label className="block text-[11px] font-medium text-[#94A3B8]">Or select existing repository</label><select value={selectedRepo || (githubLink.data ? githubLink.data.repo_owner + "/" + githubLink.data.repo_name : "")} onChange={e=>setSelectedRepo(e.target.value)} className="h-9 w-full rounded-md border border-[#1E293B] bg-[#0D1322] px-3 text-xs text-[#E2E8F0]"><option value="">Select repository</option>{githubRepositories.data?.map(repo=><option key={repo.full_name} value={repo.full_name}>{repo.full_name}{repo.private?" · Private":""}</option>)}</select><input value={selectedBranch} onChange={e=>setSelectedBranch(e.target.value)} placeholder={githubLink.data?.active_branch || "Branch name (optional)"} className="h-9 w-full rounded-md border border-[#1E293B] bg-[#0D1322] px-3 text-xs text-[#E2E8F0] placeholder:text-[#7C8BA1]"/><div className="flex flex-wrap gap-2"><button type="button" disabled={busy||!selectedRepo} onClick={()=>void linkRepository()} className="rounded-md border border-[#1E293B] px-3 py-2 text-[11px] text-[#CBD5E1] hover:bg-white/5 disabled:opacity-50">Link repository</button><button type="button" disabled={busy||!activeRepository||branchNeedsLink||Boolean(selectedRepo && selectedRepo !== (githubLink.data ? githubLink.data.repo_owner + "/" + githubLink.data.repo_name : ""))} onClick={()=>void syncRepository("pull")} className="rounded-md border border-[#1E293B] px-3 py-2 text-[11px] text-[#CBD5E1] hover:bg-white/5 disabled:opacity-50">↓ Pull</button><button type="button" disabled={busy||!activeRepository||Boolean(selectedRepo && selectedRepo !== (githubLink.data ? githubLink.data.repo_owner + "/" + githubLink.data.repo_name : ""))} onClick={()=>void syncRepository("push")} className="rounded-md border border-[#2563EB]/40 bg-[#2563EB]/15 px-3 py-2 text-[11px] text-[#93C5FD] hover:bg-[#2563EB]/25 disabled:opacity-50">↑ Push</button></div></div><p className="mt-3 text-[11px] text-[#94A3B8]">Manage connected accounts in <a href="/devstudio" className="text-[#60A5FA] underline">DevStudio Connections</a>.</p></div>}
          {modal==="deploy" && <div className="flex min-h-[60vh] flex-col gap-3">
            <nav aria-label="Deployment sections" className="sticky top-0 flex w-full shrink-0 flex-row gap-1 overflow-x-auto border-b border-[#1E293B] pb-2">
              {([{id:"netlify",label:"Netlify"},{id:"github-pages",label:"GitHub Pages"},{id:"vercel",label:"Vercel"},{id:"domains",label:"Domains"},{id:"history",label:"History"}] as const).map(item=><button key={item.id} type="button" onClick={()=>setActiveDeployTab(item.id)} className={`shrink-0 rounded-lg px-3 py-2 text-left text-[11px] font-semibold transition ${activeDeployTab===item.id?"bg-[#2563EB]/20 text-[#93C5FD] ring-1 ring-[#3B82F6]/30":"text-[#94A3B8] hover:bg-white/[0.06] hover:text-white"}`}>{item.label}</button>)}
            </nav>
            <div className="min-w-0 flex-1 space-y-4"><div className="grid gap-3"><div className="rounded-xl border border-[#1E293B] bg-[#070B14] p-4" hidden={activeDeployTab !== "netlify"} id="deploy-section-netlify"><div className="flex items-center justify-between gap-2"><div className="flex items-center gap-2 text-[#E2E8F0]"><Globe size={17}/><h3 className="text-sm font-semibold">Netlify deployment</h3></div><button type="button" title="Netlify settings" aria-label="Netlify settings" onClick={()=>setProviderSettings(providerSettings==="netlify"?null:"netlify")} className="rounded-md p-1.5 text-[#94A3B8] hover:bg-white/10 hover:text-white"><Settings size={15}/></button></div>{providerSettings==="netlify" && <div className="mt-3 rounded-lg border border-[#334155] bg-[#0D1322] p-3"><p className="text-[11px] font-semibold text-[#E2E8F0]">Netlify site settings</p><p className="mt-1 text-[11px] leading-4 text-[#94A3B8]">Manage build settings, domains, environment variables and access controls in Netlify.</p>{netlifyDashboardUrl && <a href={netlifyDashboardUrl} target="_blank" rel="noreferrer" className="mt-2 inline-flex items-center gap-1 text-[11px] text-[#60A5FA] underline">Open this site settings <ExternalLink size={10}/></a>}<a href="https://app.netlify.com/" target="_blank" rel="noreferrer" className="ml-3 text-[11px] text-[#60A5FA] underline">Netlify dashboard <ExternalLink size={10}/></a></div>}<p className="mt-1 text-[11px] leading-5 text-[#94A3B8]">Build the linked GitHub branch on Netlify.</p><div className="mt-3 grid gap-2"><label className="text-[11px] text-[#94A3B8]">Build command <input value={netlifyBuildCommand} onChange={e=>setNetlifyBuildCommand(e.target.value)} placeholder="Auto-detect · e.g. npm run build" className="mt-1 h-9 w-full rounded-md border border-[#1E293B] bg-[#0D1322] px-3 text-xs text-white outline-none placeholder:text-[#7C8BA1]"/></label><label className="text-[11px] text-[#94A3B8]">Publish directory <input value={netlifyPublishDirectory} onChange={e=>setNetlifyPublishDirectory(e.target.value)} placeholder="Auto-detect · e.g. dist/client" className="mt-1 h-9 w-full rounded-md border border-[#1E293B] bg-[#0D1322] px-3 text-xs text-white outline-none placeholder:text-[#7C8BA1]"/></label><label className="text-[11px] text-[#94A3B8]">Base directory <input value={netlifyBaseDirectory} onChange={e=>setNetlifyBaseDirectory(e.target.value)} placeholder="Project root (.)" className="mt-1 h-9 w-full rounded-md border border-[#1E293B] bg-[#0D1322] px-3 text-xs text-white outline-none placeholder:text-[#7C8BA1]"/></label></div><button type="button" disabled={busy} onClick={async()=>{setBusy(true);try{await onSave();const result=await configureNetlifyBuild({data:{projectId,...(netlifyBuildCommand.trim()?{buildCommand:netlifyBuildCommand.trim()}:{}),...(netlifyPublishDirectory.trim()?{publishDirectory:netlifyPublishDirectory.trim()}:{}),...(netlifyBaseDirectory.trim()?{baseDirectory:netlifyBaseDirectory.trim()}:{})}});setNetlifyUrl(result.url);setNetlifyDashboardUrl(result.dashboardUrl);toast.success("Netlify Git-based builds configured. Netlify will build the linked branch.");}catch(error){toast.error(error instanceof Error?error.message:"Could not configure Netlify source builds.");}finally{setBusy(false);}}} className="mt-3 w-full rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/15 disabled:opacity-50">{busy?"Configuring…":"Configure source builds ↗"}</button>{netlifyDashboardUrl&&<a href={netlifyDashboardUrl} target="_blank" rel="noreferrer" className="mt-2 block break-all text-[11px] text-[#60A5FA] underline">Open Netlify build settings ↗</a>}<div className="mt-4 border-t border-[#1E293B] pt-3"><p className="text-[11px] font-semibold uppercase tracking-wide text-[#94A3B8]">Manual static deploy</p><p className="mt-1 text-[11px] leading-4 text-[#7C8BA1]">Only use this when a built static output directory already exists in the saved project. It does not run npm build or deploy server functions.</p><label className="mt-2 flex items-center gap-2 text-[11px] text-[#CBD5E1]"><input type="checkbox" checked={netlifyDraft} onChange={e=>setNetlifyDraft(e.target.checked)}/> Create a draft / preview deploy (do not publish)</label><button type="button" disabled={busy} onClick={async()=>{setBusy(true);try{await onSave();const result=await deployNetlify({data:{projectId,draft:netlifyDraft}});setNetlifyUrl(result.url);setNetlifyDeployPreviewUrl(result.deployUrl||"");await queryClient.invalidateQueries({queryKey:["agent-netlify-deployments",projectId]});if(result.state==="ready")toast.success(netlifyDraft?"Netlify preview deploy is ready.":"Netlify site deployed successfully.");else if(result.state==="error"||result.state==="failed"||result.state==="canceled"||result.state==="cancelled")toast.error(result.errorMessage||"Netlify deploy failed. Check your Netlify deploy logs.");else toast.info("Netlify deployment is processing.");}catch(error){await queryClient.invalidateQueries({queryKey:["agent-netlify-deployments",projectId]});toast.error(error instanceof Error?error.message:"Netlify deployment failed.");}finally{setBusy(false);}}} className="mt-2 w-full rounded-lg border border-[#334155] bg-[#111827] px-3 py-2.5 text-xs font-semibold text-white hover:bg-[#1E293B] disabled:opacity-50">{busy?"Deploying…":netlifyDraft?"Create static preview ↗":"Deploy static output ↗"}</button></div>{netlifyUrl&&<a href={netlifyUrl} target="_blank" rel="noreferrer" className="mt-2 block break-all text-[11px] text-[#60A5FA] underline">Open Netlify production site: {netlifyUrl}</a>}{netlifyDeployPreviewUrl&&<a href={netlifyDeployPreviewUrl} target="_blank" rel="noreferrer" className="mt-1 block break-all text-[11px] text-[#93C5FD] underline">Open this deployment preview: {netlifyDeployPreviewUrl}</a>}{(netlifyDashboardUrl||netlifyUrl)&&<div className="mt-4 border-t border-[#1E293B] pt-3"><div className="flex items-center justify-between gap-2"><p className="text-[11px] font-semibold uppercase tracking-wide text-[#94A3B8]">Netlify environment variables</p><button type="button" onClick={()=>void netlifyEnvironment.refetch()} className="text-[11px] text-[#60A5FA] underline">Refresh</button></div><p className="mt-1 text-[11px] leading-4 text-[#7C8BA1]">Values are sent directly to Netlify over the server API, stored by Netlify, and never displayed again in DevStudio.</p><div className="mt-2 grid gap-2"><input value={netlifyEnvKey} onChange={e=>setNetlifyEnvKey(e.target.value)} placeholder="VARIABLE_NAME" className="h-9 rounded-md border border-[#1E293B] bg-[#0D1322] px-3 font-mono text-xs text-white outline-none placeholder:text-[#7C8BA1]"/><input type="password" value={netlifyEnvValue} onChange={e=>setNetlifyEnvValue(e.target.value)} placeholder="Secret value" className="h-9 rounded-md border border-[#1E293B] bg-[#0D1322] px-3 text-xs text-white outline-none placeholder:text-[#7C8BA1]"/><button type="button" disabled={busy||!netlifyEnvKey.trim()||!netlifyEnvValue} onClick={async()=>{setBusy(true);try{await saveNetlifyEnv({data:{projectId,key:netlifyEnvKey.trim(),value:netlifyEnvValue,isSecret:true}});setNetlifyEnvKey("");setNetlifyEnvValue("");await netlifyEnvironment.refetch();toast.success("Netlify environment variable saved. Trigger a new build to apply it.");}catch(error){toast.error(error instanceof Error?error.message:"Could not save the Netlify variable.");}finally{setBusy(false);}}} className="rounded-md border border-[#2563EB]/40 bg-[#2563EB]/15 px-3 py-2 text-xs font-semibold text-[#93C5FD] disabled:opacity-50">Save secret variable</button></div><div className="mt-2 space-y-1">{netlifyEnvironment.isLoading?<p className="text-[11px] text-[#7C8BA1]">Loading variable names…</p>:netlifyEnvironment.data?.map((item:any)=><div key={item.key} className="flex items-center justify-between gap-2 rounded-md border border-[#1E293B] bg-[#0D1322] px-2.5 py-2"><div className="min-w-0"><p className="truncate font-mono text-[11px] text-[#CBD5E1]">{item.key}</p><p className="text-[11px] text-[#7C8BA1]">{item.isSecret?"Secret":"Visible"} · {(item.contexts||[]).join(", ")||"all contexts"}</p></div><button type="button" disabled={busy} onClick={async()=>{if(!(await confirmDialog({title:"Delete "+item.key+" from this Netlify site?",action:"Delete variable",danger:true})))return;setBusy(true);try{await deleteNetlifyEnv({data:{projectId,key:item.key}});await netlifyEnvironment.refetch();toast.success("Netlify variable deleted.");}catch(error){toast.error(error instanceof Error?error.message:"Could not delete the variable.");}finally{setBusy(false);}}} className="shrink-0 text-[11px] text-rose-300 underline">Delete</button></div>)}</div></div>}{(netlifyDashboardUrl||netlifyUrl)&&<div className="mt-4 border-t border-[#1E293B] pt-3"><div className="flex items-center justify-between gap-2"><p className="text-[11px] font-semibold uppercase tracking-wide text-[#94A3B8]">Recent Netlify deployments</p><button type="button" onClick={()=>void netlifyDeployments.refetch()} className="text-[11px] text-[#60A5FA] underline">Refresh</button></div>{netlifyDeployments.isLoading?<p className="mt-2 text-[11px] text-[#7C8BA1]">Loading deployments…</p>:netlifyDeployments.data?.length?netlifyDeployments.data.map((deploy:any)=><div key={deploy.id} className="mt-2 rounded-md border border-[#1E293B] bg-[#0D1322] p-2"><div className="flex items-center justify-between gap-2"><span className="text-[11px] font-medium text-[#CBD5E1]">{deploy.context} · {deploy.branch||"manual"}</span><span className="text-[11px] text-[#94A3B8]">{deploy.state}</span></div><p className="mt-1 text-[11px] text-[#7C8BA1]">{deploy.createdAt?new Date(deploy.createdAt).toLocaleString():"Date unavailable"}</p>{deploy.errorMessage&&<p className="mt-1 break-words text-[11px] text-rose-300">{deploy.errorMessage}</p>}<div className="mt-1 flex gap-3">{deploy.url&&<a href={deploy.url} target="_blank" rel="noreferrer" className="text-[11px] text-[#60A5FA] underline">Open deploy</a>}<a href={deploy.dashboardUrl} target="_blank" rel="noreferrer" className="text-[11px] text-[#94A3B8] underline">Build details</a></div>{deploy.context==="production"&&deploy.state==="ready"&&!deploy.isCurrent&&<button type="button" disabled={rollbackNetlifyDeploymentId!==null} onClick={()=>void rollbackNetlifyRelease(deploy.id)} className="mt-2 rounded-md border border-amber-500/30 bg-amber-500/[0.07] px-2.5 py-1.5 text-[11px] font-semibold text-amber-200 hover:bg-amber-500/15 disabled:opacity-50">{rollbackNetlifyDeploymentId===deploy.id?"Restoring…":"Rollback production to this release"}</button>}</div>):<p className="mt-2 text-[11px] text-[#7C8BA1]">No Netlify deployments found yet.</p>}</div>}</div><div className="rounded-xl border border-[#1E293B] bg-[#070B14] p-4" hidden={activeDeployTab !== "github-pages"} id="deploy-section-github-pages"><div className="flex items-center justify-between gap-2"><div className="flex items-center gap-2 text-[#E2E8F0]"><GitBranch size={17}/><h3 className="text-sm font-semibold">GitHub Pages</h3></div><button type="button" title="GitHub Pages settings" aria-label="GitHub Pages settings" onClick={()=>setProviderSettings(providerSettings==="github-pages"?null:"github-pages")} className="rounded-md p-1.5 text-[#94A3B8] hover:bg-white/10 hover:text-white"><Settings size={15}/></button></div>{providerSettings==="github-pages" && <div className="mt-3 rounded-lg border border-[#334155] bg-[#0D1322] p-3"><p className="text-[11px] font-semibold text-[#E2E8F0]">GitHub Pages settings</p><p className="mt-1 text-[11px] leading-4 text-[#94A3B8]">GitHub controls Pages visibility, custom domains and Actions settings for the linked repository.</p>{githubLink.data && <a href={"https://github.com/"+githubLink.data.repo_owner+"/"+githubLink.data.repo_name+"/settings/pages"} target="_blank" rel="noreferrer" className="mt-2 inline-flex items-center gap-1 text-[11px] text-[#60A5FA] underline">Open Pages settings <ExternalLink size={10}/></a>}<button type="button" onClick={()=>onModalChange("github")} className="ml-3 text-[11px] text-[#60A5FA] underline">Change repository</button></div>}<p className="mt-1 text-[11px] leading-5 text-[#94A3B8]">Connect an existing repository. ExpertsTeam syncs your workspace files to that repository and GitHub Actions publishes the site. Later pushes to the selected branch redeploy automatically.</p>{githubLink.data ? <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-500/20 bg-emerald-500/5 px-3 py-2"><div className="min-w-0"><div className="text-[11px] text-emerald-300">Connected repository</div><div className="truncate text-xs font-semibold text-[#E2E8F0]">{githubLink.data.repo_owner}/{githubLink.data.repo_name}</div><div className="text-[11px] text-[#94A3B8]">Branch: {githubLink.data.active_branch || githubLink.data.default_branch}</div></div><button type="button" disabled={busy} onClick={()=>onModalChange("github")} className="rounded-md border border-[#334155] px-2.5 py-1.5 text-[11px] text-[#CBD5E1] hover:bg-white/5 disabled:opacity-50">Change repo</button></div> : <button type="button" disabled={busy} onClick={()=>onModalChange("github")} className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg border border-[#334155] bg-[#111827] px-4 py-2.5 text-xs font-semibold text-white hover:border-[#64748B] hover:bg-[#1E293B] disabled:opacity-50"><Github size={14}/> Connect repository</button>}<button type="button" disabled={busy||!githubLink.data} onClick={async()=>{setBusy(true);try{await onSave();const result=await deployGitHubPages({data:{projectId}});setGithubPagesUrl(result.url);setGithubPagesWorkflowUrl(result.workflowUrl);setGithubPagesRunUrl(result.workflowRunUrl||"");if(result.state==="ready")toast.success("GitHub Pages deployment completed successfully.");else if(result.state==="error")toast.error(result.message||"GitHub Pages build failed. Open the workflow run for details.");else toast.info("GitHub Pages workflow started. GitHub Actions is building your site.");}catch(error){toast.error(error instanceof Error?error.message:"GitHub Pages deployment failed.");}finally{setBusy(false);}}} className="mt-3 w-full rounded-lg border border-[#334155] bg-[#111827] px-3 py-2.5 text-xs font-semibold text-white hover:bg-[#1E293B] disabled:opacity-50">{busy?"Syncing and deploying…":"Sync & deploy to GitHub Pages ↗"}</button>{githubPagesUrl&&<a href={githubPagesUrl} target="_blank" rel="noreferrer" className="mt-2 block break-all text-[11px] text-[#60A5FA] underline">Open GitHub Pages: {githubPagesUrl}</a>}{githubPagesWorkflowUrl&&<a href={githubPagesWorkflowUrl} target="_blank" rel="noreferrer" className="mt-1 block break-all text-[11px] text-[#94A3B8] underline">View build workflow ↗</a>}{githubPagesRunUrl&&<a href={githubPagesRunUrl} target="_blank" rel="noreferrer" className="mt-1 block break-all text-[11px] text-[#94A3B8] underline">View latest deployment run ↗</a>}</div></div><div className="rounded-xl border border-[#1E293B] bg-[#070B14] p-4" hidden={activeDeployTab !== "vercel"} id="deploy-section-vercel"><div className="flex items-center justify-between gap-2"><h3 className="text-sm font-semibold text-[#E2E8F0]">Deploy to your Vercel account</h3><button type="button" title="Vercel settings" aria-label="Vercel settings" onClick={()=>setProviderSettings(providerSettings==="vercel"?null:"vercel")} className="rounded-md p-1.5 text-[#94A3B8] hover:bg-white/10 hover:text-white"><Settings size={15}/></button></div>{providerSettings==="vercel" && <div className="mt-3 rounded-lg border border-[#334155] bg-[#0D1322] p-3"><p className="text-[11px] font-semibold text-[#E2E8F0]">Vercel project settings</p><p className="mt-1 text-[11px] leading-4 text-[#94A3B8]">Manage build configuration, domains, environment variables and deployment access in Vercel.</p><a href="https://vercel.com/dashboard" target="_blank" rel="noreferrer" className="mt-2 inline-flex items-center gap-1 text-[11px] text-[#60A5FA] underline">Open Vercel dashboard <ExternalLink size={10}/></a></div>}<p className="mt-1 text-[11px] leading-5 text-[#94A3B8]">Deploy saved files to your Vercel project.</p><button type="button" disabled={busy} onClick={async()=>{setBusy(true);try{await onSave();const result=await deployVercel({data:{projectId,files}});setVercelUrl(result.url);await queryClient.invalidateQueries({queryKey:["agent-vercel-access",projectId]});await queryClient.invalidateQueries({queryKey:["agent-vercel-deployments",projectId]});if(result.settingsWarning)toast.info(result.settingsWarning);if(result.readyState==="READY"){toast.success("Vercel deployment is ready · "+(result.detectedStack||"Project detected")+(result.automaticRepairs?.length?" · repaired "+result.automaticRepairs.length+" issue(s)":""));}else if(result.readyState==="ERROR"||result.readyState==="CANCELED"){const details=[result.errorMessage||"Vercel deployment did not complete.",result.buildDiagnostics?String(result.buildDiagnostics).slice(-900):"Open the deployment in Vercel to inspect its build logs."].filter(Boolean).join(" · ");toast.error((result.detectedStack?result.detectedStack+": ":"")+details);}else{toast.info("Vercel is building "+(result.detectedStack||"your project")+". You can open its URL to check progress.");}}catch(error){toast.error(error instanceof Error?error.message:"Vercel deployment failed.");}finally{setBusy(false);}}} className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg border border-[#334155] bg-[#111827] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#1E293B] disabled:opacity-50">{busy?"Deploying…":"Deploy to Vercel ↗"}</button>{vercelUrl&&<a href={vercelUrl} target="_blank" rel="noreferrer" className="mt-2 block break-all text-[11px] text-[#60A5FA] underline">Open Vercel deployment: {vercelUrl}</a>}
              {vercelAccess.data?.connected && <section className="mt-4 border-t border-[#1E293B] pt-4">
                <div className="mb-3 flex items-center justify-between gap-2">
                  <div><h4 className="text-xs font-semibold text-[#E2E8F0]">Deployments & domains</h4><p className="mt-0.5 text-[11px] text-[#94A3B8]">Production URL and recent releases.</p></div>
                  <button type="button" disabled={vercelDeployments.isFetching} onClick={()=>void vercelDeployments.refetch()} title="Refresh Vercel deployments" className="rounded-md border border-[#334155] p-2 text-[#94A3B8] hover:bg-white/5 disabled:opacity-50"><RotateCcw size={13}/></button>
                </div>
                {vercelDeployments.isLoading ? <p className="text-[11px] text-[#94A3B8]">Loading Vercel deployments…</p> : vercelDeployments.isError ? <div className="rounded-lg border border-rose-500/20 bg-rose-500/5 p-3"><p className="text-[11px] text-rose-300">{vercelDeployments.error instanceof Error ? vercelDeployments.error.message : "Could not load Vercel deployments."}</p><button type="button" onClick={()=>void vercelDeployments.refetch()} className="mt-2 text-[11px] text-[#93C5FD] underline">Try again</button></div> : <>
                  <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/[0.07] p-3">
                    <div className="flex items-center justify-between gap-2"><span className="text-[11px] font-semibold uppercase tracking-wide text-emerald-300">Main production URL</span><span className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-[11px] text-emerald-300">Production</span></div>
                    {vercelDeployments.data?.mainUrl ? <><a href={vercelDeployments.data.mainUrl} target="_blank" rel="noreferrer" className="mt-2 block break-all text-xs font-semibold text-[#E2E8F0] hover:text-[#93C5FD]">{vercelDeployments.data.mainUrl} <ExternalLink size={11} className="ml-1 inline"/></a><button type="button" onClick={()=>{void navigator.clipboard.writeText(vercelDeployments.data!.mainUrl!).then(()=>toast.success("Production URL copied." )).catch(()=>toast.error("Could not copy URL."));}} className="mt-2 inline-flex items-center gap-1.5 text-[11px] text-[#93C5FD] hover:text-white"><Copy size={11}/> Copy main link</button></> : <p className="mt-2 text-[11px] text-[#94A3B8]">No successful production deployment alias is available yet. Deploy the project to create its main link.</p>}
                  </div>
                  {vercelDeployments.data?.domains?.length ? <div className="mt-3 rounded-lg border border-[#1E293B] bg-[#0D1322] p-3">
                    <div className="mb-2 flex items-center justify-between"><h5 className="text-[11px] font-semibold uppercase tracking-wide text-[#94A3B8]">Project domains</h5><span className="text-[11px] text-[#7C8BA1]">{vercelDeployments.data.domains.length} domains</span></div>
                    <div className="space-y-2">{vercelDeployments.data.domains.map(domain=><div key={domain.name} className="flex min-w-0 items-center gap-2">
                      <div className="min-w-0 flex-1"><a href={domain.url} target="_blank" rel="noreferrer" className="block break-all text-[11px] text-[#60A5FA] hover:underline">{domain.name}</a><p className="text-[11px] text-[#7C8BA1]">{domain.verified?"Verified":"Not verified"}{domain.branch?" · "+domain.branch:" · Production domain"}</p></div>
                      <button type="button" title="Copy domain link" onClick={()=>{void navigator.clipboard.writeText(domain.url).then(()=>toast.success("Domain link copied.")).catch(()=>toast.error("Could not copy URL."));}} className="shrink-0 rounded p-1 text-[#94A3B8] hover:bg-white/5 hover:text-white"><Copy size={11}/></button>
                    </div>)}</div>
                  </div> : null}
                  <div className="mt-3 space-y-2">
                    <div className="flex items-center justify-between"><h5 className="text-[11px] font-semibold uppercase tracking-wide text-[#94A3B8]">All deployment links</h5><span className="text-[11px] text-[#7C8BA1]">{vercelDeployments.data?.deployments.length ?? 0} deployments</span></div>
                    {vercelDeployments.data?.deployments.length ? vercelDeployments.data.deployments.map(deployment=><article key={deployment.id} className="rounded-lg border border-[#1E293B] bg-[#0D1322] p-3">
                      <div className="flex items-center justify-between gap-2"><div className="flex items-center gap-2"><span className="text-[11px] font-semibold text-[#E2E8F0]">{deployment.target==="production"?"Production":"Preview"}</span><span className={deployment.readyState==="READY"?"rounded-full bg-emerald-500/10 px-2 py-0.5 text-[11px] text-emerald-300":deployment.readyState==="ERROR"||deployment.readyState==="CANCELED"?"rounded-full bg-rose-500/10 px-2 py-0.5 text-[11px] text-rose-300":"rounded-full bg-amber-500/10 px-2 py-0.5 text-[11px] text-amber-300"}>{deployment.readyState}</span></div><span className="text-[11px] text-[#7C8BA1]">{deployment.createdAt ? new Date(deployment.createdAt).toLocaleString() : ""}</span></div>
                      {deployment.branch&&<p className="mt-1 text-[11px] text-[#94A3B8]">Branch: {deployment.branch}{deployment.commit?" · "+deployment.commit:""}</p>}
                      <div className="mt-2 space-y-1">
                        {[deployment.url,...deployment.aliases].filter((url,index,all)=>all.indexOf(url)===index).map(url=><div key={url} className="flex min-w-0 items-center gap-2"><a href={url} target="_blank" rel="noreferrer" className="min-w-0 flex-1 break-all text-[11px] text-[#60A5FA] hover:underline">{url}</a><button type="button" title="Copy deployment link" onClick={()=>{void navigator.clipboard.writeText(url).then(()=>toast.success("Deployment link copied.")).catch(()=>toast.error("Could not copy URL."));}} className="shrink-0 rounded p-1 text-[#94A3B8] hover:bg-white/5 hover:text-white"><Copy size={11}/></button></div>)}
                        {deployment.target === "production" && deployment.readyState === "READY" && !deployment.aliases.includes(vercelDeployments.data?.mainUrl ?? "") && <button type="button" disabled={rollbackVercelDeploymentId !== null} onClick={() => void rollbackVercelRelease(deployment.id)} className="mt-2 rounded-md border border-amber-500/30 bg-amber-500/[0.07] px-2.5 py-1.5 text-[11px] font-semibold text-amber-200 hover:bg-amber-500/15 disabled:opacity-50">{rollbackVercelDeploymentId === deployment.id ? "Rolling back…" : "Rollback production to this release"}</button>}
                      </div>
                    </article>) : <p className="rounded-lg border border-dashed border-[#334155] p-3 text-[11px] text-[#94A3B8]">No Vercel deployments found for this project yet.</p>}
                  </div>
                </>}
              </section>}</div><div className="rounded-xl border border-[#1E293B] bg-[#070B14] p-4" hidden={activeDeployTab !== "vercel"} id="deploy-section-vercel">
            <div className="flex items-center justify-between gap-3"><h3 className="text-sm font-semibold text-[#E2E8F0]">Vercel · Website access</h3><span className="rounded-full bg-[#1E293B] px-2 py-1 text-[11px] text-[#94A3B8]">Managed in Vercel</span></div>
            <p className="mt-1 text-[11px] leading-5 text-[#94A3B8]">Vercel does not allow integrations to change Vercel Authentication settings. Deployment access is read-only here; change protection directly in your Vercel project settings.</p>
            {vercelAccess.isLoading ? <p className="mt-3 text-xs text-[#94A3B8]">Reading current deployment access…</p> : vercelAccess.data?.connected ? <div className="mt-3 rounded-lg border border-[#1E293B] bg-[#0D1322] p-3"><p className="text-[11px] font-medium text-[#94A3B8]">Current deployment visibility</p><p className="mt-1 text-xs font-semibold text-[#E2E8F0]">{vercelAccess.data.mode==="private"?"Private · all deployments protected":vercelAccess.data.mode==="public-production"?"Public production · previews protected":"Public · production and previews"}</p></div> : <p className="mt-3 text-[11px] text-[#94A3B8]">{vercelAccess.isError ? (vercelAccess.error instanceof Error ? vercelAccess.error.message : "Could not read Vercel access settings.") : "Deploy this project to Vercel to view its current access settings."}</p>}
            <a href="https://vercel.com/dashboard" target="_blank" rel="noreferrer" className="mt-3 inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#60A5FA] hover:underline">Open Vercel dashboard ↗</a>
          </div><ProjectSecurityPanel projectId={projectId} files={files} /><div className="rounded-xl border border-[#1E293B] bg-[#070B14] p-4" hidden={activeDeployTab !== "history"} id="deploy-section-history"><h3 className="text-sm font-semibold text-[#E2E8F0]">Production releases</h3><p className="mt-2 text-xs leading-5 text-[#94A3B8]">View releases and restore a previous version.</p><DeploymentHistoryPanel projectId={projectId}/></div><div className="rounded-xl border border-[#1E293B] bg-[#070B14] p-4" hidden={activeDeployTab !== "domains"} id="deploy-section-domains"><h3 className="text-sm font-semibold text-[#E2E8F0]">Custom domain</h3><p className="mt-1 text-[11px] leading-5 text-[#94A3B8]">Connect a custom domain to this project.</p><div className="mt-3 flex gap-2"><input value={domainInput} onChange={e=>setDomainInput(e.target.value)} placeholder="app.example.com" className="h-9 min-w-0 flex-1 rounded-md border border-[#1E293B] bg-[#0D1322] px-3 text-xs text-white outline-none placeholder:text-[#7C8BA1]"/><button type="button" disabled={busy||!domainInput.trim()} onClick={()=>void createDomain()} className="rounded-md bg-[#2563EB] px-3 text-xs font-semibold text-white hover:bg-[#3B82F6] disabled:opacity-50">Add domain</button></div>{domains.data?.map((domain:any)=><div key={domain.id} className="mt-3 rounded-lg border border-[#1E293B] bg-[#0D1322] p-3"><div className="flex items-center justify-between"><span className="text-xs font-medium text-[#E2E8F0]">{domain.domain}</span><span className="text-[11px] text-[#94A3B8]">{domain.status}</span></div><p className="mt-2 break-all text-[11px] text-[#CBD5E1]">TXT host: {domain.verification_host}</p><p className="mt-1 break-all font-mono text-[11px] text-[#93C5FD]">TXT value: {domain.verification_token}</p><p className="mt-1 break-all text-[11px] text-[#CBD5E1]">CNAME target: {domain.dns_target}</p><div className="mt-2 flex gap-2"><button type="button" disabled={busy||domain.status==="active"} onClick={()=>void checkDomain(domain.id)} className="rounded-md border border-[#2563EB]/40 px-3 py-1.5 text-[11px] text-[#93C5FD] hover:bg-[#2563EB]/10 disabled:opacity-50">Verify DNS</button><button type="button" disabled={busy} onClick={()=>void deleteDomain(domain.id)} className="rounded-md border border-rose-400/20 px-3 py-1.5 text-[11px] text-rose-300 hover:bg-rose-500/10 disabled:opacity-50">Remove</button></div></div>)}</div><p className="text-[11px] leading-5 text-[#94A3B8]">Custom-domain activation requires the DNS records shown above. Verify them after updating your domain.</p></div></div>}
        </div>
      </section>
    </div>}
  </>;
}
