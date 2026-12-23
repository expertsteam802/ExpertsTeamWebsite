/* eslint-disable @typescript-eslint/no-explicit-any */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Activity, Check, Github, HardDrive, LockKeyhole, Plug, ShieldCheck, Triangle, Globe, Terminal } from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { AiProviderSettings } from "@/components/ai-provider-settings";
import { PluginAccessTokenSettings } from "@/components/plugin-access-token-settings";
import { useAuth } from "@/hooks/use-auth";
import { Card } from "@/components/ui/card";
import { getPluginCenterData, revokePluginConnection, updatePluginPermissions } from "@/lib/plugin-center.functions";
import { beginGitHubPluginOAuth, beginGoogleDrivePluginOAuth, beginInstaBoxPluginOAuth, beginNetlifyPluginOAuth, beginSupabasePluginOAuth, beginVercelPluginOAuth } from "@/lib/plugin-oauth.functions";

type PluginConnection = {
  id: string;
  provider: string;
  display_name: string;
  provider_username: string | null;
  provider_avatar_url: string | null;
  scopes: string[];
  status: string;
  connected_at: string;
};

const ACTION_LABELS: Record<string, string> = {
  "repositories.read": "Read repositories",
  "files.read": "Read project files",
  "files.write": "Create and edit files",
  "branches.create": "Create branches",
  "commits.create": "Commit and push changes",
  "pull_requests.read": "View pull requests",
  "pull_requests.create": "Create pull requests",
  "issues.read": "Read issues",
  "issues.create": "Create issues",
  "repositories.delete": "Delete repositories",
  "organizations.read": "View organizations",
  "projects.read": "View projects",
  "schemas.read": "Inspect database schemas",
  "sql.read": "Run read-only SQL",
  "sql.write": "Run data-changing SQL",
  "tables.create": "Create tables",
  "tables.alter": "Alter tables",
  "tables.drop": "Drop tables",
  "auth.read": "Inspect Auth users/settings",
  "auth.manage": "Manage Auth configuration",
  "storage.read": "Read Storage",
  "storage.write": "Write Storage",
  "functions.deploy": "Deploy Edge Functions",
  "projects.delete": "Delete projects",
  "domains.read": "Read Vercel project domains",
  "domains.manage": "Add or remove Vercel domains",
};

function PermissionEditor({ connection, actions, savedActions, onSave, saving }: {
  connection: PluginConnection;
  actions: string[];
  savedActions: string[];
  onSave: (actions: string[]) => void;
  saving: boolean;
}) {
  const [selected, setSelected] = useState(savedActions);
  useEffect(() => setSelected(savedActions), [savedActions.join("|")]);
  const destructive = new Set(["repositories.delete", "tables.drop", "projects.delete", "auth.manage", "domains.manage"]);
  return (
    <div className="mt-4 rounded-xl border border-border/70 bg-muted/20 p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm font-semibold">DevStudio Agent permissions</p>
          <p className="text-xs text-muted-foreground">These permissions are shared by ExpertsTeam chat and DevStudio Agent. Only selected actions are available for this connection.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" disabled={saving || (actions.length === savedActions.length && actions.every((action) => savedActions.includes(action)))} onClick={() => { setSelected(actions); onSave(actions); }}>Grant all actions</Button>
          <Button size="sm" disabled={saving || (selected.length === savedActions.length && selected.every((x) => savedActions.includes(x)))} onClick={() => onSave(selected)}>
            {saving ? "Saving…" : "Save permissions"}
          </Button>
        </div>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        {actions.map((action) => (
          <label key={action} className="flex items-center gap-2 rounded-lg border border-border/60 bg-background/70 px-3 py-2 text-xs">
            <input type="checkbox" checked={selected.includes(action)} onChange={(event) => setSelected((current) => event.target.checked ? [...current, action] : current.filter((item) => item !== action))} />
            <span className="flex-1">{ACTION_LABELS[action] ?? action}</span>
            {destructive.has(action) && <span className="rounded bg-amber-500/10 px-1.5 py-0.5 text-[10px] text-amber-600">Approval required</span>}
          </label>
        ))}
      </div>
      <p className="mt-3 text-[11px] text-muted-foreground">Destructive permissions are always gated by a separate confirmation before execution.</p>
    </div>
  );
}

