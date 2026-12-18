import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Activity, RefreshCw, LoaderCircle, History } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { supabase } from "@/integrations/supabase/client";

const ACTIVITY_LIMIT = 12;
type ActivityCategory = "all" | "studio" | "projects" | "community" | "messages" | "connections" | "account";

function categoryForAction(action: string): Exclude<ActivityCategory, "all"> {
  if (action.startsWith("ai_chat_") || action.startsWith("agent_run_") || action.startsWith("project_checkpoint_")) return "studio";
  if (action.startsWith("community_") || action.startsWith("video_") || action === "file_uploaded") return "community";
  if (action.startsWith("direct_message_") || action.startsWith("workspace_message_")) return "messages";
  if (action.startsWith("integration_") || action.startsWith("repository_")) return "connections";
  if (action.startsWith("auth_") || action.startsWith("subscription_") || action.startsWith("developer_request_")) return "account";
  return "projects";
}

const CATEGORY_LABELS: Array<{ id: ActivityCategory; label: string }> = [
  { id: "all", label: "All activity" },
  { id: "studio", label: "Studio" },
  { id: "projects", label: "Projects" },
  { id: "community", label: "Community" },
  { id: "messages", label: "Messages" },
  { id: "connections", label: "Connections" },
  { id: "account", label: "Account" },
];

type ActivityRow = {
  id: string;
  user_id: string;
  username: string | null;
  display_name: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  entity_name: string | null;
  metadata: Record<string, unknown> | null;
  created_at: string;
};

function describeAction(action: string) {
  const labels: Record<string, string> = {
    project_created: "created a project",
    project_renamed: "renamed a project",
    project_files_saved: "saved project files",
    project_published: "published a project",
    ai_chat_message_sent: "sent an Expert Intelligence message",
    project_checkpoint_saved: "saved a project checkpoint",
    project_checkpoint_deleted: "deleted a project checkpoint",
    custom_domain_added: "added a custom domain",
    custom_domain_removed: "removed a custom domain",
    integration_connected: "connected a hosting or database integration",
    integration_disconnected: "disconnected an integration",
    agent_run_started: "started an agent task",
    repository_connected: "connected a GitHub repository",
    repository_synced: "synced a GitHub repository",
    repository_disconnected: "disconnected a GitHub repository",
    repository_auto_sync_changed: "changed repository auto-sync",
    file_uploaded: "uploaded a file",
    video_published: "published a video",
    community_post_created: "created a community post",
    community_comment_added: "commented in the community",
    community_reaction_added: "reacted to a community post",
    direct_message_sent: "sent a direct message",
    workspace_message_sent: "sent a workspace message",
    developer_request_submitted: "submitted a developer request",
    subscription_request_submitted: "submitted a subscription request",
  };
  if (labels[action]) return labels[action];
  if (action.startsWith("agent_run_")) return "agent task " + action.slice("agent_run_".length).replaceAll("_", " ");
  if (action.startsWith("deployment_")) return "deployment " + action.slice("deployment_".length).replaceAll("_", " ");
  if (action.startsWith("auth_")) return "account " + action.slice("auth_".length).replaceAll("_", " ");
  return action.replaceAll("_", " ");
}

function metadataSummary(metadata: Record<string, unknown> | null) {
  if (!metadata) return "";
  const parts: string[] = [];
  if (typeof metadata.project_name === "string") parts.push("project: " + metadata.project_name);
  if (typeof metadata.run_type === "string") parts.push(metadata.run_type);
  if (typeof metadata.status === "string") parts.push(metadata.status);
  const repo = [metadata.repo_owner, metadata.repo_name].filter((v): v is string => typeof v === "string" && Boolean(v)).join("/");
  if (repo) parts.push(repo);
  if (typeof metadata.branch === "string") parts.push("branch " + metadata.branch);
  if (typeof metadata.category === "string") parts.push(metadata.category);
  if (typeof metadata.file_count === "number") parts.push(metadata.file_count + " files");
  return parts.join(" · ");
}

