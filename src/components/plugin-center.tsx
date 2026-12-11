import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Database, Github, Globe, LockKeyhole, Plug, RefreshCw, ShieldCheck, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  getPluginCenterData,
  revokePluginConnection,
  updatePluginPermissions,
} from "@/lib/plugin-center.functions";
import {
  beginGitHubPluginOAuth,
  beginNetlifyPluginOAuth,
  beginSupabasePluginOAuth,
} from "@/lib/plugin-oauth.functions";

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

const ACCOUNTS = [
  {
    provider: "github",
    name: "GitHub",
    description: "Repositories, commits, branches and GitHub Pages.",
    icon: Github,
    connectLabel: "Connect GitHub",
  },
  {
    provider: "netlify",
    name: "Netlify",
    description: "Deploy projects to your own Netlify sites.",
    icon: Globe,
    connectLabel: "Connect Netlify",
  },
  {
    provider: "supabase",
    name: "Supabase",
    description: "Connect your projects, database and backend services.",
    icon: Database,
    connectLabel: "Connect Supabase",
  },
] as const;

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
  "projects.read": "View projects",
  "schemas.read": "Inspect database schemas",
  "sql.read": "Run read-only SQL",
  "sql.write": "Run data-changing SQL",
  "tables.create": "Create tables",
  "tables.alter": "Alter tables",
  "tables.drop": "Drop tables",
  "storage.read": "Read Storage",
  "storage.write": "Write Storage",
  "functions.deploy": "Deploy Edge Functions",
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
  return (
    <div className="mt-3 rounded-xl border border-border/70 bg-muted/20 p-3">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div>
          <p className="text-sm font-semibold">Agent permissions</p>
          <p className="text-xs text-muted-foreground">Choose what the Agent can do with this account.</p>
        </div>
        <Button size="sm" disabled={saving || (selected.length === savedActions.length && selected.every((x) => savedActions.includes(x)))} onClick={() => onSave(selected)}>
          {saving ? "Saving…" : "Save"}
        </Button>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        {actions.map((action) => (
          <label key={action} className="flex items-center gap-2 rounded-lg border border-border/60 bg-background/70 px-3 py-2 text-xs">
            <input type="checkbox" checked={selected.includes(action)} onChange={(event) => setSelected((current) => event.target.checked ? [...current, action] : current.filter((item) => item !== action))} />
            {ACTION_LABELS[action] ?? action}
          </label>
        ))}
      </div>
      <p className="mt-2 text-[11px] text-muted-foreground">Destructive actions still require a separate confirmation.</p>
    </div>
  );
}

