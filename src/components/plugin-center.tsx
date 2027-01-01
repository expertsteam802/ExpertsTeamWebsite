import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ChevronDown, RotateCcw } from "lucide-react";
import { useEffect, useId, useState, type ReactNode } from "react";
import { toast } from "sonner";

import { AiProviderSettings, aiProviderLabel, useAiProviderStatus } from "@/components/ai-provider-settings";
import { PluginAccessTokenSettings, type TokenProvider } from "@/components/plugin-access-token-settings";
import { ServiceLogo } from "@/components/studio/service-logo";
import { confirmDialog } from "@/components/studio/studio-dialogs";
import { StudioButton, StudioField, StudioFormError, studioFocus } from "@/components/studio/studio-ui";
import { useAuth } from "@/hooks/use-auth";
import { cn } from "@/lib/utils";
import { disconnectDevStudioProvider, getDevStudioProviderConnections, saveDevStudioProviderConnection } from "@/lib/devstudio-provider-connections.functions";
import { getPluginCenterData, revokePluginConnection, updatePluginPermissions } from "@/lib/plugin-center.functions";
import { beginGitHubPluginOAuth, beginInstaBoxPluginOAuth, beginNetlifyPluginOAuth, beginSupabasePluginOAuth, beginVercelPluginOAuth } from "@/lib/plugin-oauth.functions";

type OAuthProvider = "instabox" | "github" | "supabase" | "vercel" | "netlify";
type PluginConnection = {
  id: string;
  provider: string;
  display_name: string;
  provider_username: string | null;
  provider_avatar_url: string | null;
  scopes: string[] | null;
  status: string;
  connected_at: string | null;
};
type PermissionRow = { connection_id: string; project_id: string | null; actions: string[] };
type AuditRow = { id: string; provider: string; action: string; resource: string | null; success: boolean; created_at: string };
type ServiceStatus = "loading" | "connected" | "reconnect" | "off" | "unknown" | "ready" | "unavailable";

const SERVICE_NAMES: Record<string, string> = {
  instabox: "InstaBox", github: "GitHub", supabase: "Supabase", vercel: "Vercel", netlify: "Netlify", google_drive: "Google Drive",
};

const GROUPS: Array<{ title: string; services: Array<{ id: OAuthProvider; detail: string; token?: TokenProvider }> }> = [
  { title: "Code", services: [{ id: "github", detail: "Import, sync and commit to your repositories.", token: "github" }] },
  { title: "Database", services: [{ id: "supabase", detail: "Let the agent work on your database, auth and storage.", token: "supabase" }] },
  { title: "Hosting", services: [
    { id: "vercel", detail: "Publish projects and manage their domains.", token: "vercel" },
    { id: "netlify", detail: "Publish projects as Netlify sites." },
  ] },
];

const ACTION_LABELS: Record<string, string> = {
  "repositories.read": "See repositories",
  "files.read": "Read files",
  "files.write": "Create and edit files",
  "branches.create": "Create branches",
  "commits.create": "Commit and push",
  "pull_requests.read": "See pull requests",
  "pull_requests.create": "Open pull requests",
  "issues.read": "See issues",
  "issues.create": "Create issues",
  "repositories.delete": "Delete repositories",
  "organizations.read": "See organizations",
  "projects.read": "See projects",
  "deployments.read": "See deployments",
  "schemas.read": "See tables and columns",
  "security.audit": "Run security checks",
  "sql.read": "Read data",
  "sql.write": "Change data",
  "migrations.apply": "Apply migrations",
  "tables.create": "Create tables",
  "tables.alter": "Change tables",
  "tables.drop": "Delete tables",
  "projects.delete": "Delete projects",
  "domains.read": "See domains",
  "domains.manage": "Add or remove domains",
};
// The server asks for approval on each of these, even when they are allowed here.
const NEEDS_APPROVAL = new Set(["repositories.delete", "tables.drop", "projects.delete", "auth.manage", "domains.manage"]);
const isReadOnly = (action: string) => action.endsWith(".read") || action.endsWith(".audit");

