import { appUrl } from "@/lib/app-url";
import { useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowUpRight, ExternalLink, ImagePlus, Rocket, Trash2, X } from "lucide-react";
import { toast } from "sonner";

import { PageShell } from "@/components/layout/page-shell";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useAuth } from "@/hooks/use-auth";
import { supabase } from "@/integrations/supabase/client";
import { confirmDialog } from "@/components/studio/studio-dialogs";
import { optimizePublicImageUpload } from "@/lib/upload";
import { formatDateOnly } from "@/lib/format";

type PublishedProject = {
  id: string;
  name: string;
  slug: string | null;
  updated_at: string;
  thumbnail_url: string | null;
  deployment_url: string | null;
};

type ShowcaseSubmission = {
  id: string;
  user_id: string;
  title: string;
  pitch: string;
  project_url: string;
  thumbnail_url: string;
  category: string | null;
  created_at: string;
};

export const Route = createFileRoute("/showcase")({
  head: () => ({
    meta: [
      { title: "Project Showcase | ExpertsTeam Technologies" },
      { name: "description", content: "Discover apps, websites, games, tools and creative projects shared by the ExpertsTeam community." },
      { property: "og:title", content: "ExpertsTeam Technologies Project Showcase" },
      { property: "og:description", content: "Discover and share projects from across the community." },
      { property: "og:url", content: appUrl("/showcase") },
      { property: "og:image", content: appUrl("/logo.svg?v=20261228-1") },
    ],
    links: [{ rel: "canonical", href: appUrl("/showcase") }],
  }),
  component: ShowcasePage,
});

