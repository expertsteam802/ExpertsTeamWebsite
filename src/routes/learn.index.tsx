import { appUrl } from "@/lib/app-url";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { ArrowRight, BookOpen, Code2, FileText, Search, Video } from "lucide-react";

import { AddVideoDialog } from "@/components/add-video-dialog";
import { FileGrid, type CommunityFile } from "@/components/file-grid";
import { PageShell } from "@/components/layout/page-shell";
import { UploadDialog } from "@/components/upload-dialog";
import { VideoGrid, type VideoItem } from "@/components/video-grid";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";
import { CODING_LESSONS } from "@/lib/coding-lessons";

export const Route = createFileRoute("/learn/")({
  head: () => ({
    meta: [
      { title: "Developer Resources | ExpertsTeam Technologies" },
      {
        name: "description",
        content:
          "Browse developer resources, downloadable files and practical technical videos from ExpertsTeam Technologies.",
      },
      { property: "og:title", content: "Developer Resources | ExpertsTeam Technologies" },
      {
        property: "og:description",
        content: "Explore useful developer files, technical references and practical videos.",
      },
    ],
    links: [{ rel: "canonical", href: appUrl("/learn") }],
  }),
  component: LearnPage,
});

const SECTIONS = [
  { id: "library", label: "Books & Files", icon: BookOpen },
  { id: "videos", label: "Technical Videos", icon: Video },
  { id: "lessons", label: "Coding Lessons", icon: Code2 },
] as const;

function LoadError({ what, onRetry }: { what: string; onRetry: () => void }) {
  return (
    <Card role="alert" className="flex flex-wrap items-center justify-between gap-3 p-5">
      <p className="text-sm">{what} could not be loaded.</p>
      <Button size="sm" variant="outline" onClick={onRetry}>Try again</Button>
    </Card>
  );
}

