import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Activity, AlertTriangle, ArrowUpRight, Boxes, Cloud, Code2, Coins, Cpu, FileUp, Globe2, MessageSquare, Users } from "lucide-react";

import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";

type Overview = {
  members_total: number; members_24h: number; members_7d: number;
  projects_total: number; projects_24h: number; projects_published: number;
  active_members_24h: number; activity_24h: number; builds_24h: number;
  build_failures_24h: number; deployments_total: number; deployments_24h: number;
  deployments_failed: number; domains_total: number; domains_pending: number;
  community_posts: number; community_comments: number; uploads: number; videos: number;
  pending_project_requests: number; pending_software_requests: number;
  pending_subscription_requests: number; cloud_connections: number; plugin_connections: number;
  checked_at: string;
};

function Metric({ label, value, hint, icon: Icon }: { label: string; value: number; hint?: string; icon: typeof Users }) {
  return <Card className="space-y-2 p-4">
    <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground"><span>{label}</span><Icon className="h-4 w-4" /></div>
    <p className="text-2xl font-semibold tabular-nums">{Number(value ?? 0).toLocaleString()}</p>
    {hint && <p className="text-[11px] text-muted-foreground">{hint}</p>}
  </Card>;
}

export function CreatorPlatformOverview() {
  const overview = useQuery({
    queryKey: ["creator", "platform-overview"],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("creator_get_platform_overview" as never, {} as never) as unknown as { data: Overview | null; error: { message: string } | null };
      if (error) throw error;
      if (!data) throw new Error("Platform overview returned no data.");
      return data;
    },
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });
  const studio = useQuery({
    queryKey: ["creator", "studio-platform-usage"],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_studio_platform_usage");
      if (error) throw error;
      return data as unknown as { machine_minutes_used: number; machine_minutes_cap: number; credits_used_today: number; members_active_today: number; paid_members: number };
    },
    staleTime: 30_000,
  }).data;
  const data = overview.data;
  if (overview.isError) return <Card className="p-5 text-sm text-destructive">Could not load platform overview: {overview.error.message}</Card>;
  if (!data) return <Card className="p-5 text-sm text-muted-foreground">Loading live platform metrics…</Card>;
  const pending = data.pending_project_requests + data.pending_software_requests + data.pending_subscription_requests;
  return <div className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 className="text-xl font-semibold">Platform overview</h2><p className="text-sm text-muted-foreground">Live operational totals with rolling 24-hour activity.</p></div>
      <p className="text-xs text-muted-foreground">Updated {new Date(data.checked_at).toLocaleTimeString()}</p>
    </div>
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <Metric label="Total members" value={data.members_total} hint={`+${data.members_24h} today · +${data.members_7d} this week`} icon={Users}/>
      <Metric label="Active members · 24h" value={data.active_members_24h} hint={`${data.activity_24h} recorded actions`} icon={Activity}/>
      <Metric label="Projects" value={data.projects_total} hint={`+${data.projects_24h} today · ${data.projects_published} published`} icon={Boxes}/>
      <Metric label="Builds · 24h" value={data.builds_24h} hint={`${data.build_failures_24h} failed builds`} icon={Code2}/>
      <Metric label="Deployments" value={data.deployments_total} hint={`+${data.deployments_24h} today · ${data.deployments_failed} failed overall`} icon={Cloud}/>
      <Metric label="Custom domains" value={data.domains_total} hint={`${data.domains_pending} awaiting verification`} icon={Globe2}/>
      <Metric label="Community" value={data.community_posts} hint={`${data.community_comments} comments`} icon={MessageSquare}/>
      <Metric label="Media library" value={data.uploads + data.videos} hint={`${data.uploads} uploads · ${data.videos} videos`} icon={FileUp}/>
      {studio && <Metric label="Shared machine hours this month" value={Math.round(studio.machine_minutes_used / 6) / 10} hint={`of ${Math.round(studio.machine_minutes_cap / 60)} h allowed for everyone together`} icon={Cpu}/>}
      {studio && <Metric label="Daily credits used today" value={studio.credits_used_today} hint={`${studio.members_active_today} members building · ${studio.paid_members} on a paid plan`} icon={Coins}/>}
    </div>
    <div className="grid gap-3 lg:grid-cols-2">
      <Card className="space-y-3 p-5">
        <div className="flex items-center gap-2 font-semibold"><AlertTriangle className="h-4 w-4 text-amber-500"/> Attention required</div>
        <div className="grid grid-cols-2 gap-3 text-sm">
          <div><p className="text-2xl font-semibold tabular-nums">{pending}</p><p className="text-xs text-muted-foreground">Pending requests</p></div>
          <div><p className="text-2xl font-semibold tabular-nums">{data.domains_pending}</p><p className="text-xs text-muted-foreground">Domains to verify</p></div>
          <div><p className="text-2xl font-semibold tabular-nums">{data.build_failures_24h}</p><p className="text-xs text-muted-foreground">Failed builds · 24h</p></div>
          <div><p className="text-2xl font-semibold tabular-nums">{data.deployments_failed}</p><p className="text-xs text-muted-foreground">Failed deployments</p></div>
        </div>
        <Link to="/admin"><Button variant="outline" size="sm">Open administration <ArrowUpRight className="ml-2 h-3.5 w-3.5"/></Button></Link>
      </Card>
      <Card className="space-y-3 p-5">
        <div className="flex items-center gap-2 font-semibold"><Activity className="h-4 w-4"/> Connected ecosystem</div>
        <div className="grid grid-cols-2 gap-3 text-sm">
          <div><p className="text-2xl font-semibold tabular-nums">{data.cloud_connections}</p><p className="text-xs text-muted-foreground">Cloud connections</p></div>
          <div><p className="text-2xl font-semibold tabular-nums">{data.plugin_connections}</p><p className="text-xs text-muted-foreground">Plugin connections</p></div>
          <div><p className="text-2xl font-semibold tabular-nums">{data.videos}</p><p className="text-xs text-muted-foreground">Published videos</p></div>
          <div><p className="text-2xl font-semibold tabular-nums">{data.projects_published}</p><p className="text-xs text-muted-foreground">Published projects</p></div>
        </div>
        <p className="text-xs text-muted-foreground">Connection totals count stored connections; they do not imply that each provider is currently healthy.</p>
      </Card>
    </div>
  </div>;
}