export function PluginCenterPanel() {
  const queryClient = useQueryClient();
  const getData = useServerFn(getPluginCenterData);
  const updatePermissions = useServerFn(updatePluginPermissions);
  const revoke = useServerFn(revokePluginConnection);
  const beginGithub = useServerFn(beginGitHubPluginOAuth);
  const beginNetlify = useServerFn(beginNetlifyPluginOAuth);
  const beginSupabase = useServerFn(beginSupabasePluginOAuth);
  const [expanded, setExpanded] = useState<string | null>(null);

  const query = useQuery({
    queryKey: ["plugin-center"],
    queryFn: () => getData({ data: {} }),
    refetchOnWindowFocus: true,
  });

  const oauthByProvider = {
    github: useMutation({
      mutationFn: () => beginGithub({ data: {} }),
      onSuccess: (result) => window.location.assign(result.url),
      onError: (error: Error) => toast.error(error.message),
    }),
    netlify: useMutation({
      mutationFn: () => beginNetlify({ data: {} }),
      onSuccess: (result) => window.location.assign(result.url),
      onError: (error: Error) => toast.error(error.message),
    }),
    supabase: useMutation({
      mutationFn: () => beginSupabase({ data: {} }),
      onSuccess: (result) => window.location.assign(result.url),
      onError: (error: Error) => toast.error(error.message),
    }),
  };

  const saveMutation = useMutation({
    mutationFn: ({ connectionId, actions }: { connectionId: string; actions: string[] }) =>
      updatePermissions({ data: { connectionId, actions } }),
    onSuccess: () => {
      toast.success("Account permissions updated");
      void queryClient.invalidateQueries({ queryKey: ["plugin-center"] });
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const revokeMutation = useMutation({
    mutationFn: (connectionId: string) => revoke({ data: { connectionId } }),
    onSuccess: () => {
      toast.success("Account disconnected");
      void queryClient.invalidateQueries({ queryKey: ["plugin-center"] });
    },
    onError: (error: Error) => toast.error(error.message),
  });

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const error = params.get("plugin_error");
    const connected = params.get("plugin_connected");
    if (error) toast.error(error);
    else if (connected) toast.success(connected + " connected successfully");
    if (error || connected) {
      params.delete("plugin_error");
      params.delete("plugin_connected");
      window.history.replaceState({}, "", window.location.pathname + (params.size ? "?" + params.toString() : ""));
      void queryClient.invalidateQueries({ queryKey: ["plugin-center"] });
    }
  }, [queryClient]);

  const connections = (query.data?.connections ?? []) as PluginConnection[];
  const permissions = query.data?.permissions ?? [];
  const catalog = query.data?.catalog ?? [];

  return (
    <section className="space-y-4">
      <div className="flex items-center gap-3">
        <div className="rounded-xl bg-primary/10 p-2.5 text-primary"><Plug className="h-5 w-5" /></div>
        <div>
          <h1 className="font-display text-2xl font-bold">Connect Accounts</h1>
          <p className="text-sm text-muted-foreground">Connect only the services you want to use with ExpertsTeam.</p>
        </div>
      </div>

      {query.isLoading ? (
        <Card className="p-5 text-sm text-muted-foreground">Checking connected accounts…</Card>
      ) : query.isError ? (
        <Card className="p-5 text-sm text-destructive">Could not check account connections. Refresh and try again.</Card>
      ) : (
        <div className="grid gap-3">
          {ACCOUNTS.map((account) => {
            const accountConnections = connections.filter((connection) => connection.provider === account.provider);
            const active = accountConnections.find((connection) => connection.status === "connected");
            const needsReconnect = accountConnections.find((connection) => connection.status === "needs_reauth");
            const mutation = oauthByProvider[account.provider];
            const Icon = account.icon;
            return (
              <Card key={account.provider} className="gap-3 p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="rounded-xl bg-muted p-2.5"><Icon className="h-5 w-5" /></div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="font-semibold">{account.name}</h2>
                        {active ? (
                          <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-600">Connected</span>
                        ) : needsReconnect ? (
                          <span className="rounded-full bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-600">Reauthorization required</span>
                        ) : (
                          <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">Not connected</span>
                        )}
                      </div>
                      <p className="mt-0.5 text-xs text-muted-foreground">{account.description}</p>
                      {(active ?? needsReconnect) && (
                        <p className="mt-1 text-xs text-muted-foreground">
                          Account: {(active ?? needsReconnect)?.provider_username || (active ?? needsReconnect)?.display_name}
                        </p>
                      )}
                    </div>
                  </div>
                  <Button size="sm" variant={needsReconnect ? "default" : "outline"} disabled={mutation.isPending} onClick={() => mutation.mutate()}>
                    {mutation.isPending ? "Opening…" : needsReconnect ? "Reconnect" : active ? "Add / switch account" : account.connectLabel}
                  </Button>
                </div>
                {accountConnections.map((connection) => {
                  const saved = permissions.find((item: any) => item.connection_id === connection.id && !item.project_id)?.actions ?? [];
                  const actions = catalog.find((item: any) => item.provider === connection.provider)?.actions ?? [];
                  return (
                    <div key={connection.id} className="border-t border-border pt-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-xs text-muted-foreground">
                          {connection.status === "needs_reauth" ? <RefreshCw className="h-3.5 w-3.5 text-amber-500" /> : <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />}
                          {connection.display_name} · {connection.status === "needs_reauth" ? "Token expired or revoked" : connection.status}
                        </div>
                        <div className="flex gap-2">
                          <Button size="sm" variant="ghost" onClick={() => setExpanded(expanded === connection.id ? null : connection.id)}>
                            {expanded === connection.id ? "Close permissions" : "Permissions"}
                          </Button>
                          <Button size="sm" variant="ghost" disabled={revokeMutation.isPending} onClick={() => {
                            if (window.confirm("Disconnect this account? Its saved credential and account permissions will be removed.")) revokeMutation.mutate(connection.id);
                          }}>
                            <Trash2 className="mr-1.5 h-3.5 w-3.5" /> Disconnect
                          </Button>
                        </div>
                      </div>
                      {expanded === connection.id && (
                        <PermissionEditor
                          connection={connection}
                          actions={actions}
                          savedActions={saved}
                          saving={saveMutation.isPending}
                          onSave={(next) => saveMutation.mutate({ connectionId: connection.id, actions: next })}
                        />
                      )}
                    </div>
                  );
                })}
              </Card>
            );
          })}
        </div>
      )}
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <LockKeyhole className="h-3.5 w-3.5" />
        Credentials are stored server-side. ExpertsTeam checks them with the provider and flags revoked or expired access.
      </div>
    </section>
  );
}
