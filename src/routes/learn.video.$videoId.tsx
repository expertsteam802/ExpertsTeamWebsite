import { createFileRoute, redirect } from "@tanstack/react-router";

// Keep old shared lesson URLs working, but move every visitor to the standalone player route.
export const Route = createFileRoute("/learn/video/$videoId")({
  beforeLoad: ({ params }) => {
    throw redirect({
      to: "/videoplayer/$videoId",
      params: { videoId: params.videoId },
      replace: true,
    });
  },
});
