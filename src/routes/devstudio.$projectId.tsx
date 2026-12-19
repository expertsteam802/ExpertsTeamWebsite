import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/devstudio/$projectId")({
  beforeLoad: ({ params }) => { throw redirect({ to: "/studio/$projectId", params: { projectId: params.projectId }, replace: true }); },
  component: () => null,
});