export function PluginCenterPanel({ projectId }: { projectId?: string } = {}) {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const getData = useServerFn(getPluginCenterData);
  const updatePermissions = useServerFn(updatePluginPermissions);
  const revoke = useServerFn(revokePluginConnection);
  const beginGithub = useServerFn(beginGitHubPluginOAuth);
  const beginSupabase = useServerFn(beginSupabasePluginOAuth);
  const beginVercel = useServerFn(beginVercelPluginOAuth);
  const beginGoogleDrive = useServerFn(beginGoogleDrivePluginOAuth);
  const beginNetlify = useServerFn(beginNetlifyPluginOAuth);
  const beginInstaBox = useServerFn(beginInstaBoxPluginOAuth);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<"workspace" | "deploy" | "code" | "backend" | "storage" | "access">("workspace");
  const oauthProject = projectId ? { projectId } : {};
  const instaboxOAuth = useMutation({ mutationFn: () => beginInstaBox({ data: oauthProject }), onSuccess: (result) => window.location.assign(result.url), onError: (error: Error) => toast.error(error.message) });
  const [connectionPanel, setConnectionPanel] = useState<"ai" | "github" | "supabase" | null>(null);
  const query = useQuery({ queryKey: ["plugin-center", user?.id], enabled: Boolean(user), queryFn: () => getData({ data: {} }) });
  const githubOAuth = useMutation({
    mutationFn: () => beginGithub({ data: oauthProject }),
    onSuccess: (result) => window.location.assign(result.url),
    onError: (error: Error) => toast.error(error.message),
  });
  const vercelOAuth = useMutation({
    mutationFn: () => beginVercel({ data: {} }),
    onSuccess: (result) => window.location.assign(result.url),
    onError: (error: Error) => toast.error(error.message),
  });
  const netlifyOAuth = useMutation({
    mutationFn: () => beginNetlify({ data: {} }),
    onSuccess: (result) => window.location.assign(result.url),
    onError: (error: Error) => toast.error(error.message),
  });
  const googleDriveOAuth = useMutation({
    mutationFn: () => beginGoogleDrive({ data: {} }),
    onSuccess: (result) => window.location.assign(result.url),
    onError: (error: Error) => toast.error(error.message),
  });
  const supabaseOAuth = useMutation({
    mutationFn: () => beginSupabase({ data: oauthProject }),
    onSuccess: (result) => window.location.assign(result.url),
    onError: (error: Error) => toast.error(error.message),
  });
  const saveMutation = useMutation({
    mutationFn: ({ connectionId, actions }: { connectionId: string; actions: string[] }) => updatePermissions({ data: { connectionId, actions } }),
    onSuccess: () => { toast.success("Plugin permissions updated"); void queryClient.invalidateQueries({ queryKey: ["plugin-center", user?.id] }); },
    onError: (error: Error) => toast.error(error.message),
  });
  const revokeMutation = useMutation({
    mutationFn: (connectionId: string) => revoke({ data: { connectionId } }),
    onSuccess: () => { toast.success("Plugin access revoked"); void queryClient.invalidateQueries({ queryKey: ["plugin-center", user?.id] }); },
    onError: (error: Error) => toast.error(error.message),
  });

  const connections = (query.data?.connections ?? []) as PluginConnection[];
  const catalog = query.data?.catalog ?? [];
  const audit = query.data?.audit ?? [];
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const error = params.get("plugin_error");
    const connected = params.get("plugin_connected");
    if (error) { toast.error(error); params.delete("plugin_error"); window.history.replaceState({}, "", window.location.pathname + (params.size ? "?" + params.toString() : "")); }
    else if (connected) { toast.success(connected === "github" ? "GitHub connected successfully" : connected === "vercel" ? "Vercel connected successfully" : connected === "netlify" ? "Netlify connected successfully"  : connected === "google_drive" ? "Google Drive connected successfully" : connected === "instabox" ? "InstaBox connected successfully" : "Supabase Management connected successfully"); params.delete("plugin_connected"); window.history.replaceState({}, "", window.location.pathname + (params.size ? "?" + params.toString() : "")); }
  }, []);
  const permissions = query.data?.permissions ?? [];

  useEffect(() => {
    if (!connectionPanel) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setConnectionPanel(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [connectionPanel]);

  return (
    <section className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        <div><p className="text-[10px] font-semibold uppercase tracking-[.16em] text-primary">Connections</p><h2 className="text-lg font-semibold">Connect your tools</h2></div>
        <span className="rounded-full border border-border px-2.5 py-1 text-[10px] text-muted-foreground">{connections.filter((item) => item.status === "connected").length} active</span>
      </div>

      <div className={`flex flex-wrap items-center gap-2 rounded-xl border border-border/70 bg-card/60 p-3 ${activeTab === "access" ? "" : "hidden"}`}>
        <span className="mr-auto px-2 text-xs font-medium text-muted-foreground">Personal connections</span>
        <Button size="sm" variant="outline" onClick={() => setConnectionPanel("ai")}>Connect own API</Button>
        <Button size="sm" variant="outline" onClick={() => setConnectionPanel("github")}>GitHub token</Button>
        <Button size="sm" variant="outline" onClick={() => setConnectionPanel("supabase")}>Supabase token</Button>
      </div>
      {connectionPanel && typeof document !== "undefined" && createPortal(
        <div
          className="fixed inset-0 z-[9999] flex items-center justify-center overflow-y-auto overscroll-contain bg-black/75 p-3 backdrop-blur-sm sm:p-6"
          role="presentation"
          onMouseDown={(event) => { if (event.target === event.currentTarget) setConnectionPanel(null); }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="connection-panel-title"
            tabIndex={-1}
            className="my-auto max-h-[calc(100dvh-1.5rem)] w-full max-w-2xl overflow-y-auto overscroll-contain rounded-2xl border border-border bg-background p-4 shadow-2xl sm:max-h-[calc(100dvh-3rem)] sm:p-6"
          >
            <div className="sticky top-0 z-10 -mx-1 mb-4 flex items-center justify-between gap-3 border-b border-border bg-background/95 px-1 pb-3 backdrop-blur">
              <h2 id="connection-panel-title" className="text-lg font-semibold">{connectionPanel === "ai" ? "Connect your own API" : connectionPanel === "github" ? "Connect GitHub token" : "Connect Supabase token"}</h2>
              <Button size="sm" variant="ghost" onClick={() => setConnectionPanel(null)}>Close</Button>
            </div>
            {connectionPanel === "ai" ? <AiProviderSettings /> : <PluginAccessTokenSettings key={connectionPanel} initialProvider={connectionPanel} />}
          </section>
        </div>,
        document.body
      )}

      <div className="flex min-h-0 flex-1 gap-3">
        <nav aria-label="Connection categories" className="flex w-[116px] shrink-0 flex-col gap-1 border-r border-border/70 pr-2">
          {([{id:"workspace",label:"Workspace",hint:"Terminal"},{id:"deploy",label:"Deploy",hint:"Hosting"},{id:"code",label:"GitHub",hint:"Source"},{id:"backend",label:"Supabase",hint:"Database"},{id:"storage",label:"Storage",hint:"Drive"},{id:"access",label:"Access",hint:"Keys"}] as const).map((item) => <button key={item.id} type="button" onClick={() => setActiveTab(item.id)} className={`rounded-lg px-2.5 py-2 text-left transition ${activeTab === item.id ? "bg-primary/15 text-primary ring-1 ring-primary/25" : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"}`}><span className="block text-xs font-semibold">{item.label}</span><span className="block text-[9px] opacity-70">{item.hint}</span></button>)}
        </nav>
        <div className="min-w-0 flex-1">
          <div className="mb-3 flex items-center justify-between"><h3 className="text-sm font-semibold">{({workspace:"Workspace",deploy:"Deploy platforms",code:"Source control",backend:"Database",storage:"File storage",access:"Credentials & access"} as const)[activeTab]}</h3><span className="text-[10px] text-muted-foreground">Select a service</span></div>
          <div className="grid gap-3 md:grid-cols-2">
        <Card className={`gap-3 border-primary/40 p-4 ${activeTab === "workspace" ? "" : "hidden"}`}>
          <div className="flex items-center gap-3"><Terminal className="h-6 w-6 text-primary" /><div><h3 className="font-semibold">InstaBox</h3><p className="text-xs text-muted-foreground">DevStudio terminal workspace</p></div></div>
          <p className="text-xs text-muted-foreground">Connect your InstaBox workspace to use the interactive Terminal and Expert Agent. DevStudio stops the workspace when you disconnect and can reuse it when you return.</p>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3"><span className="text-xs text-muted-foreground">Workspace OAuth · machine access</span><Button size="sm" variant="default" disabled={instaboxOAuth.isPending} onClick={() => instaboxOAuth.mutate()}>{instaboxOAuth.isPending ? "Redirecting…" : connections.some((connection) => connection.provider === "instabox" && connection.status === "connected") ? "Reconnect InstaBox" : "Connect InstaBox"}</Button></div>
        </Card>
        <Card className={`gap-3 p-4 ${activeTab === "deploy" ? "" : "hidden"}`}>
          <div className="flex items-center gap-3"><Triangle className="h-6 w-6" /><div><h3 className="font-semibold">Vercel</h3><p className="text-xs text-muted-foreground">Your projects and production deployments</p></div></div>
          <p className="text-xs text-muted-foreground">Authorize your Vercel account to deploy saved Studio projects to your own vercel.app domains.</p>
          <div className="flex items-center justify-between gap-2 border-t border-border pt-3"><span className="text-xs text-muted-foreground">OAuth integration</span><Button size="sm" variant="outline" disabled={vercelOAuth.isPending} onClick={() => vercelOAuth.mutate()}>{vercelOAuth.isPending ? "Redirecting…" : "Connect Vercel"}</Button></div>
        </Card>
        <Card className={`gap-3 p-4 ${activeTab === "deploy" ? "" : "hidden"}`}>
          <div className="flex items-center gap-3"><Globe className="h-6 w-6 text-emerald-500" /><div><h3 className="font-semibold">Netlify</h3><p className="text-xs text-muted-foreground">Your sites and static deployments</p></div></div>
          <p className="text-xs text-muted-foreground">Authorize your Netlify account to publish static build output from your Studio projects to your own Netlify sites.</p>
          <div className="flex items-center justify-between gap-2 border-t border-border pt-3"><span className="text-xs text-muted-foreground">Netlify OAuth</span><Button size="sm" variant="outline" disabled={netlifyOAuth.isPending} onClick={() => netlifyOAuth.mutate()}>{netlifyOAuth.isPending ? "Redirecting…" : "Connect Netlify"}</Button></div>
        </Card>
        <Card className={`gap-3 p-4 ${activeTab === "code" ? "" : "hidden"}`}>
          <div className="flex items-center gap-3"><Github className="h-6 w-6" /><div><h3 className="font-semibold">Git & GitHub</h3><p className="text-xs text-muted-foreground">Git identity, repositories, branches, commits and pull requests</p></div></div>
          <p className="text-xs text-muted-foreground">Connect GitHub once to authorize repository access and Git operations inside your DevStudio workspace. Credentials stay server-side and are never written into project files.</p>
          <div className="flex items-center justify-between gap-2 border-t border-border pt-3"><span className="text-xs text-muted-foreground">OAuth authorization</span><Button size="sm" variant="outline" disabled={githubOAuth.isPending} onClick={() => githubOAuth.mutate()}>{githubOAuth.isPending ? "Redirecting…" : "Connect GitHub"}</Button></div>
        </Card>
        <Card className={`gap-3 p-4 ${activeTab === "storage" ? "" : "hidden"}`}>
          <div className="flex items-center gap-3"><HardDrive className="h-6 w-6 text-primary" /><div><h3 className="font-semibold">Google Drive</h3><p className="text-xs text-muted-foreground">ExpertsTeam media and file storage</p></div></div>
          <p className="text-xs text-muted-foreground">Connect the dedicated ExpertsTeam Google account. Drive files stay private; OAuth credentials are stored in Supabase Vault. This connection step does not move or delete existing files.</p>
          <div className="flex items-center justify-between gap-2 border-t border-border pt-3"><span className="text-xs text-muted-foreground">Google OAuth · Drive file access</span><Button size="sm" variant="outline" disabled={googleDriveOAuth.isPending} onClick={() => googleDriveOAuth.mutate()}>{googleDriveOAuth.isPending ? "Redirecting…" : "Connect Google Drive"}</Button></div>
        </Card>
        <Card className={`gap-3 p-4 ${activeTab === "backend" ? "" : "hidden"}`}>
          <div className="flex items-center gap-3"><ShieldCheck className="h-6 w-6 text-emerald-500" /><div><h3 className="font-semibold">Supabase Management</h3><p className="text-xs text-muted-foreground">Organizations, projects, database and Edge Functions</p></div></div>
          <p className="text-xs text-muted-foreground">Use Supabase's official OAuth integration to authorize management actions without asking users to paste personal access tokens.</p>
          <div className="flex items-center justify-between gap-2 border-t border-border pt-3"><span className="text-xs text-muted-foreground">OAuth authorization</span><Button size="sm" variant="outline" disabled={supabaseOAuth.isPending} onClick={() => supabaseOAuth.mutate()}>{supabaseOAuth.isPending ? "Redirecting…" : "Connect Supabase"}</Button></div>
        </Card>
      </div>
        </div>
      </div>

      <Card className={`gap-3 p-5 ${activeTab === "access" ? "" : "hidden"}`}>
        <div className="flex items-center justify-between gap-2"><div className="flex items-center gap-2"><LockKeyhole className="h-5 w-5 text-primary" /><h3 className="font-semibold">Connected plugins & permissions</h3></div><span className="text-xs text-muted-foreground">{connections.filter((connection) => connection.status === "connected").length} active</span></div>
        {query.isLoading ? <p className="text-sm text-muted-foreground">Loading plugin connections…</p> : query.isError ? <p className="text-sm text-destructive">Could not load plugin permissions. Refresh and try again.</p> : connections.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border p-6 text-center"><Plug className="mx-auto h-7 w-7 text-muted-foreground" /><p className="mt-2 text-sm font-medium">No OAuth plugins connected yet</p><p className="mt-1 text-xs text-muted-foreground">Your existing Supabase project-key connection is shown separately below. OAuth account connections appear here after authorization is configured.</p></div>
        ) : connections.map((connection) => {
          const saved = permissions.find((item: any) => item.connection_id === connection.id && !item.project_id)?.actions ?? [];
          const actions = catalog.find((item: any) => item.provider === connection.provider)?.actions ?? [];
          return <div key={connection.id} className="rounded-xl border border-border p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">{connection.provider_avatar_url ? <img src={connection.provider_avatar_url} alt="" referrerPolicy="no-referrer" className="h-10 w-10 rounded-full border border-border object-cover" /> : <div className="rounded-lg bg-primary/10 p-2"><Activity className="h-4 w-4 text-primary" /></div>}<div><p className="text-sm font-semibold">{connection.display_name}</p><p className="text-xs text-muted-foreground">{connection.provider === "google_drive" ? "Google Drive" : connection.provider}{connection.provider_username ? " · " + connection.provider_username : ""} · {connection.status === "connected" ? "Active" : connection.status === "needs_reauth" ? "Reconnect required" : connection.status}</p></div></div>
              <div className="flex gap-2"><Button size="sm" variant="outline" onClick={() => setExpanded(expanded === connection.id ? null : connection.id)}>{expanded === connection.id ? "Close permissions" : "Manage permissions"}</Button><Button size="sm" variant="destructive" disabled={revokeMutation.isPending} onClick={() => { if (window.confirm("Disconnect this account from ExpertsTeam? Its saved credential and project links using this connection will be removed. This does not uninstall ExpertsTeam from the provider's dashboard.")) revokeMutation.mutate(connection.id); }}>Disconnect</Button></div>
            </div>
            {expanded === connection.id && <PermissionEditor connection={connection} actions={actions} savedActions={saved} saving={saveMutation.isPending} onSave={(next) => saveMutation.mutate({ connectionId: connection.id, actions: next })} />}
          </div>;
        })}
      </Card>
      <Card className={`gap-3 p-5 ${activeTab === "access" ? "" : "hidden"}`}>
        <div className="flex items-center gap-2"><Activity className="h-5 w-5 text-primary" /><h3 className="font-semibold">Recent plugin activity</h3></div>
        {audit.length === 0 ? <p className="text-xs text-muted-foreground">No plugin actions have been recorded yet.</p> : <div className="divide-y divide-border">
          {audit.map((entry: any) => <div key={entry.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs">
            <div><p className="font-medium">{entry.provider} · {entry.action}</p><p className="text-muted-foreground">{entry.resource || "Account-level action"}</p></div>
            <span className={entry.success ? "text-emerald-600" : "text-destructive"}>{entry.success ? "Succeeded" : "Failed"} · {new Date(entry.created_at).toLocaleString()}</span>
          </div>)}
        </div>}
      </Card>
    </section>
  );
}