function validHttpUrl(value: string) {
  try {
    const parsed = new URL(value.trim());
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

function ShowcaseThumbnail({ src, fallbackUrl, alt }: { src: string | null; fallbackUrl: string; alt: string }) {
  const [imageSource, setImageSource] = useState(src?.trim() || fallbackUrl);
  const [failed, setFailed] = useState(false);

  if (failed || !imageSource) {
    return <div className="flex aspect-video w-full items-center justify-center bg-gradient-to-br from-slate-900 via-slate-800 to-blue-950 text-slate-500"><ImagePlus className="h-8 w-8" /></div>;
  }

  return (
    <img
      src={imageSource}
      alt={alt}
      loading="lazy"
      decoding="async"
      className="aspect-video w-full bg-secondary object-cover"
      onError={() => {
        if (fallbackUrl && imageSource !== fallbackUrl) setImageSource(fallbackUrl);
        else setFailed(true);
      }}
    />
  );
}

function projectScreenshotUrl(url: string) {
  return `https://image.thum.io/get/width/1200/crop/675/noanimate/maxAge/24/${url}`;
}

function ShowcasePage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [submitOpen, setSubmitOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [pitch, setPitch] = useState("");
  const [projectUrl, setProjectUrl] = useState("");
  const [thumbnailUrl, setThumbnailUrl] = useState("");
  const [category, setCategory] = useState("");
  const [thumbnailFile, setThumbnailFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const projects = useQuery({
    queryKey: ["public-project-showcase"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("agent_projects")
        .select("id,name,slug,updated_at,thumbnail_url,deployment_url")
        .eq("published", true)
        .not("slug", "is", null)
        .not("deployment_url", "is", null)
        .order("updated_at", { ascending: false })
        .limit(24);
      if (error) throw error;
      return (data ?? []) as PublishedProject[];
    },
  });

  const submissions = useQuery({
    queryKey: ["community-showcase-submissions"],
    queryFn: async () => {
      const { data, error } = await supabase.from("showcase_submissions")
        .select("id,user_id,title,pitch,project_url,thumbnail_url,category,created_at")
        .eq("is_public", true)
        .order("created_at", { ascending: false })
        .limit(60);
      if (error) throw error;
      return (data ?? []) as ShowcaseSubmission[];
    },
  });

  const resetForm = () => {
    setTitle("");
    setPitch("");
    setProjectUrl("");
    setThumbnailUrl("");
    setCategory("");
    setThumbnailFile(null);
    setSubmitOpen(false);
  };

  const submitProject = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!user) {
      toast.error("Sign in to share a project.");
      return;
    }
    if (!validHttpUrl(projectUrl)) {
      toast.error("Enter a valid project link starting with http:// or https://.");
      return;
    }
    if (!thumbnailFile && !validHttpUrl(thumbnailUrl)) {
      toast.error("Add a thumbnail image by uploading a file or entering an image URL.");
      return;
    }
    if (thumbnailFile && (!thumbnailFile.type.startsWith("image/") || thumbnailFile.size > 5 * 1024 * 1024)) {
      toast.error("Thumbnail must be an image under 5 MB.");
      return;
    }

    setSubmitting(true);
    let uploadedPath: string | null = null;
    try {
      let finalThumbnailUrl = thumbnailUrl.trim();
      if (thumbnailFile) {
        const optimizedThumbnail = await optimizePublicImageUpload(thumbnailFile);
        const safeName = optimizedThumbnail.name.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").slice(-90);
        uploadedPath = user.id + "/" + crypto.randomUUID() + "-" + safeName;
        const { error: uploadError } = await supabase.storage.from("showcase-thumbnails").upload(uploadedPath, optimizedThumbnail, {
          cacheControl: "31536000",
          contentType: optimizedThumbnail.type,
          upsert: false,
        });
        if (uploadError) throw uploadError;
        finalThumbnailUrl = supabase.storage.from("showcase-thumbnails").getPublicUrl(uploadedPath).data.publicUrl;
      }
      const { error } = await supabase.from("showcase_submissions").insert({
        user_id: user.id,
        title: title.trim(),
        pitch: pitch.trim(),
        project_url: projectUrl.trim(),
        thumbnail_url: finalThumbnailUrl,
        category: category.trim() || null,
        is_public: true,
      });
      if (error) throw error;
      await queryClient.invalidateQueries({ queryKey: ["community-showcase-submissions"] });
      toast.success("Your project is now public in the Showcase.");
      resetForm();
    } catch (error) {
      if (uploadedPath) await supabase.storage.from("showcase-thumbnails").remove([uploadedPath]);
      toast.error(error instanceof Error ? error.message : "Could not publish your project.");
    } finally {
      setSubmitting(false);
    }
  };

  const removeSubmission = async (submission: ShowcaseSubmission) => {
    if (!user || submission.user_id !== user.id) return;
    if (!(await confirmDialog({ title: "Remove “" + submission.title + "”?", description: "It disappears from the public Showcase.", action: "Remove", danger: true }))) return;
    try {
      const { error } = await supabase.from("showcase_submissions")
        .delete().eq("id", submission.id).eq("user_id", user.id);
      if (error) throw error;
      await queryClient.invalidateQueries({ queryKey: ["community-showcase-submissions"] });
      toast.success("Project removed from the Showcase.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not remove this project.");
    }
  };

  const hasContent = Boolean(projects.data?.length || submissions.data?.length);

  return (
    <PageShell>
      <main className="mx-auto max-w-7xl px-4 py-12 sm:py-16">
        <div className="flex flex-col justify-between gap-6 sm:flex-row sm:items-end">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-primary">Made by the community</p>
            <h1 className="mt-3 font-display text-4xl font-bold tracking-tight sm:text-5xl">Project showcase</h1>
            <p className="mt-4 max-w-2xl text-base leading-7 text-muted-foreground">
              Apps, websites, games, tools, experiments and creative work. Share anything you have built or made, wherever it is hosted.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {user ? <Button onClick={() => setSubmitOpen(true)}><ImagePlus className="mr-2 h-4 w-4" /> Share a project</Button> : <Button asChild variant="outline"><a href="/auth?next=%2Fshowcase">Sign in to share</a></Button>}
            <Button asChild variant="outline"><Link to="/devstudio"><Rocket className="mr-2 h-4 w-4" /> Build with ExpertsTeam</Link></Button>
          </div>
        </div>

        {submitOpen && (
          <div className="fixed inset-0 z-[120] flex items-center justify-center overflow-y-auto bg-black/75 p-3 backdrop-blur-sm" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget && !submitting) resetForm(); }}>
            <section role="dialog" aria-modal="true" aria-labelledby="showcase-submit-title" className="my-auto w-full max-w-2xl rounded-2xl border border-border bg-background p-5 shadow-2xl sm:p-7">
              <header className="mb-5 flex items-center justify-between gap-3">
                <div><h2 id="showcase-submit-title" className="text-xl font-semibold">Share your project</h2><p className="mt-1 text-sm text-muted-foreground">Any project, any platform. Give people a reason to open it.</p></div>
                <Button type="button" size="icon" variant="ghost" disabled={submitting} onClick={resetForm} aria-label="Close"><X className="h-4 w-4" /></Button>
              </header>
              <form className="grid gap-4" onSubmit={submitProject}>
                <div className="grid gap-2 sm:grid-cols-2">
                  <label className="grid gap-1.5 text-sm font-medium">Project name<input required minLength={2} maxLength={100} value={title} onChange={e=>setTitle(e.target.value)} placeholder="My creative project" className="h-10 rounded-lg border border-border bg-card px-3 text-sm outline-none focus:border-primary"/></label>
                  <label className="grid gap-1.5 text-sm font-medium">Category <span className="text-xs font-normal text-muted-foreground">Optional</span><input maxLength={50} value={category} onChange={e=>setCategory(e.target.value)} placeholder="Website, game, tool, art…" className="h-10 rounded-lg border border-border bg-card px-3 text-sm outline-none focus:border-primary"/></label>
                </div>
                <label className="grid gap-1.5 text-sm font-medium">Project link<input required type="url" value={projectUrl} onChange={e=>setProjectUrl(e.target.value)} placeholder="https://your-project.com" className="h-10 rounded-lg border border-border bg-card px-3 text-sm outline-none focus:border-primary"/></label>
                <label className="grid gap-1.5 text-sm font-medium">Project pitch<textarea required minLength={10} maxLength={700} rows={4} value={pitch} onChange={e=>setPitch(e.target.value)} placeholder="What is it? What does it do? What makes it interesting?" className="resize-y rounded-lg border border-border bg-card px-3 py-2 text-sm outline-none focus:border-primary"/></label>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="grid gap-1.5 text-sm font-medium">Upload thumbnail <span className="text-xs font-normal text-muted-foreground">PNG, JPG, WebP, GIF · max 5 MB</span><input type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/avif" onChange={e=>{setThumbnailFile(e.target.files?.[0]??null);}} className="block w-full text-xs text-muted-foreground file:mr-3 file:rounded-lg file:border-0 file:bg-secondary file:px-3 file:py-2 file:text-xs file:font-semibold file:text-foreground"/></label>
                  <label className="grid gap-1.5 text-sm font-medium">Or thumbnail image URL <span className="text-xs font-normal text-muted-foreground">Use a direct image link</span><input type="url" value={thumbnailUrl} onChange={e=>{setThumbnailUrl(e.target.value);if(e.target.value)setThumbnailFile(null);}} placeholder="https://…/thumbnail.png" className="h-10 rounded-lg border border-border bg-card px-3 text-sm outline-none focus:border-primary"/></label>
                </div>
                {thumbnailFile && <p className="text-xs text-muted-foreground">Selected thumbnail: {thumbnailFile.name}</p>}{!thumbnailFile && validHttpUrl(thumbnailUrl) && <div className="overflow-hidden rounded-xl border border-border"><img src={thumbnailUrl} alt="Thumbnail preview" className="aspect-video max-h-56 w-full object-cover" /></div>}
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
                  <p className="max-w-sm text-xs leading-5 text-muted-foreground">Your listing is public immediately. It only shares the link, thumbnail and pitch—not your source code or private workspace.</p>
                  <Button type="submit" disabled={submitting}>{submitting ? "Publishing…" : "Publish to Showcase"}</Button>
                </div>
              </form>
            </section>
          </div>
        )}

        {projects.isLoading || submissions.isLoading ? (
          <div className="mt-10 text-sm text-muted-foreground">Loading projects…</div>
        ) : projects.error || submissions.error ? (
          <Card className="mt-10 p-6 text-sm text-muted-foreground">The showcase is temporarily unavailable. Please try again later.</Card>
        ) : hasContent ? (
          <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {(submissions.data ?? []).map(submission => (
              <Card key={submission.id} className="group overflow-hidden p-0 transition-colors hover:border-primary/40">
                <a href={submission.project_url} target="_blank" rel="noopener noreferrer" className="block">
                  <ShowcaseThumbnail src={submission.thumbnail_url} fallbackUrl={projectScreenshotUrl(submission.project_url)} alt={submission.title + " thumbnail"} />
                </a>
                <div className="p-5">
                  <div className="flex items-start justify-between gap-2">
                    <h2 className="font-display text-xl font-semibold">{submission.title}</h2>
                    {submission.category && <span className="shrink-0 rounded-full bg-secondary px-2 py-1 text-[10px] text-muted-foreground">{submission.category}</span>}
                  </div>
                  <p className="mt-2 line-clamp-4 text-sm leading-6 text-muted-foreground">{submission.pitch}</p>
                  <div className="mt-4 flex items-center justify-between gap-3">
                    <a href={submission.project_url} target="_blank" rel="noopener noreferrer" className="inline-flex min-w-0 items-center gap-1 text-sm font-semibold text-primary hover:underline">Open project <ExternalLink className="h-3.5 w-3.5"/></a>
                    {user?.id === submission.user_id && <button type="button" onClick={()=>void removeSubmission(submission)} className="rounded-md p-1.5 text-muted-foreground hover:bg-destructive/10 hover:text-destructive" title="Remove listing" aria-label={"Remove "+submission.title}><Trash2 className="h-4 w-4"/></button>}
                  </div>
                  <p className="mt-3 text-[11px] text-muted-foreground">Shared {formatDateOnly(submission.created_at)}</p>
                </div>
              </Card>
            ))}
            {(projects.data ?? []).map(project => (
              <Card key={project.id} className="group overflow-hidden p-0 transition-colors hover:border-primary/40">
                <Link to="/apps/$slug" params={{slug:project.slug??""}} className="block">
                  <ShowcaseThumbnail src={project.thumbnail_url} fallbackUrl={projectScreenshotUrl(project.deployment_url || `https://expertsteam.us.ci/apps/${encodeURIComponent(project.slug ?? "")}`)} alt={project.name + " live app preview"} />
                </Link>
                <div className="p-5">
                  <h2 className="font-display text-xl font-semibold">{project.name}</h2>
                  <p className="mt-2 text-xs text-muted-foreground">Built and published with ExpertsTeam · Updated {formatDateOnly(project.updated_at)}</p>
                  <Link to="/apps/$slug" params={{slug:project.slug??""}} className="mt-4 inline-flex items-center gap-1 text-sm font-semibold text-primary hover:underline">Open published app <ArrowUpRight className="h-4 w-4 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5"/></Link>
                </div>
              </Card>
            ))}
          </div>
        ) : (
          <Card className="mt-10 flex flex-col items-center px-6 py-14 text-center">
            <Rocket className="h-9 w-9 text-primary"/>
            <h2 className="mt-4 font-display text-xl font-semibold">Be the first to share a project</h2>
            <p className="mt-2 max-w-md text-sm leading-6 text-muted-foreground">Share any website, game, app, design, tool, GitHub project or creative work. Add a thumbnail and a short pitch to introduce it.</p>
            {user && <Button className="mt-5" onClick={()=>setSubmitOpen(true)}><ImagePlus className="mr-2 h-4 w-4"/> Share your project</Button>}
          </Card>
        )}
      </main>
    </PageShell>
  );
}
