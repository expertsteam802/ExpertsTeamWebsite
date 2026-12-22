import { appUrl } from "@/lib/app-url";
import { useEffect } from "react";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/learn/video/$videoId")({
  head: ({ params }) => ({
    meta: [{ title: "Opening video player | ExpertsTeam" }],
    links: [{ rel: "canonical", href: appUrl(`/videoplayer/${params.videoId}`) }],
  }),
  component: LegacyLearningVideoRedirect,
});

function LegacyLearningVideoRedirect() {
  const { videoId } = Route.useParams();
  useEffect(() => {
    window.location.replace("/videoplayer/" + encodeURIComponent(videoId));
  }, [videoId]);

  return (
    <main className="grid min-h-[60vh] place-items-center px-4 text-sm text-muted-foreground">
      Opening the standalone video player…
    </main>
  );
}
