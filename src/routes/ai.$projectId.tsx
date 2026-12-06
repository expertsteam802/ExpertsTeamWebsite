import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/ai/$projectId")({
  head: () => ({
    meta: [
      { name: "robots", content: "noindex, nofollow" },
      { title: "ExpertsTeam — Agent Studio" },
    ],
  }),
  beforeLoad: ({ params }) => {
    throw redirect({
      to: "/agent/$projectName",
      params: { projectName: params.projectId },
    });
  },
  component: () => null,
});
