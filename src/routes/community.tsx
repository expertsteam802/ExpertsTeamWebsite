import { appUrl } from "@/lib/app-url";
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
  Compass,
  Copy,
  Flame,
  Heart,
  ImagePlus,
  Lightbulb,
  Link2,
  MessageCircle,
  MoreHorizontal,
  Plus,
  Send,
  Sparkles,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { PageShell } from "@/components/layout/page-shell";
import { ReportContentButton } from "@/components/report-content-button";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/hooks/use-auth";
import { supabase } from "@/integrations/supabase/client";
import { formatDate, formatDateOnly } from "@/lib/format";
import { uploadWithProgress } from "@/lib/upload";

export const Route = createFileRoute("/community")({
  head: () => ({
    meta: [
      { name: "robots", content: "index, follow" },
      { title: "ExpertsTeam Technologies Community — Software, Ideas & Collaboration" },
      {
        name: "description",
        content:
          "Join the ExpertsTeam community to discuss software, share project ideas, connect with developers and collaborate with creators.",
      },
      { property: "og:title", content: "ExpertsTeam Technologies Community — Software & Ideas" },
      {
        property: "og:description",
        content: "Ask questions, share ideas and collaborate with developers and creators in the ExpertsTeam community.",
      },
      { property: "og:url", content: appUrl("/community") },
    ],
    links: [{ rel: "canonical", href: appUrl("/community") }],
  }),
  component: CommunityPage,
});


async function deletePlatformMediaUrl(mediaUrl: string | null | undefined) {
  const match = mediaUrl?.match(/\/api\/platform-media\/([0-9a-f-]{36})$/i);
  if (!match) return;
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error("Sign in again to clean up the uploaded media.");
  const response = await fetch("/api/platform-media/" + match[1], {
    method: "DELETE",
    headers: { authorization: "Bearer " + token, apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY },
  });
  if (!response.ok && response.status !== 404) throw new Error("The uploaded media could not be cleaned up.");
}

const FILTERS = [
  { id: "all", label: "For you", icon: Compass },
  { id: "post", label: "Posts", icon: Users },
  { id: "idea", label: "Ideas", icon: Lightbulb },
  { id: "quest", label: "Questions", icon: MessageCircle },
  { id: "link", label: "Links", icon: Link2 },
] as const;

type Story = {
  id: string;
  user_id: string;
  media_url: string;
  caption: string | null;
  created_at: string;
  expires_at: string;
  profiles: { username: string; display_name: string | null; avatar_url: string | null } | null;
};

type Post = {
  id: string;
  user_id: string;
  kind: string;
  title: string;
  body: string | null;
  link_url: string | null;
  media_url: string | null;
  created_at: string;
  profiles: { username: string; display_name: string | null; avatar_url: string | null } | null;
};

