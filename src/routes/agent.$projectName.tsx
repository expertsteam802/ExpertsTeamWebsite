import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { AgentStudioWorkspace } from "@/components/agent-studio-workspace";
import { useAuth } from "@/hooks/use-auth";
import { supabase } from "@/integrations/supabase/client";
import { projectSlug } from "@/lib/agent-project-slug";

export const Route = createFileRoute("/agent/$projectName")({
  head: () => ({ meta: [{ name: "robots", content: "noindex, nofollow" }, { title: "ExpertsTeam — Agent Studio" }, { name: "description", content: "Private project workspace in ExpertsTeam Agent Studio." }] }),
  component: AgentProjectPage,
});

function AgentProjectPage() {
  const { projectName } = Route.useParams();
  const { user, loading, isCreator } = useAuth();

  // Client-side navigation from a non-Studio page keeps that page's response
  // headers. Reload once so Vercel serves this workspace document with COOP/COEP.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const reloadKey = "experts-agent-isolation-reload:" + window.location.pathname;
    try {
      if (window.crossOriginIsolated) {
        window.sessionStorage.removeItem(reloadKey);
        return;
      }
      if (window.sessionStorage.getItem(reloadKey) === "1") return;
      window.sessionStorage.setItem(reloadKey, "1");
      window.location.replace(window.location.href);
    } catch (error) {
      console.warn("[Agent Studio] Could not verify one-time isolation navigation:", error);
    }
  }, [projectName]);

  const projects = useQuery({
    queryKey: ["agent-project-route", user?.id, isCreator, projectName], enabled: Boolean(user),
    queryFn: async () => {
      if (!user) return [];
      const projectIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
      const query = supabase.from("agent_projects").select("id,user_id,name");
      if (!isCreator) query.eq("user_id", user.id);
      if (projectIdPattern.test(projectName)) {
        const { data, error } = await query.eq("id", projectName).maybeSingle();
        if (error) throw error;
        return data ? [data] : [];
      }
      // Legacy human-readable slugs need the project-name collision check.
      const { data, error } = await query.order("updated_at", { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });
  const project = projects.data?.find((item) => item.id === projectName || projectSlug(item, projects.data ?? []) === projectName);
  if (loading) return <main className="grid h-screen place-items-center bg-[#070B14] text-sm text-[#94A3B8]">Restoring your session…</main>;
  if (!user) return <main className="grid h-screen place-items-center bg-[#070B14] text-[#CBD5E1]"><a href="/auth" className="underline">Sign in to open this project</a></main>;
  if (projects.isLoading) return <main className="grid h-screen place-items-center bg-[#070B14] text-sm text-[#94A3B8]">Finding your project…</main>;
  if (projects.isError) return <main className="grid h-screen place-items-center bg-[#070B14] text-sm text-rose-300">Could not load your projects. Please refresh and try again.</main>;
  if (!project) return <main className="grid h-screen place-items-center bg-[#070B14] px-6 text-center text-sm text-[#CBD5E1]"><div><p>Project not found.</p><a href="/ai" className="mt-3 inline-block text-cyan-300 underline">Back to Agent Studio</a></div></main>;
  return <AgentStudioWorkspace key={project.id} projectId={project.id} />;
}
