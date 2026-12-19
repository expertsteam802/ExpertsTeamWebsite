import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/agent/$projectName")({
  beforeLoad: ({ params }) => { throw redirect({ to: "/devstudio/$projectId", params: { projectId: params.projectName }, replace: true }); },
  component: () => null,
});