function LearnPage() {
  const [section, setSection] = useState<(typeof SECTIONS)[number]["id"]>("library");
  // Each tab has its own address, so it can be shared and survives a reload.
  useEffect(() => {
    const tab = new URLSearchParams(window.location.search).get("tab");
    const match = SECTIONS.find((item) => item.id === tab);
    if (match) setSection(match.id);
  }, []);
  const [resourceSearch, setResourceSearch] = useState("");
  const [fileSort, setFileSort] = useState<"downloads" | "views" | "clicks" | "recent">("downloads");
  const [videoSort, setVideoSort] = useState<"views" | "recent">("views");

  const { data: files = [], isLoading: filesLoading, isError: filesError, refetch: refetchFiles } = useQuery({
    queryKey: ["files", "learn-library"],
    enabled: section === "library",
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("files")
        .select("*, profiles(username, display_name)")
        .in("category", ["book", "lesson", "resource", "file"])
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data as unknown as CommunityFile[];
    },
  });

  const { data: videos = [], isLoading: videosLoading, isError: videosError, refetch: refetchVideos } = useQuery({
    queryKey: ["videos", "learn"],
    enabled: section === "videos",
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("videos")
        .select("*, profiles(username, display_name)")
        .eq("category", "lesson")
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data as unknown as VideoItem[];
    },
  });

  const normalizedSearch = resourceSearch.trim().toLowerCase();
  const filteredFiles = files.filter((file) =>
    [file.title, file.file_name, file.description, file.category].some((value) =>
      String(value ?? "").toLowerCase().includes(normalizedSearch),
    ),
  );
  const filteredVideos = videos.filter((video) =>
    [video.title, video.description, video.profiles?.display_name, video.profiles?.username].some(
      (value) => String(value ?? "").toLowerCase().includes(normalizedSearch),
    ),
  );

  const sortedFiles = [...filteredFiles].sort((a, b) => {
    if (fileSort === "recent") return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    return Number(b[fileSort] ?? 0) - Number(a[fileSort] ?? 0);
  });
  const sortedVideos = [...filteredVideos].sort((a, b) =>
    videoSort === "recent"
      ? new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
      : Number(b.views ?? 0) - Number(a.views ?? 0),
  );

  const changeSection = (nextSection: (typeof SECTIONS)[number]["id"]) => {
    if (nextSection === section) return;
    setSection(nextSection);
    setResourceSearch("");
    const url = new URL(window.location.href);
    if (nextSection === "library") url.searchParams.delete("tab");
    else url.searchParams.set("tab", nextSection);
    window.history.replaceState(window.history.state, "", url);
  };

  return (
    <PageShell>
      <section className="hero-surface border-b border-border/60 px-4 py-9 sm:py-11">
        <div className="mx-auto max-w-7xl">
          <p className="text-xs font-bold uppercase tracking-[0.2em] text-primary">
            Developer resources
          </p>
          <h1 className="mt-2 font-display text-3xl font-bold sm:text-5xl">
            Resources for <span className="brand-text">builders</span>
          </h1>
          <p className="mt-3 max-w-2xl text-muted-foreground">
            Find useful books, files and practical technical videos to support your projects.
          </p>
        </div>
      </section>

      <section className="mx-auto max-w-7xl px-4 py-6 sm:py-8">
        <nav
          aria-label="Developer resource categories"
          role="tablist"
          className="mb-7 flex w-full items-center gap-2 overflow-x-auto border-b border-border/70"
        >
          {SECTIONS.map((item) => {
            const active = section === item.id;
            return (
              <button
                key={item.id}
                id={`learn-tab-${item.id}`}
                type="button"
                role="tab"
                aria-selected={active}
                aria-controls="learn-resource-panel"
                onClick={() => changeSection(item.id)}
                className={`-mb-px inline-flex min-h-12 shrink-0 items-center justify-center gap-2 border-b-2 px-4 py-3 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-inset sm:px-6 ${active ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:border-border hover:text-foreground"}`}
              >
                <item.icon className="h-4 w-4" />
                {item.label}
              </button>
            );
          })}
        </nav>

        <div
          id="learn-resource-panel"
          role="tabpanel"
          aria-labelledby={`learn-tab-${section}`}
          className="min-w-0 scroll-mt-24"
        >
          {section === "library" && (
            <div>
              <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.16em] text-primary">
                    Resource library
                  </p>
                  <h2 className="mt-1 font-display text-2xl font-bold">Books & Files</h2>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Browse and download useful developer resources.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-muted-foreground">{filteredFiles.length} {filteredFiles.length === 1 ? "resource" : "resources"}</span>
                  <select aria-label="Sort resources" value={fileSort} onChange={(event) => setFileSort(event.target.value as typeof fileSort)} className="h-9 rounded-lg border border-border bg-card px-3 text-xs font-medium text-foreground">
                    <option value="downloads">Most downloaded</option>
                    <option value="views">Most viewed</option>
                    <option value="clicks">Most clicked</option>
                    <option value="recent">Newest</option>
                  </select>
                </div>
              </div>

              <div className="mb-4 flex items-center gap-2 rounded-xl border border-border bg-card/70 px-3">
                <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
                <Input
                  value={resourceSearch}
                  onChange={(event) => setResourceSearch(event.target.value)}
                  aria-label="Search books and files"
                  placeholder="Search books, files and developer resources…"
                  className="border-0 bg-transparent shadow-none focus-visible:ring-0"
                />
              </div>

              {filesLoading ? (
                <Card className="p-8 text-sm text-muted-foreground">
                  Loading books and files…
                </Card>
              ) : filesError ? (
                <LoadError what="Books and files" onRetry={() => void refetchFiles()} />
              ) : (
                <FileGrid files={sortedFiles} trackAnalytics {...(normalizedSearch ? { emptyText: "Nothing matches “" + resourceSearch.trim() + "”. Try another word." } : {})} />
              )}

              <div className="mt-8 rounded-2xl border border-dashed border-border bg-card/60 p-5">
                <div className="mb-3 flex items-center gap-2">
                  <FileText className="h-5 w-5 text-primary" />
                  <h3 className="font-semibold">Share a developer resource</h3>
                </div>
                <p className="mb-4 text-sm text-muted-foreground">
                  Upload a useful book, reference or file for the community.
                </p>
                <UploadDialog defaultCategory="book" />
              </div>
            </div>
          )}

          {section === "videos" && (
            <div>
              <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.16em] text-primary">
                    Watch and learn
                  </p>
                  <h2 className="mt-1 font-display text-2xl font-bold">Technical Videos</h2>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Practical tutorials and walkthroughs shared by the community.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select aria-label="Sort videos" value={videoSort} onChange={(event) => setVideoSort(event.target.value as typeof videoSort)} className="h-9 rounded-lg border border-border bg-card px-3 text-xs font-medium text-foreground">
                    <option value="views">Most viewed</option>
                    <option value="recent">Newest</option>
                  </select>
                  <AddVideoDialog category="lesson" triggerLabel="Add technical video" />
                </div>
              </div>

              <div className="mb-4 flex items-center gap-2 rounded-xl border border-border bg-card/70 px-3">
                <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
                <Input
                  value={resourceSearch}
                  onChange={(event) => setResourceSearch(event.target.value)}
                  aria-label="Search videos"
                  placeholder="Search videos by title or creator…"
                  className="border-0 bg-transparent shadow-none focus-visible:ring-0"
                />
              </div>

              {videosLoading ? (
                <Card className="p-8 text-sm text-muted-foreground">Loading videos…</Card>
              ) : videosError ? (
                <LoadError what="Videos" onRetry={() => void refetchVideos()} />
              ) : (
                <VideoGrid videos={sortedVideos} {...(normalizedSearch ? { emptyText: "No video matches “" + resourceSearch.trim() + "”. Try another word." } : {})} />
              )}
            </div>
          )}

          {section === "lessons" && (
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-primary">Coding path</p>
              <h2 className="mt-1 font-display text-2xl font-bold">Coding Lessons</h2>
              <p className="mb-5 mt-1 text-sm text-muted-foreground">
                Short lessons from your first line of code to databases, each with an editor and live preview.
              </p>
              <ol className="grid gap-3 md:grid-cols-2">
                {CODING_LESSONS.map((lesson) => (
                  <li key={lesson.id}>
                    <a
                      href={"/learn/lesson/" + lesson.id}
                      className="group flex h-full items-start gap-4 rounded-xl border border-border bg-card p-5 transition-colors hover:border-primary/50"
                    >
                      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-primary/10 font-display font-bold text-primary">{lesson.id}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block font-semibold">{lesson.title}</span>
                        <span className="mt-1 block text-sm leading-6 text-muted-foreground">{lesson.summary}</span>
                      </span>
                      <ArrowRight className="mt-3 h-4 w-4 shrink-0 text-muted-foreground group-hover:text-primary" />
                    </a>
                  </li>
                ))}
              </ol>
            </div>
          )}
        </div>
      </section>
    </PageShell>
  );
}