type Run = { id: string; project_id: string; user_id: string; run_type: string; status: string; exit_code: number | null; summary: string | null; started_at: string | null; created_at: string };
type Deployment = { id: string; project_id: string; user_id: string; slug: string | null; environment: string | null; deployment_url: string | null; status: string; created_at: string };
type Domain = { id: string; project_id: string; user_id: string; domain: string; status: string; ssl_ready: boolean; created_at: string };
type Checkpoint = { id: string; project_id: string; user_id: string; name: string; created_at: string; is_bookmarked: boolean };

export function CreatorOperationsPanel() {
  const operations = useQuery({
    queryKey: ["creator", "operations"],
    queryFn: async () => {
      const [runs, deployments, domains, checkpoints] = await Promise.all([
        supabase.from("agent_project_runs").select("id,project_id,user_id,run_type,status,exit_code,summary,started_at,created_at").order("created_at", { ascending: false }).limit(12),
        supabase.from("agent_project_deployments").select("id,project_id,user_id,slug,environment,deployment_url,status,created_at").order("created_at", { ascending: false }).limit(12),
        supabase.from("agent_project_domains").select("id,project_id,user_id,domain,status,ssl_ready,created_at").order("created_at", { ascending: false }).limit(12),
        supabase.from("agent_project_checkpoints").select("id,project_id,user_id,name,created_at,is_bookmarked").order("created_at", { ascending: false }).limit(8),
      ]);
      for (const result of [runs, deployments, domains, checkpoints]) if (result.error) throw result.error;
      return {
        runs: (runs.data ?? []) as Run[], deployments: (deployments.data ?? []) as Deployment[],
        domains: (domains.data ?? []) as Domain[], checkpoints: (checkpoints.data ?? []) as Checkpoint[],
      };
    },
  });
  if (operations.isError) return <Card className="p-5 text-sm text-destructive">Could not load operational records: {operations.error.message}</Card>;
  if (!operations.data) return <Card className="p-5 text-sm text-muted-foreground">Loading builds, deployments, domains and checkpoints…</Card>;
  const { runs, deployments, domains, checkpoints } = operations.data;
  const projectLink = (id: string) => "/studio/" + id;
  const heading = "text-sm font-semibold";
  const meta = "text-xs text-muted-foreground";
  return <div className="grid gap-4 xl:grid-cols-2">
    <Card className="p-4">
      <div className="mb-3 flex items-center justify-between"><h3 className={heading}>Recent build & agent runs</h3><span className={meta}>{runs.length} latest</span></div>
      <div className="space-y-3">{runs.map((run) => <div key={run.id} className="flex items-start justify-between gap-3 border-t border-border pt-3">
        <div className="min-w-0"><p className="truncate text-sm font-medium">{run.run_type.replaceAll("_"," ")} · {run.summary || run.status}</p><p className={meta}>Owner {run.user_id.slice(0,8)} · {new Date(run.created_at).toLocaleString()}</p></div>
        <div className="flex shrink-0 flex-col items-end gap-1"><span className="rounded-full border px-2 py-1 text-[10px]">{run.status}</span><a className="text-xs text-primary hover:underline" href={projectLink(run.project_id)}>Open project</a></div>
      </div>)}{!runs.length && <p className={meta}>No recorded runs.</p>}</div>
    </Card>
    <Card className="p-4">
      <div className="mb-3 flex items-center justify-between"><h3 className={heading}>Deployment activity</h3><span className={meta}>{deployments.length} latest</span></div>
      <div className="space-y-3">{deployments.map((item) => <div key={item.id} className="flex items-start justify-between gap-3 border-t border-border pt-3">
        <div className="min-w-0"><p className="truncate text-sm font-medium">{item.slug || item.environment || "Deployment"}</p><p className={meta}>Owner {item.user_id.slice(0,8)} · {new Date(item.created_at).toLocaleString()}</p>{item.deployment_url && <a className="text-xs text-primary hover:underline" href={item.deployment_url} target="_blank" rel="noreferrer">Visit deployment</a>}</div>
        <div className="flex shrink-0 flex-col items-end gap-1"><span className="rounded-full border px-2 py-1 text-[10px]">{item.status}</span><a className="text-xs text-primary hover:underline" href={projectLink(item.project_id)}>Workspace</a></div>
      </div>)}{!deployments.length && <p className={meta}>No deployment history.</p>}</div>
    </Card>
    <Card className="p-4">
      <div className="mb-3 flex items-center justify-between"><h3 className={heading}>Custom domains & SSL</h3><span className={meta}>{domains.length} latest</span></div>
      <div className="space-y-3">{domains.map((item) => <div key={item.id} className="flex items-center justify-between gap-3 border-t border-border pt-3">
        <div className="min-w-0"><p className="truncate text-sm font-medium">{item.domain}</p><p className={meta}>Owner {item.user_id.slice(0,8)} · SSL {item.ssl_ready ? "ready" : "pending"}</p></div>
        <div className="flex shrink-0 flex-col items-end gap-1"><span className="rounded-full border px-2 py-1 text-[10px]">{item.status}</span><a className="text-xs text-primary hover:underline" href={projectLink(item.project_id)}>Workspace</a></div>
      </div>)}{!domains.length && <p className={meta}>No custom domains.</p>}</div>
    </Card>
    <Card className="p-4">
      <div className="mb-3 flex items-center justify-between"><h3 className={heading}>Project checkpoints</h3><span className={meta}>{checkpoints.length} latest</span></div>
      <div className="space-y-3">{checkpoints.map((item) => <div key={item.id} className="flex items-center justify-between gap-3 border-t border-border pt-3">
        <div className="min-w-0"><p className="truncate text-sm font-medium">{item.name}</p><p className={meta}>Owner {item.user_id.slice(0,8)} · {new Date(item.created_at).toLocaleString()}</p></div>
        <a className="shrink-0 text-xs text-primary hover:underline" href={projectLink(item.project_id)}>Open project</a>
      </div>)}{!checkpoints.length && <p className={meta}>No saved checkpoints.</p>}</div>
    </Card>
  </div>;
}