async function listPlatformActivity(userId?: string | null) {
  // Keep rpc invoked as a SupabaseClient method. Detaching it loses the method binding.
  const result = userId
    ? await supabase.rpc("creator_list_member_activity" as never, {
        p_user_id: userId, p_before: null, p_before_id: null, p_limit: ACTIVITY_LIMIT,
      } as never)
    : await supabase.rpc("admin_list_platform_activity" as never, {
        p_before: null, p_before_id: null, p_limit: ACTIVITY_LIMIT,
      } as never);
  return result as unknown as {
    data: ActivityRow[] | null;
    error: { message: string } | null;
  };
}

export function PlatformActivityPanel({ userId }: { userId?: string | null } = {}) {
  const [category, setCategory] = useState<ActivityCategory>("all");
  const activity = useQuery({
    queryKey: ["admin", "platform-activity", userId ?? "all", ACTIVITY_LIMIT],
    queryFn: async () => {
      const { data, error } = await listPlatformActivity(userId);
      if (error) throw error;
      return (data ?? []).slice(0, ACTIVITY_LIMIT);
    },
    staleTime: 30_000,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  const rows = activity.data ?? [];
  const visibleRows = category === "all" ? rows : rows.filter((event) => categoryForAction(event.action) === category);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-semibold">Recent activity</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {userId ? "Recent actions by this member, grouped by activity type." : "Recent platform actions grouped by Dev Studio, projects, community, messages and connections."}
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void activity.refetch()} disabled={activity.isFetching}>
          {activity.isFetching ? <LoaderCircle className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
          Refresh
        </Button>
      </div>

      <div className="flex gap-1 overflow-x-auto pb-1" role="group" aria-label="Filter activity by category">
        {CATEGORY_LABELS.map((item) => <button key={item.id} type="button" aria-pressed={category === item.id} onClick={() => setCategory(item.id)} className={`shrink-0 rounded-full border px-3 py-1.5 text-xs font-medium transition ${category === item.id ? "border-primary/40 bg-primary/10 text-primary" : "border-border bg-card text-muted-foreground hover:text-foreground"}`}>{item.label}</button>)}
      </div>

      <Card className="divide-y divide-border p-0">
        {activity.isError ? (
          <div className="space-y-2 p-5 text-sm text-destructive"><p>Could not load platform activity.</p><p className="break-words text-xs text-muted-foreground">{activity.error instanceof Error ? activity.error.message : "The activity request failed. Refresh and try again."}</p></div>
        ) : activity.isLoading ? (
          <div className="flex items-center gap-2 p-5 text-sm text-muted-foreground"><LoaderCircle className="h-4 w-4 animate-spin" /> Loading recent activity…</div>
        ) : visibleRows.length ? visibleRows.map((event) => {
          const actor = event.display_name || event.username || ("User " + event.user_id.slice(0, 8));
          const details = metadataSummary(event.metadata);
          return (
            <div key={event.id} className="flex items-start gap-3 px-4 py-3">
              <div className="mt-0.5 rounded-lg bg-primary/10 p-2 text-primary"><Activity className="h-4 w-4" /></div>
              <div className="min-w-0 flex-1">
                <p className="text-sm"><span className="font-semibold">{actor}</span>{" "}{describeAction(event.action)}</p>
                {event.entity_name && <p className="mt-0.5 truncate text-xs font-medium text-foreground/80">{event.entity_name}</p>}
                {details && <p className="mt-0.5 truncate text-xs text-muted-foreground">{details}</p>}
                <p className="mt-1 text-[11px] text-muted-foreground">{new Date(event.created_at).toLocaleString()} · {event.entity_type.replaceAll("_", " ")}</p>
              </div>
            </div>
          );
        }) : (
          <div className="flex flex-col items-center gap-2 px-5 py-10 text-center text-sm text-muted-foreground">
            <History className="h-6 w-6" />
            {rows.length ? "No recent activity in this category." : "No platform activity has been recorded yet. New actions will appear here."}
          </div>
        )}
      </Card>
      <p className="text-xs text-muted-foreground">Showing up to {ACTIVITY_LIMIT} recent {userId ? "member" : "platform"} events · {visibleRows.length} in this category. Refresh to check for newer activity.</p>
    </div>
  );
}
