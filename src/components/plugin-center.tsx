/* eslint-disable @typescript-eslint/no-explicit-any */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Activity, Github, LockKeyhole, Plug, ShieldCheck, Globe } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { getPluginCenterData, revokePluginConnection, updatePluginPermissions } from "@/lib/plugin-center.functions";
import { beginGitHubPluginOAuth, beginNetlifyPluginOAuth, beginSupabasePluginOAuth } from "@/lib/plugin-oauth.functions";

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
          <p className="text-sm font-semibold">Agent permissions</p>
          <p className="text-xs text-muted-foreground">Only selected actions are allowed for this connection.</p>
        </div>
        <Button size="sm" disabled={saving || (selected.length === savedActions.length && selected.every((x) => savedActions.includes(x)))} onClick={() => onSave(selected)}>
          {saving ? "Saving…" : "Save permissions"}
        </Button>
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

export function PluginCenterPanel() {
  const queryClient = useQueryClient();
  const getData = useServerFn(getPluginCenterData);
  const updatePermissions = useServerFn(updatePluginPermissions);
  const revoke = useServerFn(revokePluginConnection);
  const beginGithub = useServerFn(beginGitHubPluginOAuth);
  const beginSupabase = useServerFn(beginSupabasePluginOAuth);
  const beginNetlify = useServerFn(beginNetlifyPluginOAuth);
  const [expanded, setExpanded] = useState<string | null>(null);
  const query = useQuery({ queryKey: ["plugin-center"], queryFn: () => getData({ data: {} }) });
  const githubOAuth = useMutation({
    mutationFn: () => beginGithub({ data: {} }),
    onSuccess: (result) => window.location.assign(result.url),
    onError: (error: Error) => toast.error(error.message),
  });
  const netlifyOAuth = useMutation({
    mutationFn: () => beginNetlify({ data: {} }),
    onSuccess: (result) => window.location.assign(result.url),
    onError: (error: Error) => toast.error(error.message),
  });
  const supabaseOAuth = useMutation({
    mutationFn: () => beginSupabase({ data: {} }),
    onSuccess: (result) => window.location.assign(result.url),
    onError: (error: Error) => toast.error(error.message),
  });
  const saveMutation = useMutation({
    mutationFn: ({ connectionId, actions }: { connectionId: string; actions: string[] }) => updatePermissions({ data: { connectionId, actions } }),
    onSuccess: () => { toast.success("Plugin permissions updated"); void queryClient.invalidateQueries({ queryKey: ["plugin-center"] }); },
    onError: (error: Error) => toast.error(error.message),
  });
  const revokeMutation = useMutation({
    mutationFn: (connectionId: string) => revoke({ data: { connectionId } }),
    onSuccess: () => { toast.success("Plugin access revoked"); void queryClient.invalidateQueries({ queryKey: ["plugin-center"] }); },
    onError: (error: Error) => toast.error(error.message),
  });

  const connections = (query.data?.connections ?? []) as PluginConnection[];
  const catalog = query.data?.catalog ?? [];
  const availableProviders = (query.data?.availableProviders ?? {}) as { github?: boolean; netlify?: boolean; supabase?: boolean };
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const error = params.get("plugin_error");
    const connected = params.get("plugin_connected");
    if (error) { toast.error(error); params.delete("plugin_error"); window.history.replaceState({}, "", window.location.pathname + (params.size ? "?" + params.toString() : "")); }
    else if (connected) { toast.success(connected === "github" ? "GitHub connected successfully" : connected === "netlify" ? "Netlify connected successfully" : "Supabase Management connected successfully"); params.delete("plugin_connected"); window.history.replaceState({}, "", window.location.pathname + (params.size ? "?" + params.toString() : "")); }
  }, []);
  const permissions = query.data?.permissions ?? [];

  return (
    <section className="space-y-5">
      <div className="flex items-center gap-3">
        <div className="rounded-2xl bg-primary/15 p-3 text-primary"><Plug className="h-6 w-6" /></div>
        <div>
          <p className="text-xs font-bold uppercase tracking-[.18em] text-primary">ExpertsTeam extensions</p>
          <h2 className="font-display text-2xl font-bold">Connect Accounts</h2>
          <p className="text-sm text-muted-foreground">Connect only the services your projects use: GitHub, Netlify and Supabase.</p>
        </div>
      </div>


      <div className="grid gap-3 md:grid-cols-2">
        {(availableProviders.github || connections.some((item) => item.provider === "github")) && (
          <Card className="gap-3 p-5">
            <div className="flex items-center gap-3"><Github className="h-6 w-6" /><div><h3 className="font-semibold">GitHub</h3><p className="text-xs text-muted-foreground">Repositories, branches and code changes</p></div></div>
            <p className="text-xs text-muted-foreground">Connect the GitHub account used by your ExpertAI projects.</p>
            <div className="flex items-center justify-between gap-2 border-t border-border pt-3">
              <span className="text-xs text-muted-foreground">Account access</span>
              {connections.some((item) => item.provider === "github" && item.status === "connected") ? <span className="text-xs font-medium text-emerald-600">Connected</span> : <Button size="sm" variant="outline" disabled={githubOAuth.isPending || !availableProviders.github} onClick={() => githubOAuth.mutate()}>{githubOAuth.isPending ? "Redirecting…" : !availableProviders.github ? "OAuth unavailable" : connections.some((item) => item.provider === "github") ? "Reconnect GitHub" : "Connect GitHub"}</Button>}
            </div>
          </Card>
        )}
        {(availableProviders.netlify || connections.some((item) => item.provider === "netlify")) && (
          <Card className="gap-3 p-5">
            <div className="flex items-center gap-3"><Globe className="h-6 w-6 text-emerald-500" /><div><h3 className="font-semibold">Netlify</h3><p className="text-xs text-muted-foreground">Sites and production deployments</p></div></div>
            <p className="text-xs text-muted-foreground">Connect the account used to publish your ExpertAI projects.</p>
            <div className="flex items-center justify-between gap-2 border-t border-border pt-3">
              <span className="text-xs text-muted-foreground">Account access</span>
              {connections.some((item) => item.provider === "netlify" && item.status === "connected") ? <span className="text-xs font-medium text-emerald-600">Connected</span> : <Button size="sm" variant="outline" disabled={netlifyOAuth.isPending || !availableProviders.netlify} onClick={() => netlifyOAuth.mutate()}>{netlifyOAuth.isPending ? "Redirecting…" : !availableProviders.netlify ? "OAuth unavailable" : connections.some((item) => item.provider === "netlify") ? "Reconnect Netlify" : "Connect Netlify"}</Button>}
            </div>
          </Card>
        )}
        {(availableProviders.supabase || connections.some((item) => item.provider === "supabase")) && (
          <Card className="gap-3 p-5">
            <div className="flex items-center gap-3"><ShieldCheck className="h-6 w-6 text-emerald-500" /><div><h3 className="font-semibold">Supabase</h3><p className="text-xs text-muted-foreground">Projects, databases and Auth</p></div></div>
            <p className="text-xs text-muted-foreground">Connect the Supabase account used to manage your app backend.</p>
            <div className="flex items-center justify-between gap-2 border-t border-border pt-3">
              <span className="text-xs text-muted-foreground">Account access</span>
              {connections.some((item) => item.provider === "supabase" && item.status === "connected") ? <span className="text-xs font-medium text-emerald-600">Connected</span> : <Button size="sm" variant="outline" disabled={supabaseOAuth.isPending || !availableProviders.supabase} onClick={() => supabaseOAuth.mutate()}>{supabaseOAuth.isPending ? "Redirecting…" : !availableProviders.supabase ? "OAuth unavailable" : connections.some((item) => item.provider === "supabase") ? "Reconnect Supabase" : "Connect Supabase"}</Button>}
            </div>
          </Card>
        )}
      </div>

      <Card className="gap-3 p-5">
        <div className="flex items-center justify-between gap-2"><div className="flex items-center gap-2"><LockKeyhole className="h-5 w-5 text-primary" /><h3 className="font-semibold">Connected accounts</h3></div><span className="text-xs text-muted-foreground">{connections.filter((connection) => connection.status === "connected").length} active</span></div>
        {query.isLoading ? <p className="text-sm text-muted-foreground">Loading plugin connections…</p> : query.isError ? <p className="text-sm text-destructive">Could not load plugin permissions. Refresh and try again.</p> : connections.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border p-6 text-center"><Plug className="mx-auto h-7 w-7 text-muted-foreground" /><p className="mt-2 text-sm font-medium">No OAuth plugins connected yet</p><p className="mt-1 text-xs text-muted-foreground">Connect an account above to get started.</p></div>
        ) : connections.map((connection) => {
          const saved = permissions.find((item: any) => item.connection_id === connection.id && !item.project_id)?.actions ?? [];
          const actions = catalog.find((item: any) => item.provider === connection.provider)?.actions ?? [];
          return <div key={connection.id} className="rounded-xl border border-border p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">{connection.provider_avatar_url ? <img src={connection.provider_avatar_url} alt="" referrerPolicy="no-referrer" className="h-10 w-10 rounded-full border border-border object-cover" /> : <div className="rounded-lg bg-primary/10 p-2"><Activity className="h-4 w-4 text-primary" /></div>}<div><p className="text-sm font-semibold">{connection.display_name}</p><p className="text-xs text-muted-foreground">{connection.provider === "supabase" ? "Supabase" : connection.provider === "netlify" ? "Netlify" : "GitHub"}{connection.provider_username ? " · " + connection.provider_username : ""} · {connection.status === "connected" ? "Active" : connection.status === "needs_reauth" ? "Reconnect required" : connection.status}</p></div></div>
              <div className="flex gap-2">{actions.length > 0 && <Button size="sm" variant="outline" onClick={() => setExpanded(expanded === connection.id ? null : connection.id)}>{expanded === connection.id ? "Close permissions" : "Manage permissions"}</Button>}<Button size="sm" variant="destructive" disabled={revokeMutation.isPending} onClick={() => { if (window.confirm("Disconnect this account from ExpertsTeam? Its saved credential and project links using this connection will be removed. This does not uninstall ExpertsTeam from the provider's dashboard.")) revokeMutation.mutate(connection.id); }}>Disconnect</Button></div>
            </div>
            {expanded === connection.id && actions.length > 0 && <PermissionEditor connection={connection} actions={actions} savedActions={saved} saving={saveMutation.isPending} onSave={(next) => saveMutation.mutate({ connectionId: connection.id, actions: next })} />}
          </div>;
        })}
      </Card>
    </section>
  );
}
