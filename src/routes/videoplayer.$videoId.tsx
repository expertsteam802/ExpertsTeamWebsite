import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, BookOpen, Loader2 } from "lucide-react";

import { LearningCodePlayground } from "@/components/learning-code-playground";
import { MyLeadContentLocker } from "@/components/mylead-content-locker";
import { VideoPlayerDialog } from "@/components/video-player-dialog";
import { PageShell } from "@/components/layout/page-shell";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/videoplayer/$videoId")({
  head: ({ params }) => ({
    meta: [
      { title: "Video lesson | ExpertsTeam" },
      { name: "description", content: "Watch a programming lesson and practise with the ExpertsTeam interactive code editor and live preview." },
      { name: "robots", content: "index, follow" },
      { property: "og:type", content: "video.other" },
      { property: "og:url", content: `https://expertsteam.giize.com/videoplayer/${params.videoId}` },
    ],
    links: [{ rel: "canonical", href: `https://expertsteam.giize.com/videoplayer/${params.videoId}` }],
  }),
  component: LearningVideoPage,
});

type LessonVideo = {
  id: string;
  title: string;
  description: string | null;
  youtube_id: string;
  category: string;
  user_id: string;
  created_at: string;
  player_alignment?: "left" | "center" | "right";
  enable_code_workspace?: boolean;

};

function LearningVideoPage() {
  const { videoId } = Route.useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { data: video, isLoading, error } = useQuery({
    queryKey: ["learning-video", videoId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("videos")
        .select("id, title, description, youtube_id, category, user_id, created_at, player_alignment, enable_code_workspace")
        .eq("id", videoId)
        .maybeSingle();
      if (error) throw error;
      return data as unknown as LessonVideo | null;
    },
  });

  useEffect(() => {
    const channel = supabase
      .channel("learning-video-" + videoId)
      .on("postgres_changes", {
        event: "UPDATE",
        schema: "public",
        table: "videos",
        filter: "id=eq." + videoId,
      }, () => {
        void queryClient.invalidateQueries({ queryKey: ["learning-video", videoId] });
        void queryClient.invalidateQueries({ queryKey: ["videos"] });
      })
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [videoId, queryClient]);

  return (
    <PageShell>
      <main className="mx-auto min-h-[75vh] max-w-[1600px] px-4 py-6 sm:px-6 sm:py-9">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <div>
            <Link to="/videos" className="mb-3 inline-flex items-center gap-2 text-sm text-muted-foreground transition hover:text-foreground">
              <ArrowLeft className="h-4 w-4" /> Back to videos
            </Link>
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-primary">ExpertsTeam live lesson workspace</p>
            <h1 className="mt-1 font-display text-2xl font-bold sm:text-3xl">{video?.title ?? "Video lesson"}</h1>
          </div>
          <div className="flex flex-wrap items-center gap-2">{video?.enable_code_workspace && <LearningCodePlayground workspaceId={videoId} />}<Button asChild variant="outline"><Link to="/videos"><BookOpen className="mr-2 h-4 w-4" /> All lessons</Link></Button></div>
        </div>

        {isLoading ? (
          <Card className="flex items-center justify-center gap-3 p-12 text-sm text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" /> Loading lesson…</Card>
        ) : error || !video ? (
          <Card className="p-8 text-center">
            <h2 className="font-semibold">Lesson not found</h2>
            <p className="mt-2 text-sm text-muted-foreground">This video may have been removed or is no longer available in learning.</p>
            <Button asChild className="mt-4"><Link to="/videos">Return to videos</Link></Button>
          </Card>
        ) : (
          <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
            <div className="min-w-0">
              <VideoPlayerDialog
                videoId={video.youtube_id}
                recordId={video.id}
                title={video.title}
                alignment={video.player_alignment ?? "center"}
                onClose={() => void navigate({ to: "/videos" })}
              />
              {video.description && (
                <Card className="mt-5 p-5">
                  <h2 className="font-semibold">About this lesson</h2>
                  <p className="mt-2 whitespace-pre-wrap text-sm leading-7 text-muted-foreground">{video.description}</p>
                  <p className="mt-4 text-xs text-muted-foreground">Shared by ExpertsTeam community</p>
                </Card>
              )}
            </div>
            <aside className="rounded-2xl border border-primary/20 bg-primary/[0.04] p-5 lg:sticky lg:top-24">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary"><BookOpen className="h-5 w-5" /></div>
              <h2 className="mt-3 font-display text-lg font-semibold">Learn by doing</h2>
              <p className="mt-2 text-sm leading-6 text-muted-foreground">{video.enable_code_workspace ? "Open the floating code workspace to write HTML, CSS and JavaScript, preview your work and use the browser terminal without leaving this lesson." : "Watch this lesson here. The publisher has not enabled an interactive coding workspace for this video."}</p>
              {video.enable_code_workspace && <p className="mt-4 text-xs text-muted-foreground">Tip: pause the video, try the example, then continue watching.</p>}
              <div className="mt-5"><MyLeadContentLocker /></div>
            </aside>
          </div>
        )}
      </main>
    </PageShell>
  );
}