const STATUS: Record<ServiceStatus, { text: string; className: string; dot: string }> = {
  loading: { text: "Checking", className: "text-[#94A3B8]", dot: "bg-[#475569] animate-pulse motion-reduce:animate-none" },
  connected: { text: "Connected", className: "text-emerald-300", dot: "bg-emerald-400" },
  ready: { text: "Ready", className: "text-emerald-300", dot: "bg-emerald-400" },
  reconnect: { text: "Reconnect needed", className: "text-[#FCD34D]", dot: "bg-[#F59E0B]" },
  off: { text: "Not connected", className: "text-[#94A3B8]", dot: "bg-[#475569]" },
  unavailable: { text: "Not available", className: "text-[#94A3B8]", dot: "bg-[#475569]" },
  unknown: { text: "Could not check", className: "text-[#94A3B8]", dot: "bg-[#475569]" },
};

function ServiceRow({ service, name, detail, status, action, open, children }: {
  service: string; name: string; detail: ReactNode; status: ServiceStatus; action?: ReactNode; open?: boolean; children?: ReactNode;
}) {
  const view = STATUS[status];
  return (
    <li className="px-3.5 py-3">
      <div className="flex items-start gap-3">
        <ServiceLogo service={service}/>
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
            <div className="flex min-h-9 min-w-0 flex-1 flex-wrap content-center items-center gap-x-2.5 gap-y-0.5">
              <h4 className="text-[13px] font-semibold text-[#F1F5F9]">{name}</h4>
              <span className={cn("inline-flex items-center gap-1.5 whitespace-nowrap text-[11px] font-medium", view.className)}><span aria-hidden className={cn("h-1.5 w-1.5 rounded-full", view.dot)}/>{view.text}</span>
            </div>
            {/* Two buttons do not fit beside the name on a phone, so they go below the text. */}
            {action && <div className={cn("flex shrink-0 items-center gap-1.5", status === "reconnect" && "max-sm:order-last max-sm:mt-1.5 max-sm:w-full")}>{action}</div>}
          <div className="w-full break-words text-xs leading-5 text-[#94A3B8]">{detail}</div>
        </div>
      </div>
      {open && children && <div className="mt-3 rounded-lg border border-[#1E293B] bg-[#0B0F17]/70 p-3">{children}</div>}
    </li>
  );
}

function ServiceGroup({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id}>
      <h3 id={id} className="mb-2 text-xs font-medium text-[#94A3B8]">{title}</h3>
      <ul className="divide-y divide-[#1E293B] rounded-xl border border-[#1E293B] bg-[#111827]/60">{children}</ul>
    </section>
  );
}

function ManageButton({ open, onClick }: { open: boolean; onClick: () => void }) {
  return <StudioButton className="px-2.5" aria-expanded={open} onClick={onClick}>Manage <ChevronDown size={13} className={cn("transition-transform motion-reduce:transition-none", open && "rotate-180")}/></StudioButton>;
}

function PermissionEditor({ provider, actions, savedActions, saving, onSave }: {
  provider: string; actions: string[]; savedActions: string[]; saving: boolean; onSave: (actions: string[]) => void;
}) {
  const [draft, setDraft] = useState<string[] | null>(null);
  // Actions that the provider no longer offers would be refused by the server.
  const saved = savedActions.filter((action) => actions.includes(action));
  const selected = draft ?? saved;
  const changed = draft !== null && (draft.length !== saved.length || draft.some((action) => !saved.includes(action)));
  const groups = [
    { title: "Read", actions: actions.filter((action) => isReadOnly(action)) },
    { title: "Make changes", actions: actions.filter((action) => !isReadOnly(action) && !NEEDS_APPROVAL.has(action)) },
    { title: "Asks you every time", actions: actions.filter((action) => NEEDS_APPROVAL.has(action)) },
  ].filter((group) => group.actions.length > 0);
  return (
    <div className="mt-3 border-t border-[#1E293B] pt-3">
      <p className="text-[11px] leading-4 text-[#94A3B8]">{provider === "supabase"
        ? "For your account as a whole. In a database you link to a project, the agent can already read and change data and tables. Deleting a table still asks you."
        : "What the agent may do with this account."}</p>
      {groups.map((group) => (
        <fieldset key={group.title} className="mt-3" disabled={saving}>
          <legend className="text-[11px] font-medium text-[#CBD5E1]">{group.title}</legend>
          <div className="mt-1 grid gap-x-3 sm:grid-cols-2">
            {group.actions.map((action) => (
              <label key={action} className="flex min-h-8 cursor-pointer items-center gap-2 text-xs text-[#E2E8F0]">
                <input type="checkbox" className={cn("h-4 w-4 shrink-0 accent-[#3B82F6]", studioFocus)} checked={selected.includes(action)}
                  onChange={(event) => setDraft(event.target.checked ? [...selected, action] : selected.filter((item) => item !== action))}/>
                {ACTION_LABELS[action] ?? action}
              </label>
            ))}
          </div>
        </fieldset>
      ))}
      <div className="mt-3 flex gap-2">
        <StudioButton tone="primary" disabled={saving || !changed} onClick={() => onSave(selected)}>{saving ? "Saving" : "Save permissions"}</StudioButton>
        <StudioButton tone="ghost" disabled={saving || actions.every((action) => selected.includes(action))} onClick={() => setDraft(actions)}>Select all</StudioButton>
      </div>
    </div>
  );
}

