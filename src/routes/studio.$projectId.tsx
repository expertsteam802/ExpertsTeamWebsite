import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { AgentStudioWorkspace } from "@/components/agent-studio-workspace";
import { useAuth } from "@/hooks/use-auth";
import { supabase } from "@/integrations/supabase/client";
import { projectSlug } from "@/lib/agent-project-slug";

export const Route = createFileRoute("/studio/$projectId")({
  head: () => ({ meta: [{ name: "robots", content: "noindex, nofollow" }, { title: "ExpertsTeam — Studio" }, { name: "description", content: "Private project workspace in ExpertsTeam Studio." }] }),
  component: AgentProjectPage,
});

function AgentProjectPage() {
  const { projectId: projectName } = Route.useParams();
  const { user, loading, isCreator } = useAuth();
  const isProjectId = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(projectName);



  const projects = useQuery({
    queryKey: ["agent-project-route", user?.id, isCreator, projectName],
    enabled: Boolean(user && !isProjectId),
    staleTime: 15_000,
    gcTime: 30 * 60 * 1000,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    queryFn: async () => {
      if (!user) return [];
      const query = supabase.from("agent_projects").select("id,user_id,name");
      if (!isCreator) query.eq("user_id", user.id);
      // Legacy human-readable slugs need the project-name collision check.
      const { data, error } = await query.order("updated_at", { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });
  const project = projects.data?.find((item) => item.id === projectName || projectSlug(item, projects.data ?? []) === projectName);
  if (loading) return <main className="grid h-screen place-items-center bg-[#070B14] text-sm text-[#94A3B8]">Restoring your session…</main>;
  if (!user) return <main className="grid h-screen place-items-center bg-[#070B14] text-[#CBD5E1]"><a href={"/auth?next=" + encodeURIComponent("/studio/" + projectName)} className="underline">Sign in to open this project</a></main>;
  if (isProjectId) return <AgentStudioWorkspace key={projectName} projectId={projectName} />;
  if (projects.isLoading) return <main className="grid h-screen place-items-center bg-[#070B14] text-sm text-[#94A3B8]">Finding your project…</main>;
  if (projects.isError) return <main className="grid h-screen place-items-center bg-[#070B14] text-sm text-rose-300">Could not load your projects. Please refresh and try again.</main>;
  if (!project) return <main className="grid h-screen place-items-center bg-[#070B14] px-6 text-center text-sm text-[#CBD5E1]"><div><p>Project not found.</p><a href="/devstudio" className="mt-3 inline-block text-blue-300 underline">Back to Studio</a></div></main>;
  return <AgentStudioWorkspace key={project.id} projectId={project.id} />;
}
