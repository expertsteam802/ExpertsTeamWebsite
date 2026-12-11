import { useInfiniteQuery } from "@tanstack/react-query";
import { Activity, RefreshCw, LoaderCircle, History } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { supabase } from "@/integrations/supabase/client";

const PAGE_SIZE = 50;

type ActivityCursor = { created_at: string; id: string } | null;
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
    ai_chat_message_sent: "sent an ExpertAI message",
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

function activityCategory(action: string) {
  if (action.startsWith("project_") || action.startsWith("agent_run_") || action.startsWith("deployment_") || action.includes("checkpoint")) return "Build & projects";
  if (action.startsWith("auth_") || action.includes("sign_in") || action.includes("profile_")) return "Account";
  if (action.includes("repository") || action.includes("integration") || action.includes("custom_domain")) return "Connections";
  if (action.includes("message") || action.includes("comment") || action.includes("community") || action.includes("reaction")) return "Community & messages";
  if (action.includes("upload") || action.includes("video")) return "Media & uploads";
  if (action.includes("request") || action.includes("subscription")) return "Requests";
  return "Platform";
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

type PlatformActivityArgs = {
  p_before: string | null;
  p_before_id: string | null;
  p_limit: number;
};

async function listPlatformActivity(args: PlatformActivityArgs, userId?: string | null) {
  // Keep rpc invoked as a SupabaseClient method. Detaching it loses the method binding.
  const result = userId\n    ? await supabase.rpc("creator_list_member_activity" as never, { p_user_id: userId, ...args } as never)\n    : await supabase.rpc("admin_list_platform_activity" as never, args as never);\n  return result as unknown as {
    data: ActivityRow[] | null;
    error: { message: string } | null;
  };
}

export function PlatformActivityPanel({ userId }: { userId?: string | null } = {}) {
  const activity = useInfiniteQuery({
    queryKey: ["admin", "platform-activity", userId ?? "all"],
    initialPageParam: null as ActivityCursor,
    queryFn: async ({ pageParam }) => {
      const { data, error } = await listPlatformActivity({
        p_before: pageParam?.created_at ?? null,
        p_before_id: pageParam?.id ?? null,
        p_limit: PAGE_SIZE,
      });
      if (error) throw error;
      return (data ?? []) as ActivityRow[];
    },
    getNextPageParam: (lastPage): ActivityCursor | undefined => {
      if (lastPage.length < PAGE_SIZE) return undefined;
      const last = lastPage[lastPage.length - 1];
      return last ? { created_at: last.created_at, id: last.id } : undefined;
    },
    staleTime: 30_000,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  const allRows = activity.data?.pages.flatMap((page) => page) ?? [];
  const rows = userId ? allRows.filter((event) => event.user_id === userId) : allRows;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-semibold">Platform activity</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Classified events across ExpertAI Studio, projects, deployments, GitHub, uploads, messaging and community.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void activity.refetch()} disabled={activity.isFetching}>
          {activity.isFetching ? <LoaderCircle className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
          Refresh
        </Button>
      </div>

      <Card className="divide-y divide-border p-0">
        {activity.isError ? (
          <div className="space-y-2 p-5 text-sm text-destructive"><p>Could not load platform activity.</p><p className="break-words text-xs text-muted-foreground">{activity.error instanceof Error ? activity.error.message : "The activity request failed. Refresh and try again."}</p></div>
        ) : activity.isLoading ? (
          <div className="flex items-center gap-2 p-5 text-sm text-muted-foreground"><LoaderCircle className="h-4 w-4 animate-spin" /> Loading recent activity…</div>
        ) : rows.length ? rows.map((event) => {
          const actor = event.display_name || event.username || ("User " + event.user_id.slice(0, 8));
          const details = metadataSummary(event.metadata);
          return (
            <div key={event.id} className="flex items-start gap-3 px-4 py-3">
              <div className="mt-0.5 rounded-lg bg-primary/10 p-2 text-primary"><Activity className="h-4 w-4" /></div>
              <div className="min-w-0 flex-1">
                <p className="text-sm"><span className="font-semibold">{actor}</span>{" "}{describeAction(event.action)}</p>
                {event.entity_name && <p className="mt-0.5 truncate text-xs font-medium text-foreground/80">{event.entity_name}</p>}
                {details && <p className="mt-0.5 truncate text-xs text-muted-foreground">{details}</p>}
                <p className="mt-1 text-[11px] text-muted-foreground">{activityCategory(event.action)} · {new Date(event.created_at).toLocaleString()} · {event.entity_type.replaceAll("_", " ")}</p>
              </div>
            </div>
          );
        }) : (
          <div className="flex flex-col items-center gap-2 px-5 py-10 text-center text-sm text-muted-foreground">
            <History className="h-6 w-6" />
            No platform activity has been recorded yet. New actions will appear here.
          </div>
        )}
      </Card>

      {activity.hasNextPage && (
        <div className="flex justify-center">
          <Button variant="outline" onClick={() => void activity.fetchNextPage()} disabled={activity.isFetchingNextPage}>
            {activity.isFetchingNextPage && <LoaderCircle className="mr-2 h-4 w-4 animate-spin" />}
            Load older activity
          </Button>
        </div>
      )}
      <p className="text-xs text-muted-foreground">Showing {rows.length} {userId ? "events in this member’s complete activity history" : "platform events"}. Each page loads 50 records; older history is fetched from the server.</p>
    </div>
  );
}