function UpstashKeyForm({ onSaved, onCancel }: { onSaved: () => void; onCancel: () => void }) {
  const save = useServerFn(saveDevStudioProviderConnection);
  const [apiKey, setApiKey] = useState("");
  const [error, setError] = useState("");
  const mutation = useMutation({
    mutationFn: () => save({ data: { provider: "upstash", apiKey: apiKey.trim() } }),
    onSuccess: () => { toast.success("Upstash Box connected."); onSaved(); },
    onError: (reason: Error) => setError(reason.message),
  });
  return (
    <form className="space-y-3" onSubmit={(event) => {
      event.preventDefault();
      if (apiKey.trim().length < 16) { setError("That looks too short. Copy the whole key and paste it again."); return; }
      setError("");
      mutation.mutate();
    }}>
      <StudioField label="Box API key" type="password" autoComplete="new-password" autoFocus placeholder="Your full-access Box API key" value={apiKey}
        onChange={(event) => { setApiKey(event.target.value); setError(""); }}
        hint={<>Create one in the <a href="https://console.upstash.com/box" target="_blank" rel="noreferrer" className="text-[#93C5FD] underline underline-offset-2">Box console</a>. A Redis token does not work here.</>}/>
      <StudioFormError message={error}/>
      <div className="flex gap-2">
        <StudioButton type="submit" tone="primary" disabled={!apiKey.trim() || mutation.isPending}>{mutation.isPending ? "Checking key" : "Connect"}</StudioButton>
        <StudioButton tone="ghost" onClick={onCancel}>Cancel</StudioButton>
      </div>
    </form>
  );
}

const usesToken = (connection: PluginConnection) => (connection.scopes ?? []).includes("personal_access_token");