function CommunityPage() {
  const { user, profile, isAdmin } = useAuth();
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState("all");
  const [composerOpen, setComposerOpen] = useState(false);
  const [kind, setKind] = useState("post");
  const [body, setBody] = useState("");
  const [linkUrl, setLinkUrl] = useState("");
  const [image, setImage] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState("");
  const [search, setSearch] = useState("");
  const [storyImage, setStoryImage] = useState<File | null>(null);
  const [storyPreview, setStoryPreview] = useState("");
  const [storyCaption, setStoryCaption] = useState("");
  const [storyRightsConfirmed, setStoryRightsConfirmed] = useState(false);
  const [postRightsConfirmed, setPostRightsConfirmed] = useState(false);
  const [storyComposerOpen, setStoryComposerOpen] = useState(false);
  const [storyViewer, setStoryViewer] = useState<{ userId: string; index: number } | null>(null);
  const storyInputRef = useRef<HTMLInputElement>(null);

  const {
    data: posts = [],
    isLoading,
    isError,
    refetch,
  } = useQuery({
    queryKey: ["community-posts"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("community_posts")
        .select(
          "id,user_id,kind,title,body,link_url,media_url,created_at,profiles:profiles!community_posts_profile_fk(username,display_name,avatar_url)",
        )
        .order("created_at", { ascending: false })
        .limit(100);
      if (error) throw error;
      return (data ?? []) as unknown as Post[];
    },
    refetchInterval: 5 * 60_000,
  });

  const { data: stories = [] } = useQuery({
    queryKey: ["community-stories"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("community_stories")
        .select(
          "id,user_id,media_url,caption,created_at,expires_at,profiles:profiles!community_stories_user_id_fkey(username,display_name,avatar_url)",
        )
        .gt("expires_at", new Date().toISOString())
        .order("created_at", { ascending: false })
        .limit(100);
      if (error) throw error;
      return (data ?? []) as unknown as Story[];
    },
    refetchInterval: 5 * 60_000,
  });

  const storyGroups = stories.reduce<
    { userId: string; profile: Story["profiles"]; items: Story[] }[]
  >((groups, story) => {
    let group = groups.find((item) => item.userId === story.user_id);
    if (!group) {
      group = { userId: story.user_id, profile: story.profiles, items: [] };
      groups.push(group);
    }
    group.items.push(story);
    return groups;
  }, []);
  storyGroups.forEach((group) => group.items.reverse());
  const activeStoryGroup = storyGroups.find((group) => group.userId === storyViewer?.userId);
  const activeStory = activeStoryGroup?.items[storyViewer?.index ?? 0] ?? null;

  useEffect(() => {
    return () => {
      if (storyPreview) URL.revokeObjectURL(storyPreview);
    };
  }, [storyPreview]);

  useEffect(() => {
    return () => {
      if (imagePreview) URL.revokeObjectURL(imagePreview);
    };
  }, [imagePreview]);

  // Shared links end in #post-<id>. The feed loads later than the page, so the
  // browser cannot jump there by itself.
  const jumpedRef = useRef(false);
  useEffect(() => {
    if (jumpedRef.current || !posts.length || !window.location.hash.startsWith("#post-")) return;
    jumpedRef.current = true;
    document.getElementById(window.location.hash.slice(1))?.scrollIntoView({ block: "start" });
  }, [posts.length]);

  function moveStory(direction: -1 | 1) {
    if (!storyViewer) return;
    const groupIndex = storyGroups.findIndex((group) => group.userId === storyViewer.userId);
    const group = storyGroups[groupIndex];
    if (!group) return;
    const nextIndex = storyViewer.index + direction;
    if (nextIndex >= 0 && nextIndex < group.items.length) {
      setStoryViewer({ userId: group.userId, index: nextIndex });
      return;
    }
    const nextGroup = storyGroups[groupIndex + direction];
    if (!nextGroup) {
      setStoryViewer(null);
      return;
    }
    setStoryViewer({
      userId: nextGroup.userId,
      index: direction > 0 ? 0 : nextGroup.items.length - 1,
    });
  }

  useEffect(() => {
    const channel = supabase
      .channel("community-live-feed")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "community_posts" },
        () => void queryClient.invalidateQueries({ queryKey: ["community-posts"] }),
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "community_likes" },
        () => void queryClient.invalidateQueries({ queryKey: ["community-likes"] }),
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "community_comments" },
        () => {
          void queryClient.invalidateQueries({ queryKey: ["community-comments"] });
          void queryClient.invalidateQueries({ queryKey: ["community-comment-count"] });
        },
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "community_stories" },
        () => void queryClient.invalidateQueries({ queryKey: ["community-stories"] }),
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [queryClient]);

  function chooseImage(file?: File) {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      toast.error("Choose an image file.");
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      toast.error("Images must be 8 MB or smaller.");
      return;
    }
    setImage(file);
    setImagePreview(URL.createObjectURL(file));
  }

  function chooseStoryImage(file?: File) {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      toast.error("Choose an image for your story.");
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      toast.error("Story images must be 8 MB or smaller.");
      return;
    }
    setStoryImage(file);
    setStoryPreview(URL.createObjectURL(file));
    setStoryCaption("");
    setStoryComposerOpen(true);
  }

  const createStory = useMutation({
    mutationFn: async () => {
      if (!user || !storyImage) throw new Error("Choose a photo for your story.");
      if (!storyRightsConfirmed)
        throw new Error("Confirm that you own or have permission to share this story image.");
      const media_url = await uploadWithProgress({
        file: storyImage,
        userId: user.id,
        category: "lesson",
        onProgress: () => undefined,
      });
      const { error } = await supabase.from("community_stories").insert({
        user_id: user.id,
        media_url,
        caption: storyCaption.trim() || null,
      });
      if (error) {
        await deletePlatformMediaUrl(media_url).catch(() => undefined);
        throw error;
      }
    },
    onSuccess: () => {
      setStoryImage(null);
      setStoryPreview("");
      setStoryCaption("");
      setStoryRightsConfirmed(false);
      setStoryComposerOpen(false);
      toast.success("Your story is live for 24 hours");
      void queryClient.invalidateQueries({ queryKey: ["community-stories"] });
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const createPost = useMutation({
    mutationFn: async () => {
      if (!user) throw new Error("Sign in to share with the community.");
      if (!postRightsConfirmed)
        throw new Error("Confirm that you own or have permission to share this post and its media.");
      if (linkUrl.trim()) {
        let parsedLink: URL;
        try { parsedLink = new URL(linkUrl.trim()); } catch {
          throw new Error("Enter a valid link URL.");
        }
        if (parsedLink.protocol !== "https:")
          throw new Error("Community links must use HTTPS.");
      }
      if (!body.trim() && !linkUrl.trim() && !image)
        throw new Error("Add a caption, link or photo.");
      let media_url: string | null = null;
      if (image) {
        media_url = await uploadWithProgress({
          file: image,
          userId: user.id,
          category: "resource",
          onProgress: () => undefined,
        });
      }
      const caption = body.trim();
      const title = (
        caption.split("\n")[0] ||
        (kind === "idea"
          ? "Shared idea"
          : kind === "quest"
            ? "Community question"
            : "Community update")
      ).slice(0, 120);
      const { error } = await supabase.from("community_posts").insert({
        user_id: user.id,
        kind,
        title,
        body: caption || null,
        link_url: linkUrl.trim() || null,
        media_url,
      });
      if (error) {
        await deletePlatformMediaUrl(media_url).catch(() => undefined);
        throw error;
      }
    },
    onSuccess: () => {
      setBody("");
      setLinkUrl("");
      setImage(null);
      setImagePreview("");
      setPostRightsConfirmed(false);
      setComposerOpen(false);
      toast.success("Your post is live");
      void queryClient.invalidateQueries({ queryKey: ["community-posts"] });
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const visible = posts.filter((post) => {
    const matchesKind = filter === "all" || post.kind === filter;
    const terms = [post.title, post.body, post.profiles?.display_name, post.profiles?.username];
    return (
      matchesKind &&
      (!search.trim() || terms.some((value) => value?.toLowerCase().includes(search.toLowerCase())))
    );
  });

  return (
    <PageShell>
      <section className="mx-auto grid w-full max-w-[1600px] gap-6 px-4 py-7 lg:grid-cols-[220px_minmax(0,1fr)_280px] xl:grid-cols-[240px_minmax(0,1fr)_300px] lg:py-10">
        <aside className="hidden lg:block">
          <div className="sticky top-24 space-y-5">
            <div>
              <p className="px-3 text-xs font-semibold uppercase tracking-[0.18em] text-muted-foreground">
                Explore
              </p>
              <nav className="mt-3 space-y-1">
                {FILTERS.map((item) => (
                  <button
                    key={item.id}
                    onClick={() => setFilter(item.id)}
                    className={`flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-sm font-medium transition ${filter === item.id ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-secondary hover:text-foreground"}`}
                  >
                    <item.icon className="h-4 w-4" />
                    {item.label}
                  </button>
                ))}
              </nav>
            </div>
            <Card className="flex flex-col gap-2 p-4">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <Sparkles className="h-4 w-4 text-primary" />
                Get your question solved
              </div>
              <p className="text-xs leading-5 text-muted-foreground">
                Ask a question, get practical help and grow with other creators and coders.
              </p>
              <Link to="/projects" className="text-xs font-semibold text-primary hover:underline">
                Explore projects →
              </Link>
            </Card>
          </div>
        </aside>

        <main className="min-w-0">
          <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.2em] text-primary">
                ExpertsTeam social
              </p>
              <h1 className="mt-1 font-display text-3xl font-bold tracking-tight">
                Ask anything. Get answers.
              </h1>
              <p className="mt-1 text-sm text-muted-foreground">
                Get help with any question, share what you're building and exchange ideas with the community.
              </p>
            </div>
            <div className="flex flex-wrap gap-2 lg:hidden">
              {FILTERS.map((item) => (
                <Button
                  key={item.id}
                  size="sm"
                  variant={filter === item.id ? "default" : "secondary"}
                  onClick={() => setFilter(item.id)}
                >
                  {item.label}
                </Button>
              ))}
            </div>
          </div>
          <section className="mb-5 rounded-2xl border border-border/70 bg-card/80 p-4 shadow-sm">
            <div className="mb-3 flex items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold">Stories</h2>
                <p className="text-[11px] text-muted-foreground">
                  Quick moments from the community · 24 hours
                </p>
              </div>
              <span className="rounded-full bg-primary/10 px-2.5 py-1 text-[10px] font-semibold text-primary">
                {stories.length} live
              </span>
            </div>
            <div className="flex gap-4 overflow-x-auto pb-1">
              {user && (
                <button
                  type="button"
                  onClick={() => storyInputRef.current?.click()}
                  className="flex w-16 shrink-0 flex-col items-center gap-2 text-center"
                >
                  <span className="relative grid h-[68px] w-[68px] place-items-center rounded-full border-2 border-dashed border-primary/50 bg-primary/5">
                    <Avatar className="h-14 w-14">
                      <AvatarImage src={profile?.avatar_url ?? undefined} />
                      <AvatarFallback>
                        {(profile?.display_name || profile?.username || "Y")
                          .slice(0, 1)
                          .toUpperCase()}
                      </AvatarFallback>
                    </Avatar>
                    <span className="absolute bottom-0 right-0 grid h-6 w-6 place-items-center rounded-full border-2 border-card bg-primary text-primary-foreground">
                      <Plus className="h-3.5 w-3.5" />
                    </span>
                  </span>
                  <span className="w-full truncate text-[11px] font-medium">Add story</span>
                </button>
              )}
              {storyGroups.map((group) => {
                const name = group.profile?.display_name || group.profile?.username || "Member";
                return (
                  <button
                    key={group.userId}
                    type="button"
                    onClick={() => setStoryViewer({ userId: group.userId, index: 0 })}
                    className="flex w-16 shrink-0 flex-col items-center gap-2 text-center"
                  >
                    <span className="rounded-full bg-gradient-to-tr from-amber-400 via-pink-500 to-violet-600 p-[3px]">
                      <Avatar className="h-[62px] w-[62px] border-2 border-card">
                        <AvatarImage src={group.profile?.avatar_url ?? undefined} />
                        <AvatarFallback>{name.slice(0, 1).toUpperCase()}</AvatarFallback>
                      </Avatar>
                    </span>
                    <span className="w-full truncate text-[11px] font-medium">
                      {group.userId === user?.id ? "Your story" : name}
                    </span>
                  </button>
                );
              })}
              {!user && stories.length === 0 && (
                <p className="py-5 text-xs text-muted-foreground">
                  No stories yet. Check back for fresh community moments.
                </p>
              )}
            </div>
            <input
              ref={storyInputRef}
              aria-label="Choose a story photo"
              tabIndex={-1}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              className="sr-only"
              onChange={(event) => { chooseStoryImage(event.target.files?.[0]); event.currentTarget.value = ""; }}
            />
          </section>
          <div className="mb-4 flex items-center gap-3">
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              aria-label="Search community posts"
              placeholder="Search community posts…"
              className="h-11 rounded-xl"
            />
            {user && (
              <Button
                className="h-11 shrink-0 rounded-xl lg:hidden"
                onClick={() => setComposerOpen(true)}
              >
                <Plus className="mr-1.5 h-4 w-4" />
                Post
              </Button>
            )}
          </div>
          <div className="space-y-4">
            {isLoading && (
              <Card className="p-8 text-center text-sm text-muted-foreground">
                Loading the community feed…
              </Card>
            )}
            {isError && (
              <Card className="flex items-center justify-between gap-3 p-4">
                <p className="text-sm text-destructive">The feed could not be loaded.</p>
                <Button size="sm" variant="outline" onClick={() => void refetch()}>
                  Retry
                </Button>
              </Card>
            )}
            {!isLoading && !isError && visible.length === 0 && (
              <Card className="p-10 text-center">
                <div className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-primary/10 text-primary">
                  <Flame className="h-6 w-6" />
                </div>
                <h2 className="mt-4 font-semibold">
                  {posts.length ? "No matching posts" : "The community is ready for you"}
                </h2>
                <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">
                  {posts.length
                    ? "Try another filter or search."
                    : "New discussions and projects will appear here. Be the first to share something when you're ready."}
                </p>
              </Card>
            )}
            {visible.map((post) => (
              <PostCard
                key={post.id}
                post={post}
                userId={user?.id ?? null}
                canDelete={!!user && (user.id === post.user_id || isAdmin)}
                onChanged={() =>
                  void queryClient.invalidateQueries({ queryKey: ["community-posts"] })
                }
              />
            ))}
          </div>
        </main>

        <aside className="hidden lg:block">
          <div className="sticky top-24 space-y-4">
            <Card className="flex flex-col gap-3 p-4">
              <div className="flex items-center gap-2">
                <Avatar className="h-10 w-10">
                  <AvatarImage src={profile?.avatar_url ?? undefined} />
                  <AvatarFallback>
                    {(profile?.display_name || profile?.username || "E").slice(0, 1).toUpperCase()}
                  </AvatarFallback>
                </Avatar>
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold">
                    {profile?.display_name || profile?.username || "Join ExpertsTeam"}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {user ? "Share with the community" : "Explore public posts"}
                  </p>
                </div>
              </div>
              {user ? (
                <div className="grid gap-2">
                  <Button className="w-full rounded-xl" onClick={() => { setKind("post"); setComposerOpen(true); }}>
                    <Plus className="mr-2 h-4 w-4" />
                    Create a post
                  </Button>
                  <Button variant="outline" className="w-full rounded-xl" onClick={() => { setKind("quest"); setComposerOpen(true); }}>
                    <MessageCircle className="mr-2 h-4 w-4" />
                    Ask a question
                  </Button>
                </div>
              ) : (
                <Button asChild className="w-full"><a href="/auth?next=%2Fcommunity">Sign in to post</a></Button>
              )}
              <p className="text-xs leading-5 text-muted-foreground">
                Photos, questions, ideas and useful links belong here. Your feed stays front and
                centre.
              </p>
            </Card>
            <Card className="flex flex-col gap-2 p-4">
              <p className="text-sm font-semibold">Community guidelines</p>
              <p className="text-xs leading-5 text-muted-foreground">
                Be respectful, share useful work, credit creators and keep discussions constructive.
              </p>
            </Card>
          </div>
        </aside>
      </section>

      <Dialog
        open={storyComposerOpen}
        onOpenChange={(open) => {
          setStoryComposerOpen(open);
          if (!open) {
            setStoryImage(null);
            setStoryPreview("");
            setStoryCaption("");
            setStoryRightsConfirmed(false);
          }
        }}
      >
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Share a story</DialogTitle>
          </DialogHeader>
          {storyPreview && (
            <div className="overflow-hidden rounded-2xl bg-black">
              <img
                src={storyPreview}
                alt="Story preview"
                className="max-h-[52vh] w-full object-contain"
              />
            </div>
          )}
          <Textarea
            value={storyCaption}
            onChange={(event) => setStoryCaption(event.target.value)}
            rows={3}
            maxLength={500}
            placeholder="Add a short caption (optional)…"
          />
          <label className="flex items-start gap-3 rounded-xl border border-border bg-muted/30 p-3 text-sm leading-6">
            <input type="checkbox" className="mt-1 h-4 w-4 shrink-0 accent-primary" checked={storyRightsConfirmed} onChange={(event) => setStoryRightsConfirmed(event.target.checked)} disabled={createStory.isPending} />
            <span>I own this image or have permission to share it, and it does not infringe another person’s rights or contain unlawful material.</span>
          </label>
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs text-muted-foreground">Visible to the community for 24 hours.</p>
            <Button
              onClick={() => createStory.mutate()}
              disabled={!storyImage || !storyRightsConfirmed || createStory.isPending}
            >
              {createStory.isPending ? "Publishing…" : "Share story"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(activeStory)}
        onOpenChange={(open) => {
          if (!open) setStoryViewer(null);
        }}
      >
        <DialogContent className="max-h-[94dvh] max-w-lg overflow-hidden border-border/70 bg-background p-0">
          {activeStory && activeStoryGroup && (
            <div className="flex max-h-[94dvh] flex-col">
              <DialogHeader className="sr-only">
                <DialogTitle>Community story</DialogTitle>
              </DialogHeader>
              <div className="flex gap-1 px-4 pt-3">
                {activeStoryGroup.items.map((item, index) => (
                  <span
                    key={item.id}
                    className={`h-1 flex-1 rounded-full ${index <= (storyViewer?.index ?? 0) ? "bg-primary" : "bg-muted"}`}
                  />
                ))}
              </div>
              <div className="flex items-center gap-3 p-4">
                <Avatar className="h-9 w-9">
                  <AvatarImage src={activeStoryGroup.profile?.avatar_url ?? undefined} />
                  <AvatarFallback>
                    {(
                      activeStoryGroup.profile?.display_name ||
                      activeStoryGroup.profile?.username ||
                      "M"
                    )
                      .slice(0, 1)
                      .toUpperCase()}
                  </AvatarFallback>
                </Avatar>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold">
                    {activeStoryGroup.profile?.display_name ||
                      activeStoryGroup.profile?.username ||
                      "Community member"}
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    {formatDate(activeStory.created_at)}
                  </p>
                </div>
                <span className="rounded-full bg-primary/10 px-2 py-1 text-[10px] font-semibold text-primary">
                  24h story
                </span>
              </div>
              <div className="relative flex min-h-0 flex-1 items-center justify-center bg-black">
                <img
                  src={activeStory.media_url}
                  alt={activeStory.caption || "Community story"}
                  className="max-h-[68vh] w-full object-contain"
                />
                <button
                  type="button"
                  onClick={() => moveStory(-1)}
                  className="absolute left-2 top-1/2 -translate-y-1/2 rounded-full bg-black/50 px-3 py-2 text-xs font-semibold text-white"
                >
                  Previous
                </button>
                <button
                  type="button"
                  onClick={() => moveStory(1)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full bg-black/50 px-3 py-2 text-xs font-semibold text-white"
                >
                  Next
                </button>
              </div>
              {activeStory.caption && <p className="px-4 py-3 text-sm">{activeStory.caption}</p>}
              <div className="flex justify-end border-t border-border/60 px-4 py-2">
                <ReportContentButton contentType="story" contentId={activeStory.id} />
              </div>
              <div className="flex items-center justify-center gap-2 border-t border-border/70 p-3 text-[11px] text-muted-foreground">
                Story {storyViewer ? storyViewer.index + 1 : 1} of {activeStoryGroup.items.length}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={composerOpen} onOpenChange={(open) => {
        setComposerOpen(open);
        if (!open) setPostRightsConfirmed(false);
      }}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Create a community post</DialogTitle>
          </DialogHeader>
          {!user ? (
            <p className="text-sm text-muted-foreground">Sign in to share with the community.</p>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap gap-2">
                {FILTERS.slice(1).map((item) => (
                  <Button
                    key={item.id}
                    size="sm"
                    variant={kind === item.id ? "default" : "secondary"}
                    onClick={() => setKind(item.id)}
                  >
                    {item.label}
                  </Button>
                ))}
              </div>
              <Textarea
                value={body}
                onChange={(event) => setBody(event.target.value)}
                rows={5}
                maxLength={5000}
                aria-label="Post text"
                placeholder="Share an update, show what you're building, or ask the community…"
              />
              <Input
                value={linkUrl}
                onChange={(event) => setLinkUrl(event.target.value)}
                aria-label="Link"
                placeholder="Add an HTTPS link (optional)"
              />
              <label className="flex items-start gap-3 rounded-xl border border-border bg-muted/30 p-3 text-sm leading-6">
                <input type="checkbox" className="mt-1 h-4 w-4 shrink-0 accent-primary" checked={postRightsConfirmed} onChange={(event) => setPostRightsConfirmed(event.target.checked)} disabled={createPost.isPending} />
                <span>I own this post and its media or have permission to share them. I will credit creators and will not post pirated, unlawful, hateful or harmful material.</span>
              </label>
              {imagePreview && (
                <div className="relative overflow-hidden rounded-xl border">
                  <img
                    src={imagePreview}
                    alt="Post preview"
                    className="max-h-72 w-full object-contain"
                  />
                  <Button
                    size="icon"
                    variant="secondary"
                    className="absolute right-2 top-2"
                    aria-label="Remove photo"
                    onClick={() => {
                      setImage(null);
                      setImagePreview("");
                    }}
                  >
                    <X className="h-4 w-4" />
                  </Button>
                </div>
              )}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-sm hover:bg-secondary">
                  <ImagePlus className="h-4 w-4" />
                  Add photo
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    className="sr-only"
                    onChange={(event) => { chooseImage(event.target.files?.[0]); event.currentTarget.value = ""; }}
                  />
                </label>
                <Button
                  onClick={() => createPost.mutate()}
                  disabled={createPost.isPending || !postRightsConfirmed || (!body.trim() && !linkUrl.trim() && !image)}
                >
                  {createPost.isPending ? "Publishing…" : "Share post"}
                  <Send className="ml-2 h-4 w-4" />
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </PageShell>
  );
}

function PostCard({
  post,
  userId,
  canDelete,
  onChanged,
}: {
  post: Post;
  userId: string | null;
  canDelete: boolean;
  onChanged: () => void;
}) {
  const queryClient = useQueryClient();
  const [comment, setComment] = useState("");
  const [showComments, setShowComments] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const author = post.profiles?.display_name || post.profiles?.username || "Community member";
  const { data: likes = [] } = useQuery({
    queryKey: ["community-likes", post.id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("community_likes")
        .select("user_id")
        .eq("post_id", post.id);
      if (error) throw error;
      return data ?? [];
    },
  });
  const { data: comments = [] } = useQuery({
    queryKey: ["community-comments", post.id],
    enabled: showComments,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("community_comments")
        .select(
          "id,user_id,body,created_at,profiles:profiles!community_comments_profile_fk(username,display_name,avatar_url)",
        )
        .eq("post_id", post.id)
        .order("created_at", { ascending: true })
        .limit(100);
      if (error) throw error;
      return data ?? [];
    },
  });
  const { data: commentCount = 0 } = useQuery({
    queryKey: ["community-comment-count", post.id],
    queryFn: async () => {
      const { count, error } = await supabase
        .from("community_comments")
        .select("id", { count: "exact", head: true })
        .eq("post_id", post.id);
      if (error) throw error;
      return count ?? 0;
    },
  });
  const [profileOpen, setProfileOpen] = useState(false);
  const { data: authorProfile } = useQuery({
    queryKey: ["community-author-profile", post.user_id],
    enabled: profileOpen,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("profiles")
        .select("id,username,display_name,avatar_url,bio")
        .eq("id", post.user_id)
        .single();
      if (error) throw error;
      return data;
    },
  });
  const openAuthorConversation = useMutation({
    mutationFn: async () => {
      if (!userId) throw new Error("Sign in to message or call this developer.");
      if (post.user_id === userId) throw new Error("This is your own profile.");
      const username = authorProfile?.username || post.profiles?.username;
      if (!username) throw new Error("This member cannot be messaged yet.");
      return username;
    },
    onSuccess: (username) => {
      window.location.assign("/messages?to=" + encodeURIComponent(username));
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const { data: authorPosts = [] } = useQuery({
    queryKey: ["community-author-posts", post.user_id],
    enabled: profileOpen,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("community_posts")
        .select("id,title,body,kind,created_at")
        .eq("user_id", post.user_id)
        .order("created_at", { ascending: false })
        .limit(20);
      if (error) throw error;
      return data ?? [];
    },
  });
  const liked = likes.some((item) => item.user_id === userId);
  const like = useMutation({
    mutationFn: async () => {
      if (!userId) throw new Error("Sign in to like posts.");
      const result = liked
        ? await supabase
            .from("community_likes")
            .delete()
            .eq("post_id", post.id)
            .eq("user_id", userId)
        : await supabase.from("community_likes").insert({ post_id: post.id, user_id: userId });
      if (result.error) throw result.error;
    },
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["community-likes", post.id] }),
    onError: (error: Error) => toast.error(error.message),
  });
  const reply = useMutation({
    mutationFn: async () => {
      if (!userId) throw new Error("Sign in to reply.");
      if (!comment.trim()) return;
      const { error } = await supabase
        .from("community_comments")
        .insert({ post_id: post.id, user_id: userId, body: comment.trim() });
      if (error) throw error;
    },
    onSuccess: () => {
      setComment("");
      void queryClient.invalidateQueries({ queryKey: ["community-comments", post.id] });
      void queryClient.invalidateQueries({ queryKey: ["community-comment-count", post.id] });
    },
    onError: (error: Error) => toast.error(error.message),
  });
  const remove = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.from("community_posts").delete().eq("id", post.id);
      if (error) throw error;
      // The post first: a failed delete must not leave a post with no picture.
      await deletePlatformMediaUrl(post.media_url).catch((cleanupError: unknown) => {
        console.warn("[Community] Could not remove the picture of a deleted post:", cleanupError);
      });
    },
    onSuccess: onChanged,
    onError: (error: Error) => toast.error(error.message),
  });

  return (
    <Card id={"post-" + post.id} className="scroll-mt-6 overflow-hidden rounded-2xl border-border/70 p-0 shadow-sm target:ring-2 target:ring-primary">
      <div className="flex items-center justify-between gap-3 px-4 py-4">
        <div className="flex min-w-0 items-center gap-3">
          <Avatar className="h-10 w-10">
            <AvatarImage src={post.profiles?.avatar_url ?? undefined} />
            <AvatarFallback>{author.slice(0, 1).toUpperCase()}</AvatarFallback>
          </Avatar>
          <div className="min-w-0">
            <button
              type="button"
              onClick={() => setProfileOpen(true)}
              className="block max-w-full truncate text-left text-sm font-semibold hover:text-primary hover:underline"
            >
              {author}
            </button>
            <p className="text-xs text-muted-foreground">
              {formatDate(post.created_at)} ·{" "}
              <span className="capitalize">{post.kind}</span>
            </p>
          </div>
        </div>
        {(
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                aria-label="Post options"
                disabled={remove.isPending}
              >
                <MoreHorizontal className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              <DropdownMenuItem
                onSelect={async () => {
                  try {
                    await navigator.clipboard.writeText(
                      window.location.origin + "/community#post-" + post.id,
                    );
                    toast.success("Post link copied");
                  } catch {
                    toast.error("Could not copy the post link");
                  }
                }}
              >
                <Copy className="mr-2 h-4 w-4" />
                Copy post link
              </DropdownMenuItem>
              {canDelete && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    className="text-destructive focus:text-destructive"
                    onSelect={() => setDeleteConfirmOpen(true)}
                  >
                    <Trash2 className="mr-2 h-4 w-4" />
                    Delete post
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      {post.media_url && (
        <img
          src={post.media_url}
          alt={post.title}
          loading="lazy"
          className="max-h-[620px] w-full bg-secondary/40 object-contain"
        />
      )}
      <div className="space-y-3 px-4 py-4">
        {post.body && (
          <p className="whitespace-pre-wrap break-words text-sm leading-6">{post.body}</p>
        )}
        {post.link_url && (
          <a
            href={post.link_url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-2 break-all text-sm text-primary hover:underline"
          >
            <Link2 className="h-4 w-4 shrink-0" />
            {post.link_url}
          </a>
        )}
        <div className="flex flex-wrap items-center gap-3 border-t border-border/60 pt-3">
          <ReportContentButton contentType="post" contentId={post.id} />
          <button
            onClick={() => like.mutate()}
            aria-pressed={liked}
            title={userId ? undefined : "Sign in to like posts"}
            disabled={like.isPending}
            className={`inline-flex items-center gap-2 text-sm transition hover:text-primary ${liked ? "font-semibold text-rose-500" : "text-muted-foreground"}`}
          >
            <Heart className={`h-5 w-5 ${liked ? "fill-current" : ""}`} />
            {likes.length} {likes.length === 1 ? "like" : "likes"}
          </button>
          <button
            aria-expanded={showComments}
            onClick={() => setShowComments((value) => !value)}
            className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-primary"
          >
            <MessageCircle className="h-5 w-5" />
            {commentCount} {commentCount === 1 ? "comment" : "comments"}
          </button>
        </div>
        {showComments && (
          <div className="space-y-3 border-t border-border/60 pt-3">
            {comments.map((item) => (
              <div key={item.id} className="flex gap-2 text-sm">
                <Avatar className="h-7 w-7">
                  <AvatarImage src={item.profiles?.avatar_url ?? undefined} />
                  <AvatarFallback>
                    {(item.profiles?.display_name || item.profiles?.username || "M")
                      .slice(0, 1)
                      .toUpperCase()}
                  </AvatarFallback>
                </Avatar>
                <div className="min-w-0 flex-1 rounded-xl bg-secondary/60 px-3 py-2">
                  <p className="text-xs font-semibold">
                    {item.profiles?.display_name || item.profiles?.username || "Member"}
                  </p>
                  <p className="whitespace-pre-wrap break-words">{item.body}</p>
                  <div className="mt-1 flex justify-end"><ReportContentButton contentType="comment" contentId={item.id} /></div>
                </div>
              </div>
            ))}
            {userId && (
              <div className="flex gap-2">
                <Input
                  value={comment}
                  onChange={(event) => setComment(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.nativeEvent.isComposing && comment.trim() && !reply.isPending) reply.mutate();
                  }}
                  aria-label="Add a comment"
                  maxLength={2000}
                  placeholder="Add a comment…"
                />
                <Button
                  size="icon"
                  onClick={() => reply.mutate()}
                  aria-label="Send comment"
                  disabled={reply.isPending || !comment.trim()}
                >
                  <Send className="h-4 w-4" />
                </Button>
              </div>
            )}
          </div>
        )}
      </div>
      <Dialog open={deleteConfirmOpen} onOpenChange={setDeleteConfirmOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Delete this post?</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            This will permanently remove your post and its attached media. This action cannot be undone.
          </p>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setDeleteConfirmOpen(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={remove.isPending}
              onClick={() => remove.mutate(undefined, { onSuccess: () => setDeleteConfirmOpen(false) })}
            >
              {remove.isPending ? "Deleting…" : "Delete post"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      <Dialog open={profileOpen} onOpenChange={setProfileOpen}>
        <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Developer profile</DialogTitle>
          </DialogHeader>
          <div className="flex items-center gap-3 rounded-xl bg-secondary/40 p-4">
            <Avatar className="h-14 w-14">
              <AvatarImage
                src={authorProfile?.avatar_url ?? post.profiles?.avatar_url ?? undefined}
              />
              <AvatarFallback>{author.slice(0, 1).toUpperCase()}</AvatarFallback>
            </Avatar>
            <div className="min-w-0">
              <p className="font-semibold">{authorProfile?.display_name || author}</p>
              <p className="text-xs text-muted-foreground">
                @{authorProfile?.username || post.profiles?.username || "member"}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {authorPosts.length} recent posts
              </p>
            </div>
          </div>
          {authorProfile?.bio && <p className="text-sm leading-6">{authorProfile.bio}</p>}
          {userId && post.user_id !== userId && (
            <div className="space-y-2 rounded-xl border border-primary/20 bg-primary/5 p-3">
              <Button
                className="w-full"
                onClick={() => openAuthorConversation.mutate()}
                disabled={openAuthorConversation.isPending}
              >
                {openAuthorConversation.isPending ? "Opening conversation…" : "Message or call this developer"}
              </Button>
              <p className="text-xs leading-5 text-muted-foreground">
                Start a private chat here, then use the audio or video call controls in Messages.
              </p>
            </div>
          )}
          <div className="space-y-2">
            <h3 className="text-sm font-semibold">Recent community posts</h3>
            {authorPosts.length ? (
              authorPosts.map((item) => (
                <div key={item.id} className="rounded-xl border border-border/70 p-3">
                  <p className="text-xs font-semibold capitalize text-primary">{item.kind}</p>
                  <p className="mt-1 text-sm font-medium">{item.title}</p>
                  {item.body && (
                    <p className="mt-1 line-clamp-3 whitespace-pre-wrap text-xs text-muted-foreground">
                      {item.body}
                    </p>
                  )}
                  <p className="mt-2 text-[10px] text-muted-foreground">
                    {formatDateOnly(item.created_at)}
                  </p>
                </div>
              ))
            ) : (
              <p className="text-sm text-muted-foreground">No posts to show yet.</p>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
