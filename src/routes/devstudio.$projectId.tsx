import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/devstudio/$projectId")({
  head: () => ({ meta: [{ name: "robots", content: "noindex, nofollow" }, { title: "ExpertsTeam — DevStudio" }] }),
  beforeLoad: ({ params }) => { throw redirect({ to: "/agent/$projectName", params: { projectName: params.projectId } }); },
  component: () => null,
});
