import { createFileRoute } from "@tanstack/react-router";
import { AgentProjectDashboard } from "@/components/agent-project-dashboard";

export const Route = createFileRoute("/devstudio/")({
  head: () => ({ meta: [{ name: "robots", content: "noindex, nofollow" }, { title: "ExpertsTeam — DevStudio" }, { name: "description", content: "Build and edit projects in ExpertsTeam DevStudio." }] }),
  component: () => <AgentProjectDashboard />,
});
