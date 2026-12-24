import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { ArrowUpRight, Activity, Crown, FolderKanban, History, RefreshCw, ShieldCheck, Sparkles, Users, Wifi, LayoutDashboard, Server, Plug } from "lucide-react";

import { PageShell } from "@/components/layout/page-shell";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAuth } from "@/hooks/use-auth";
import { PlatformActivityPanel } from "@/components/platform-activity-panel";
import { CreatorOperationsPanel, CreatorPlatformOverview } from "@/components/creator-control-room-panels";
import { IntegrationAccessPanel } from "@/components/integration-access-panel";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/_authenticated/creator")({
  head: () => ({
    meta: [
      { name: "robots", content: "noindex, nofollow" },
      { title: "Creator control room — ExpertsTeam" },
      { name: "description", content: "Private real-time creator control room for ExpertsTeam." },
    ],
  }),
  component: CreatorDashboard,
});

type Project = { id: string; user_id: string; name: string | null; framework: string | null; updated_at: string; published: boolean | null };
type Member = { id: string; username: string | null; display_name: string | null; created_at: string };

function CreatorDashboard() {
  const { user, isCreator } = useAuth();
  const queryClient = useQueryClient();
  const authorized = isCreator && user?.email?.toLowerCase() === "expertsteam2011@gmail.com";
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [tab, setTab] = useState("overview");
  const [memberSearch, setMemberSearch] = useState("");
  const [realtimeStatus, setRealtimeStatus] = useState("CONNECTING");

  const workspaces = useQuery({
    queryKey: ["creator-owner-workspaces", user?.id],
    enabled: authorized,
    staleTime: 15_000,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const { data, error } = await supabase.from("agent_projects")
        .select("id,user_id,name,framework,updated_at,published")
        .order("updated_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as Project[];
    },
  });

  const members = useQuery({
    queryKey: ["creator-all-members", user?.id],
    enabled: authorized,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const { data, error } = await supabase.from("profiles")
        .select("id,username,display_name,created_at")
        .order("created_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as Member[];
    },
  });

  useEffect(() => {
    if (!authorized) return;
    const channel = supabase.channel("creator-control-room-live")
      .on("postgres_changes", { event: "*", schema: "public", table: "agent_projects" }, () => {
        void queryClient.invalidateQueries({ queryKey: ["creator-owner-workspaces", user?.id] });
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "platform_activity_events" }, () => {
        void queryClient.invalidateQueries({ queryKey: ["admin", "platform-activity"] });
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "profiles" }, () => {
        void queryClient.invalidateQueries({ queryKey: ["creator-all-members", user?.id] });
        void queryClient.invalidateQueries({ queryKey: ["creator", "platform-overview"] });
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "agent_project_runs" }, () => {
        void queryClient.invalidateQueries({ queryKey: ["creator", "operations"] });
        void queryClient.invalidateQueries({ queryKey: ["creator", "platform-overview"] });
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "agent_project_deployments" }, () => {
        void queryClient.invalidateQueries({ queryKey: ["creator", "operations"] });
        void queryClient.invalidateQueries({ queryKey: ["creator", "platform-overview"] });
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "agent_project_domains" }, () => {
        void queryClient.invalidateQueries({ queryKey: ["creator", "operations"] });
        void queryClient.invalidateQueries({ queryKey: ["creator", "platform-overview"] });
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "agent_project_checkpoints" }, () => {
        void queryClient.invalidateQueries({ queryKey: ["creator", "operations"] });
      })
      .subscribe((status) => setRealtimeStatus(status));
    return () => { void supabase.removeChannel(channel); };
  }, [authorized, queryClient, user?.id]);

  const projectRows = workspaces.data ?? [];
  const memberRows = members.data ?? [];
  const owners = useMemo(() => {
    const known = new Map(memberRows.map((member) => [member.id, member]));
    for (const project of projectRows) {
      if (!known.has(project.user_id)) known.set(project.user_id, {
        id: project.user_id, username: null, display_name: null, created_at: "",
      });
    }
    return [...known.values()];
  }, [memberRows, projectRows]);
  const selectedUser = owners.find((member) => member.id === selectedUserId) ?? null;
  const visibleOwners = useMemo(() => {
    const needle = memberSearch.trim().toLowerCase();
    if (!needle) return owners;
    return owners.filter((member) => [member.display_name, member.username, member.id].some((value) => value?.toLowerCase().includes(needle)));
  }, [owners, memberSearch]);
  const selectedProjects = selectedUserId ? projectRows.filter((project) => project.user_id === selectedUserId) : projectRows;

  if (!authorized) {
    return (
      <PageShell>
        <section className="mx-auto flex max-w-xl flex-col items-center gap-3 px-4 py-24 text-center">
          <ShieldCheck className="h-10 w-10 text-muted-foreground" />
          <h1 className="font-display text-2xl font-semibold">Creator access only</h1>
          <p className="text-sm text-muted-foreground">This owner dashboard is reserved for the verified ExpertsTeam creator account.</p>
          <Link to="/"><Button variant="outline">Return home</Button></Link>
        </section>
      </PageShell>
    );
  }

  return (
    <PageShell>
      <section className="mx-auto max-w-7xl space-y-6 px-4 py-8 sm:px-6">
        <div className="relative overflow-hidden rounded-3xl border border-amber-300/20 bg-gradient-to-br from-slate-950 via-blue-950 to-slate-950 p-7 text-white shadow-2xl sm:p-9">
          <div className="pointer-events-none absolute -right-16 -top-24 h-72 w-72 rounded-full bg-cyan-400/15 blur-3xl" />
          <div className="relative flex flex-wrap items-start justify-between gap-5">
            <div>
              <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-amber-200/25 bg-amber-200/10 px-3 py-1 text-[10px] font-bold uppercase tracking-[.2em] text-amber-100"><Crown className="h-3.5 w-3.5" /> Owner control room</div>
              <h1 className="font-display text-3xl font-bold sm:text-4xl">Creator control room</h1>
              <p className="mt-2 max-w-2xl text-sm leading-6 text-blue-100/75">Classified member activity, direct access to every member's projects, and live platform operations.</p>
            </div>
            <div className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-xs ${realtimeStatus === "SUBSCRIBED" ? "border-emerald-300/20 bg-emerald-300/10 text-emerald-100" : "border-amber-300/20 bg-amber-300/10 text-amber-100"}`}><Wifi className="h-4 w-4" /> {realtimeStatus === "SUBSCRIBED" ? "Realtime live" : realtimeStatus === "CONNECTING" ? "Connecting realtime…" : `Realtime ${realtimeStatus.toLowerCase().replaceAll("_", " ")}`}</div>
          </div>
          <div className="relative mt-6 flex flex-wrap gap-5 border-t border-white/10 pt-4 text-xs text-blue-100/70">
            <span>{owners.length} members indexed</span><span>{projectRows.length} projects</span><span>Signed in as <strong className="text-white">{user?.email}</strong></span>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <Card className="p-4"><div className="flex items-center gap-2 text-xs text-muted-foreground"><Users className="h-4 w-4" /> Members</div><p className="mt-2 text-2xl font-semibold tabular-nums">{owners.length}</p></Card>
          <Card className="p-4"><div className="flex items-center gap-2 text-xs text-muted-foreground"><FolderKanban className="h-4 w-4" /> User projects</div><p className="mt-2 text-2xl font-semibold tabular-nums">{projectRows.length}</p></Card>
          <Card className="p-4"><div className="flex items-center gap-2 text-xs text-muted-foreground"><Activity className="h-4 w-4" /> Control status</div><p className="mt-2 text-sm font-semibold">{realtimeStatus === "SUBSCRIBED" ? "Realtime live" : realtimeStatus.toLowerCase().replaceAll("_", " ")}</p></Card>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><h2 className="text-xl font-semibold">Platform controller</h2><p className="text-sm text-muted-foreground">Select a member to inspect their projects and activity separately.</p></div>
          <Button variant="outline" size="sm" onClick={() => { void workspaces.refetch(); void members.refetch(); }} disabled={workspaces.isFetching || members.isFetching}><RefreshCw className={`mr-2 h-4 w-4 ${workspaces.isFetching || members.isFetching ? "animate-spin" : ""}`} />Refresh data</Button>
        </div>

        <Tabs value={tab} onValueChange={setTab} className="space-y-4">
          <TabsList className="grid h-auto w-full grid-cols-2 gap-1 sm:grid-cols-5">
            <TabsTrigger value="overview" className="gap-2 py-2"><LayoutDashboard className="h-4 w-4" />Overview</TabsTrigger>
            <TabsTrigger value="users" className="gap-2 py-2"><Users className="h-4 w-4" />Members</TabsTrigger>
            <TabsTrigger value="projects" className="gap-2 py-2"><FolderKanban className="h-4 w-4" />Projects</TabsTrigger>
            <TabsTrigger value="operations" className="gap-2 py-2"><Server className="h-4 w-4" />Operations</TabsTrigger>
            <TabsTrigger value="activity" className="gap-2 py-2"><History className="h-4 w-4" />Activity</TabsTrigger>
            <TabsTrigger value="integrations" className="gap-2 py-2"><Plug className="h-4 w-4" />Integrations</TabsTrigger>
          </TabsList>

          <TabsContent value="overview" className="space-y-3">
            <CreatorPlatformOverview />
          </TabsContent>

          <TabsContent value="users" className="space-y-3">
            <Input value={memberSearch} onChange={(event) => setMemberSearch(event.target.value)} placeholder="Search members by name, username or ID…" />
            {members.isError && <Card className="p-4 text-sm text-destructive">Could not load member directory: {members.error.message}</Card>}
            {workspaces.isError && <Card className="p-4 text-sm text-destructive">Could not load projects: {workspaces.error.message}</Card>}
            {(members.isLoading || workspaces.isLoading) ? <Card className="p-5 text-sm text-muted-foreground">Loading members and workspace access…</Card> :
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {visibleOwners.map((member) => {
                  const count = projectRows.filter((project) => project.user_id === member.id).length;
                  const label = member.display_name || member.username || "Member";
                  return <Card key={member.id} className={`flex flex-col gap-3 p-4 ${selectedUserId === member.id ? "border-primary/60 bg-primary/5" : ""}`}>
                    <div className="flex items-start justify-between gap-3"><div className="min-w-0"><h3 className="truncate font-semibold">{label}</h3><p className="mt-1 truncate text-xs text-muted-foreground">@{member.username || "no-username"} · {member.id.slice(0, 8)}…</p></div><span className="rounded-full border px-2 py-1 text-[10px] text-muted-foreground">{count} projects</span></div>
                    {member.created_at && <p className="text-[11px] text-muted-foreground">Joined {new Date(member.created_at).toLocaleDateString()}</p>}
                    <div className="mt-auto flex gap-2"><Button size="sm" className="flex-1" onClick={() => { setSelectedUserId(member.id); setTab("projects"); }}>Open member projects <ArrowUpRight className="ml-1 h-3.5 w-3.5" /></Button><Button size="sm" variant="outline" onClick={() => { setSelectedUserId(member.id); setTab("activity"); }}>Activity</Button></div>
                  </Card>;
                })}
                {!visibleOwners.length && <Card className="col-span-full p-6 text-sm text-muted-foreground">{memberSearch ? "No members match this search." : "No members are visible to the creator account."}</Card>}
              </div>}
          </TabsContent>

          <TabsContent value="projects" className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2"><div><h3 className="font-semibold">{selectedUser ? (selectedUser.display_name || selectedUser.username || "Member") + "'s projects" : "All user projects"}</h3><p className="text-xs text-muted-foreground">Opening a project enters the owner's actual workspace. Edits remain attributed to the project owner.</p></div>{selectedUserId && <Button variant="ghost" size="sm" onClick={() => setSelectedUserId(null)}>Show all members' projects</Button>}</div>
            {workspaces.isLoading ? <Card className="p-5 text-sm text-muted-foreground">Loading projects…</Card> : selectedProjects.length ?
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{selectedProjects.map((project) => <Card key={project.id} className="flex flex-col gap-3 p-4"><div className="flex items-start justify-between gap-3"><div className="min-w-0"><h4 className="truncate font-semibold">{project.name || "Untitled project"}</h4><p className="mt-1 text-xs text-muted-foreground">{project.framework || "Unspecified framework"} · Owner {project.user_id.slice(0, 8)}…</p></div><span className="shrink-0 rounded-full border px-2 py-1 text-[10px] text-muted-foreground">{project.published ? "Published" : "Draft"}</span></div><p className="text-[11px] text-muted-foreground">Updated {new Date(project.updated_at).toLocaleString()}</p><a href={"/studio/" + project.id} className="mt-auto inline-flex h-9 items-center justify-center gap-2 rounded-md bg-primary px-3 text-xs font-semibold text-primary-foreground hover:opacity-90">Open owner workspace <ArrowUpRight className="h-3.5 w-3.5" /></a></Card>)}</div> :
              <Card className="p-6 text-sm text-muted-foreground">No projects found for this selection.</Card>}
          </TabsContent>

          <TabsContent value="operations" className="space-y-4">
            <div><h3 className="font-semibold">Build, deployment & workspace operations</h3><p className="text-xs text-muted-foreground">Live run history, deployment status, custom domains, SSL and saved checkpoints across member projects.</p></div>
            <CreatorOperationsPanel />
          </TabsContent>

          <TabsContent value="activity" className="space-y-4">
            {selectedUser && <Card className="flex flex-wrap items-center justify-between gap-3 p-4"><div><p className="text-sm font-semibold">Activity context: {selectedUser.display_name || selectedUser.username || "Member"}</p><p className="text-xs text-muted-foreground">Member ID {selectedUser.id}</p></div><Button variant="outline" size="sm" onClick={() => setSelectedUserId(null)}>View platform-wide activity</Button></Card>}
            <PlatformActivityPanel userId={selectedUserId} />
          </TabsContent>
          <TabsContent value="integrations" className="space-y-4">
            <IntegrationAccessPanel />
          </TabsContent>
        </Tabs>

        <div className="border-t border-border pt-5"><div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-semibold">Ownership and administration</h2><p className="text-sm text-muted-foreground">Full member and content administration remains available in the admin console.</p></div><Link to="/admin"><Button variant="outline">Open admin dashboard <ArrowUpRight className="ml-2 h-4 w-4" /></Button></Link></div></div>
      </section>
    </PageShell>
  );
}