export function PluginCenterPanel({ projectId }: { projectId?: string } = {}) {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const getData = useServerFn(getPluginCenterData);
  const getRuntimes = useServerFn(getDevStudioProviderConnections);
  const removeRuntime = useServerFn(disconnectDevStudioProvider);
  const updatePermissions = useServerFn(updatePluginPermissions);
  const revoke = useServerFn(revokePluginConnection);
  const begin = {
    github: useServerFn(beginGitHubPluginOAuth),
    supabase: useServerFn(beginSupabasePluginOAuth),
    vercel: useServerFn(beginVercelPluginOAuth),
    netlify: useServerFn(beginNetlifyPluginOAuth),
    instabox: useServerFn(beginInstaBoxPluginOAuth),
  };
  const [openService, setOpenService] = useState<string | null>(null);
  const [tokenFor, setTokenFor] = useState<OAuthProvider | null>(null);
  const [permissionsFor, setPermissionsFor] = useState<string | null>(null);
  const [redirecting, setRedirecting] = useState<OAuthProvider | null>(null);
  const [showActivity, setShowActivity] = useState(false);

  const query = useQuery({ queryKey: ["plugin-center", user?.id], enabled: Boolean(user), queryFn: () => getData({ data: {} }) });
  const runtimes = useQuery({ queryKey: ["devstudio-provider-connections", user?.id], enabled: Boolean(user), staleTime: 60_000, queryFn: () => getRuntimes({ data: {} }) });
  const ai = useAiProviderStatus(Boolean(user));
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["plugin-center", user?.id] });
  const refreshRuntimes = () => queryClient.invalidateQueries({ queryKey: ["devstudio-provider-connections", user?.id] });

  const connections = (query.data?.connections ?? []) as PluginConnection[];
  const permissions = (query.data?.permissions ?? []) as PermissionRow[];
  const audit = (query.data?.audit ?? []) as AuditRow[];
  const catalog = (query.data?.catalog ?? []) as Array<{ provider: string; actions: string[] }>;

  const saveMutation = useMutation({
    mutationFn: ({ connectionId, actions }: { connectionId: string; actions: string[] }) => updatePermissions({ data: { connectionId, actions } }),
    onSuccess: async () => { toast.success("Permissions saved."); await refresh(); setPermissionsFor(null); },
    onError: (error: Error) => toast.error(error.message),
  });
  const revokeMutation = useMutation({
    mutationFn: (connectionId: string) => revoke({ data: { connectionId } }),
    onSuccess: async () => { toast.success("Account disconnected."); setPermissionsFor(null); await refresh(); },
    onError: (error: Error) => toast.error(error.message),
  });
  const upstashMutation = useMutation({
    mutationFn: () => removeRuntime({ data: { provider: "upstash" } }),
    onSuccess: async () => { toast.success("Upstash key removed."); setOpenService(null); await refreshRuntimes(); },
    onError: (error: Error) => toast.error(error.message),
  });

  const connect = async (provider: OAuthProvider) => {
    if (redirecting) return;
    setRedirecting(provider);
    try {
      const result = await begin[provider]({ data: projectId ? { projectId } : {} });
      window.location.assign(result.url);
    } catch (error) {
      setRedirecting(null);
      toast.error(error instanceof Error ? error.message : "Could not start the connection. Try again.");
    }
  };
  // Going back from the provider can restore this page exactly as it was left.
  useEffect(() => {
    const reset = () => setRedirecting(null);
    window.addEventListener("pageshow", reset);
    return () => window.removeEventListener("pageshow", reset);
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const error = params.get("plugin_error");
    const connected = params.get("plugin_connected");
    if (!error && !connected) return;
    if (error) toast.error(error);
    else if (connected) toast.success((SERVICE_NAMES[connected] ?? "Account") + " connected.");
    params.delete("plugin_error");
    params.delete("plugin_connected");
    window.history.replaceState(window.history.state, "", window.location.pathname + (params.size ? "?" + params.toString() : ""));
  }, []);

  const accountsOf = (provider: string) => connections.filter((item) => item.provider === provider && (item.status === "connected" || item.status === "needs_reauth"));
  const statusOf = (provider: string): ServiceStatus => {
    if (query.isLoading || !user) return "loading";
    if (query.isError) return "unknown";
    const accounts = accountsOf(provider);
    if (accounts.some((item) => item.status === "connected")) return "connected";
    return accounts.length ? "reconnect" : "off";
  };
  const toggle = (service: string) => { setOpenService(openService === service ? null : service); setTokenFor(null); setPermissionsFor(null); };
  const closeService = () => { setOpenService(null); setTokenFor(null); };
  const openToken = (provider: OAuthProvider) => { setOpenService(provider); setTokenFor(provider); setPermissionsFor(null); };

  const disconnect = async (connection: PluginConnection) => {
    const name = SERVICE_NAMES[connection.provider] ?? connection.provider;
    const description = connection.provider === "instabox"
      ? "Running agent machines are deleted first. Save your work before you continue."
      : "Projects linked through this account stop syncing with " + name + ". Nothing is deleted there.";
    if (await confirmDialog({ title: "Disconnect " + name + "?", description, action: "Disconnect", danger: true })) revokeMutation.mutate(connection.id);
  };

  const pluginRow = ({ id, detail, token }: { id: OAuthProvider; detail: string; token?: TokenProvider }) => {
    const accounts = accountsOf(id);
    const status = statusOf(id);
    const open = openService === id;
    const showToken = open && tokenFor === id && token;
    const first = accounts[0];
    const label = (text: string) => redirecting === id ? "Opening" : text;
    const reconnect = () => accounts.every(usesToken) && token ? openToken(id) : void connect(id);
    const account = first && (accounts.length > 1 ? accounts.length + " accounts" : first.provider_username || first.display_name);
    return (
      <ServiceRow key={id} service={id} name={SERVICE_NAMES[id] ?? id} status={status} open={open}
        detail={<>
          <p>{account || detail}</p>
          {status === "off" && token && !showToken && <button type="button" onClick={() => openToken(id)} className={cn("rounded text-left text-[#93C5FD] underline-offset-2 hover:underline", studioFocus)}>Use an access token instead</button>}
        </>}
        action={status === "loading" ? undefined
          : status === "connected" ? <ManageButton open={open} onClick={() => toggle(id)}/>
          : status === "reconnect" ? <><StudioButton disabled={Boolean(redirecting)} onClick={reconnect}>{label("Reconnect")}</StudioButton><ManageButton open={open} onClick={() => toggle(id)}/></>
          : <StudioButton disabled={Boolean(redirecting)} onClick={() => void connect(id)} aria-label={"Connect " + SERVICE_NAMES[id]}>{label("Connect")}</StudioButton>}>
        {showToken ? <PluginAccessTokenSettings key={token} provider={token} onDone={closeService} onCancel={() => { setTokenFor(null); if (!accounts.length) setOpenService(null); }}/> : accounts.length ? <>
          <ul className="space-y-3">
            {accounts.map((connection) => {
              const actions = catalog.find((item) => item.provider === id)?.actions ?? [];
              const savedActions = permissions.find((item) => item.connection_id === connection.id && !item.project_id)?.actions ?? [];
              const editing = permissionsFor === connection.id;
              return (
                <li key={connection.id} className="[&+li]:border-t [&+li]:border-[#1E293B] [&+li]:pt-3">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                    {connection.provider_avatar_url && <img src={connection.provider_avatar_url} alt="" referrerPolicy="no-referrer" className="h-7 w-7 rounded-full object-cover"/>}
                    <div className="min-w-0 flex-1 basis-40">
                      <p className="truncate text-xs font-medium text-[#F1F5F9]">{connection.display_name}</p>
                      <p className="text-[11px] leading-4 text-[#94A3B8]">{connection.status === "needs_reauth" ? <span className="text-[#FCD34D]">Access expired</span> : usesToken(connection) ? "Access token" : "Signed in"}{connection.connected_at && " since " + new Date(connection.connected_at).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}</p>
                    </div>
                    <div className="flex gap-1.5">
                      {actions.length > 0 && connection.status === "connected" && <StudioButton className="px-2.5" aria-expanded={editing} onClick={() => setPermissionsFor(editing ? null : connection.id)}>Permissions</StudioButton>}
                      <StudioButton tone="danger" className="px-2.5" disabled={revokeMutation.isPending} onClick={() => void disconnect(connection)}>{revokeMutation.isPending && revokeMutation.variables === connection.id ? "Disconnecting" : "Disconnect"}</StudioButton>
                    </div>
                  </div>
                  {editing && <PermissionEditor provider={id} actions={actions} savedActions={savedActions} saving={saveMutation.isPending} onSave={(next) => saveMutation.mutate({ connectionId: connection.id, actions: next })}/>}
                </li>
              );
            })}
          </ul>
          <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 border-t border-[#1E293B] pt-2.5 text-xs">
            <button type="button" disabled={Boolean(redirecting)} onClick={() => void connect(id)} className={cn("rounded py-1 text-[#93C5FD] hover:underline disabled:opacity-50", studioFocus)}>{label(id === "instabox" ? "Sign in again" : "Sign in again or add an account")}</button>
            {token && <button type="button" onClick={() => openToken(id)} className={cn("rounded py-1 text-[#93C5FD] hover:underline", studioFocus)}>Add with a token</button>}
          </div>
        </> : null}
      </ServiceRow>
    );
  };

  const upstashStatus: ServiceStatus = runtimes.isLoading || !user ? "loading" : runtimes.isError ? "unknown" : runtimes.data?.upstash ? "connected" : "off";
  const daytonaStatus: ServiceStatus = runtimes.isLoading || !user ? "loading" : runtimes.isError ? "unknown" : runtimes.data?.daytona ? "ready" : "unavailable";
  const aiStatus: ServiceStatus = ai.isLoading || !user ? "loading" : ai.isError ? "unknown" : ai.data ? "connected" : "off";
  const failed = query.isError || runtimes.isError || ai.isError;

  return (
    <div className="space-y-5 text-[#E2E8F0]">
      <p className="text-xs leading-5 text-[#94A3B8]">Not sure how to connect something? <a href="/devstudio/connections" target="_blank" rel="noreferrer" className={cn("rounded text-[#93C5FD] underline underline-offset-2", studioFocus)}>Read the setup guide</a></p>
      {failed && <div role="alert" className="flex items-center justify-between gap-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs leading-5 text-rose-200">
        <span>Some connections could not be checked.</span>
        <StudioButton className="h-7" icon={<RotateCcw size={12}/>} onClick={() => { void query.refetch(); void runtimes.refetch(); void ai.refetch(); }}>Try again</StudioButton>
      </div>}

      <ServiceGroup title="Agent machine">
        {pluginRow({ id: "instabox", detail: "Your own machine. Deleted when you end the session." })}
        <ServiceRow service="upstash" name="Upstash Box" status={upstashStatus} open={openService === "upstash"}
          detail="Pauses when you end the session and keeps its workspace."
          action={upstashStatus === "loading" ? undefined : upstashStatus === "connected"
            ? <StudioButton tone="danger" disabled={upstashMutation.isPending} onClick={async () => {
                if (await confirmDialog({ title: "Remove the Upstash key?", description: "The agent can no longer open your boxes. Existing boxes stay in your Upstash account.", action: "Remove key", danger: true })) upstashMutation.mutate();
              }}>{upstashMutation.isPending ? "Removing" : "Remove key"}</StudioButton>
            : <StudioButton aria-label="Add Upstash API key" aria-expanded={openService === "upstash"} onClick={() => toggle("upstash")}>Add key</StudioButton>}>
          {upstashStatus !== "connected" && <UpstashKeyForm onCancel={closeService} onSaved={() => { closeService(); void refreshRuntimes(); }}/>}
        </ServiceRow>
        <ServiceRow service="daytona" name="Daytona" status={daytonaStatus} detail="Shared by ExpertsTeam. Nothing to connect."/>
      </ServiceGroup>

      {GROUPS.map((group) => (
        <ServiceGroup key={group.title} title={group.title}>
          {group.services.map(pluginRow)}
          {group.title === "Database" && <li className="px-3.5 py-2.5 text-xs leading-5 text-[#94A3B8]">Only have a project URL and key? <a href="/connections" className={cn("rounded text-[#93C5FD] underline underline-offset-2", studioFocus)}>Add them here</a></li>}
        </ServiceGroup>
      ))}

      <ServiceGroup title="AI model">
        <ServiceRow service="ai" name="Your own AI key" status={aiStatus} open={openService === "ai"}
          detail={ai.data ? aiProviderLabel(ai.data.provider) + ", " + ai.data.model : "Optional. ExpertsTeam AI is used without one."}
          action={aiStatus === "loading" ? undefined : aiStatus === "connected"
            ? <ManageButton open={openService === "ai"} onClick={() => toggle("ai")}/>
            : <StudioButton aria-label="Add your own AI key" aria-expanded={openService === "ai"} onClick={() => toggle("ai")}>Add key</StudioButton>}>
          <AiProviderSettings onCancel={closeService}/>
        </ServiceRow>
      </ServiceGroup>

      <section>
        <button type="button" aria-expanded={showActivity} onClick={() => setShowActivity(!showActivity)} className={cn("flex w-full items-center justify-between rounded-lg py-1 text-xs font-medium text-[#94A3B8] hover:text-white", studioFocus)}>
          Recent activity <ChevronDown size={13} className={cn("transition-transform motion-reduce:transition-none", showActivity && "rotate-180")}/>
        </button>
        {showActivity && (query.isLoading ? <p className="py-3 text-xs text-[#94A3B8]">Loading activity</p>
          : query.isError ? <p className="py-3 text-xs text-[#94A3B8]">Activity could not be loaded.</p>
          : audit.length === 0 ? <p className="py-3 text-xs text-[#94A3B8]">Nothing yet. Actions the agent takes in your accounts appear here.</p>
          : <ul className="mt-2 divide-y divide-[#1E293B] rounded-xl border border-[#1E293B] bg-[#111827]/60">
              {audit.map((entry) => (
                <li key={entry.id} className="flex items-start justify-between gap-3 px-3.5 py-2.5 text-xs">
                  <div className="min-w-0"><p className="font-medium text-[#E2E8F0]">{ACTION_LABELS[entry.action] ?? entry.action}</p><p className="break-words text-[11px] leading-4 text-[#94A3B8]">{SERVICE_NAMES[entry.provider] ?? entry.provider}{entry.resource ? ", " + entry.resource : ""}</p></div>
                  <div className="shrink-0 text-right text-[11px] leading-4"><p className={entry.success ? "text-emerald-300" : "text-rose-300"}>{entry.success ? "Done" : "Failed"}</p><p className="text-[#94A3B8]">{new Date(entry.created_at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</p></div>
                </li>
              ))}
            </ul>)}
      </section>

      <p className="text-[11px] leading-5 text-[#94A3B8]">Keys are checked on the server and stored encrypted.</p>
    </div>
  );
}
