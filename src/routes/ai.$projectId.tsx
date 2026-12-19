import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/ai/$projectId")({
  beforeLoad: ({ params }) => {
    throw redirect({ to: "/devstudio/$projectId", params: { projectId: params.projectId } });
  },
  component: () => null,
});
