import { appUrl } from "@/lib/app-url";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect } from "react";
import {
  ArrowRight,
  Braces,
  Code2,
  Compass,
  Cpu,
  Gamepad2,
  GraduationCap,
  Sparkles,
  Users,
  WandSparkles,
} from "lucide-react";

import { PageShell } from "@/components/layout/page-shell";
import { VideoGrid, type VideoItem } from "@/components/video-grid";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useSiteSettings } from "@/hooks/use-site-settings";
import { supabase } from "@/integrations/supabase/client";
import { resolvePublishedAppHost } from "@/lib/deployment.functions";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "ExpertsTeam Technologies | Software Development & Digital Products" },
      {
        name: "description",
        content: "ExpertsTeam Technologies builds custom software, websites, business systems and digital products, alongside learning resources and community experiences.",
      },
      { property: "og:title", content: "ExpertsTeam Technologies | Software Solutions & Digital Products" },
      {
        property: "og:description",
        content:
          "Explore custom software development, digital products, technology services and the ExpertsTeam learning and creator ecosystem.",
      },
      { property: "og:url", content: appUrl("/") },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: "ExpertsTeam Technologies | Digital Products & Software" },
      {
        name: "twitter:description",
        content: "Discover software solutions, digital products, learning resources and community experiences from ExpertsTeam Technologies.",
      },
      { property: "og:image", content: appUrl("/experts-team-brand.svg?v=20261121-3") },
      { name: "twitter:image", content: appUrl("/experts-team-brand.svg?v=20261121-3") },
    ],
    links: [{ rel: "canonical", href: appUrl("/") }],
  }),
  component: Index,
});

const CAPABILITIES = [
  {
    icon: Code2,
    number: "01",
    title: "Software solutions that move work forward.",
    body: "Plan and build websites, business systems, dashboards and custom applications around real needs.",
    tag: "SOFTWARE DEVELOPMENT",
  },
  {
    icon: Gamepad2,
    number: "02",
    title: "Explore digital products.",
    body: "Discover practical digital tools, apps, games and resources from the ExpertsTeam ecosystem.",
    tag: "DIGITAL PRODUCTS",
  },
  {
    icon: Users,
    number: "03",
    title: "Learn and connect.",
    body: "Build skills with practical learning resources and connect with a community of learners and creators.",
    tag: "LEARNING & COMMUNITY",
  },
  {
    icon: WandSparkles,
    number: "04",
    title: "Build with DevStudio.",
    body: "DevStudio is an ExpertsTeam product for planning, building, testing and improving software projects.",
    tag: "DEVELOPMENT PRODUCT",
  },
];

function Index() {
  const settings = useSiteSettings();
  const resolvePublishedHost = useServerFn(resolvePublishedAppHost);

  useEffect(() => {
    if (window.location.pathname !== "/") return;
    let active = true;
    const host = window.location.hostname.toLowerCase();
    void resolvePublishedHost({ data: { host } })
      .then(({ slug }) => {
        if (active && slug) window.location.replace("/apps/" + encodeURIComponent(slug));
      })
      .catch((error) => {
        console.error("[ExpertsTeam published app routing] Could not resolve this hostname:", error);
      });
    return () => {
      active = false;
    };
  }, [resolvePublishedHost]);

  const { data: videos } = useQuery({
    queryKey: ["videos", "featured"],
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("videos")
        .select("*, profiles(username, display_name)")
        .order("created_at", { ascending: false })
        .limit(3);
      if (error) throw error;
      return data as VideoItem[];
    },
  });

  return (
    <PageShell>
      <section className="hero-surface relative isolate overflow-hidden border-b border-border/60">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-32 top-10 h-96 w-96 rounded-full bg-primary/10 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -left-40 bottom-0 h-80 w-80 rounded-full bg-accent/10 blur-3xl"
        />
        <div className="relative mx-auto grid max-w-7xl items-center gap-12 px-4 pb-20 pt-16 sm:px-6 lg:grid-cols-[1.02fr_0.98fr] lg:gap-14 lg:px-8 lg:pb-28 lg:pt-24">
          <div className="animate-rise space-y-7">
            <div className="inline-flex items-center gap-2 rounded-full border border-primary/25 bg-primary/10 px-3.5 py-1.5 text-xs font-semibold tracking-wide text-primary">
              <span className="relative flex h-2 w-2">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary opacity-50" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-primary" />
              </span>
              LEARN · CODE · PLAY · CREATE
            </div>

            <div className="space-y-5">
              <h1 className="max-w-3xl font-display text-5xl font-bold leading-[1.04] tracking-tight sm:text-6xl lg:text-7xl">
                Building digital solutions
                <br />
                <span className="brand-text">for a connected world.</span>

              </h1>
              <p className="max-w-xl text-base leading-8 text-muted-foreground sm:text-lg">
                ExpertsTeam Technologies designs and builds software, digital products and online experiences for people, businesses and communities. Explore our services, products and learning ecosystem.
              </p>
            </div>

            <div className="flex flex-col gap-3 sm:flex-row">
              <Link to="/explore">
                <Button
                  size="lg"
                  className="group h-12 w-full px-6 text-sm font-semibold sm:w-auto"
                >
                  <Compass className="mr-2 h-4 w-4" />
                  Discover our products
                  <ArrowRight className="ml-2 h-4 w-4 transition-transform group-hover:translate-x-1" />
                </Button>
              </Link>
              <Link to="/software">
                <Button size="lg" variant="outline" className="h-12 w-full px-6 text-sm font-semibold sm:w-auto">
                  Explore our services <ArrowRight className="ml-2 h-4 w-4" />
                </Button>
              </Link>
              <Link to="/devstudio">
                <Button size="lg" variant="outline" className="h-12 w-full px-6 sm:w-auto">
                  <Sparkles className="mr-2 h-4 w-4" />
                  Open DevStudio
                </Button>
              </Link>
            </div>

            <div className="flex flex-wrap items-center gap-x-6 gap-y-3 border-t border-border/60 pt-5 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-2">
                <Cpu className="h-4 w-4 text-primary" /> Developer tools
              </span>
              <span className="inline-flex items-center gap-2">
                <Braces className="h-4 w-4 text-primary" /> Real editable code
              </span>
              <span className="inline-flex items-center gap-2">
                <Compass className="h-4 w-4 text-primary" /> Learn as you build
              </span>
            </div>
          </div>

          <div className="animate-float relative mx-auto w-full max-w-2xl">
            <div className="absolute -inset-5 rounded-[2rem] bg-gradient-to-br from-primary/20 via-transparent to-amber-400/10 blur-2xl" />
            <div className="relative overflow-hidden rounded-[2rem] border border-border bg-card shadow-2xl shadow-black/40 ring-1 ring-white/10">
              <img
                src="/experts-team-platform-visual.svg"
                alt="ExpertsTeam platform overview showing developer projects, learning, community and personal files"
                className="block h-auto w-full"
                loading="eager"
              />
            </div>
            <div className="absolute -bottom-5 -left-3 hidden items-center gap-2 rounded-2xl border border-border bg-card/95 px-4 py-3 shadow-xl backdrop-blur sm:flex">
              <span className="grid h-9 w-9 place-items-center rounded-xl bg-primary/10 text-primary">
                <Users className="h-4 w-4" />
              </span>
              <span>
                <span className="block text-xs font-semibold">More than a coding studio</span>
                <span className="block text-[10px] text-muted-foreground">
                  Learn · Connect · Create · Share
                </span>
              </span>
            </div>
          </div>
        </div>
      </section>
      <section className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8 lg:py-20">
        <div className="mx-auto max-w-2xl text-center">
          <span className="text-xs font-semibold tracking-[0.22em] text-primary">
            ONE PLATFORM, MANY WAYS TO GROW
          </span>
          <h2 className="mt-3 font-display text-3xl font-bold sm:text-4xl">
            Everything you need to keep creating.
          </h2>
          <p className="mt-4 text-sm leading-7 text-muted-foreground sm:text-base">
            A connected creative workflow — from the first rough idea to the details that make a
            project yours.
          </p>
        </div>
        <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {CAPABILITIES.map((item) => (
            <Card
              key={item.number}
              className="group relative overflow-hidden gap-4 p-6 transition-all duration-300 hover:-translate-y-1 hover:glow-panel"
            >
              <div className="flex items-center justify-between">
                <span className="grid h-11 w-11 place-items-center rounded-2xl bg-primary/10 text-primary transition-colors group-hover:bg-primary group-hover:text-primary-foreground">
                  <item.icon className="h-5 w-5" />
                </span>
                <span className="font-display text-sm text-muted-foreground/50">{item.number}</span>
              </div>
              <div>
                <p className="text-[9px] font-bold tracking-[0.18em] text-primary">{item.tag}</p>
                <h3 className="mt-2 font-display text-lg font-semibold">{item.title}</h3>
                <p className="mt-2 text-sm leading-6 text-muted-foreground">{item.body}</p>
              </div>
            </Card>
          ))}
        </div>
      </section>

      <section className="border-y border-border/60 bg-surface/40">
        <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8 lg:py-20">
          <div className="max-w-2xl">
            <span className="text-xs font-semibold tracking-[0.22em] text-primary">
              THE EXPERTSTEAM ECOSYSTEM
            </span>
            <h2 className="mt-3 font-display text-3xl font-bold sm:text-4xl">
              One company. Many ways to move forward.
            </h2>
            <p className="mt-4 text-sm leading-7 text-muted-foreground sm:text-base">
              Learn new skills, meet people, discover useful digital content and build your ideas.
              Explore the parts of ExpertsTeam that help you learn, create and connect.
            </p>
          </div>
          <div className="mt-9 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[
              { icon: GraduationCap, title: "Learning", text: "Practical lessons and coding resources.", to: "/learn" },
              { icon: Users, title: "Community", text: "Share ideas and learn with others.", to: "/community" },
              { icon: Gamepad2, title: "Games & downloads", text: "Explore games, apps and useful files.", to: "/entertainment" },
              { icon: Sparkles, title: "DevStudio", text: "Build and improve software projects.", to: "/devstudio" },
            ].map((item) => (
              <Link key={item.title} to={item.to} className="group rounded-2xl border border-border bg-card p-5 transition-all hover:-translate-y-1 hover:border-primary/40 hover:glow-panel">
                <item.icon className="h-6 w-6 text-primary" />
                <h3 className="mt-4 font-display text-base font-semibold">{item.title}</h3>
                <p className="mt-2 text-xs leading-5 text-muted-foreground">{item.text}</p>
                <span className="mt-4 inline-flex items-center gap-1 text-xs font-semibold text-primary">Explore <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-1" /></span>
              </Link>
            ))}
          </div>
        </div>
      </section>

      {videos && videos.length > 0 && (
        <section className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <span className="text-xs font-semibold tracking-[0.22em] text-primary">
                FROM THE CREATOR
              </span>
              <h2 className="mt-2 font-display text-3xl font-bold sm:text-4xl">
                Watch. Learn. Get inspired.
              </h2>
              <p className="mt-2 max-w-xl text-sm text-muted-foreground">
                Explore the latest videos and practical ideas from the ExpertsTeam creator
                community.
              </p>
            </div>
            <Link
              to="/videos"
              className="inline-flex items-center gap-2 text-sm font-semibold text-primary hover:underline"
            >
              Browse all videos <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
          <div className="mt-8">
            <VideoGrid videos={videos} />
          </div>
        </section>
      )}
      <section className="border-y border-border/60 bg-surface/40 px-4 py-14 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-4xl">
          <p className="text-xs font-semibold tracking-[0.22em] text-primary">
            ONE COMMUNITY. MANY WAYS TO CREATE.
          </p>
          <h2 className="mt-3 font-display text-2xl font-bold sm:text-3xl">
            Welcome to ExpertsTeam
          </h2>
          <p className="mt-4 text-sm leading-7 text-muted-foreground sm:text-base">
            Learn programming, explore practical tutorials, share questions with the community,
            build websites and apps, and discover free games, apps and downloadable resources.
            Whether you are just starting or already creating, ExpertsTeam gives you useful tools
            and a place to grow.
          </p>
          <p className="mt-3 text-sm leading-7 text-muted-foreground sm:text-base">
            Start with{" "}
            <Link to="/learn" className="font-medium text-primary hover:underline">
              coding lessons
            </Link>
            , browse{" "}
            <Link to="/entertainment" className="font-medium text-primary hover:underline">
              free games, apps and files
            </Link>
            , meet creators in the{" "}
            <Link to="/community" className="font-medium text-primary hover:underline">
              community
            </Link>
            , or open{" "}
            <Link to="/devstudio" className="font-medium text-primary hover:underline">
              DevStudio
            </Link>{" "}
            when you want help building.
          </p>
        </div>
      </section>
      <section className="px-4 pb-20 sm:px-6 lg:px-8">
        <div className="relative mx-auto max-w-7xl overflow-hidden rounded-3xl border border-primary/20 bg-gradient-to-br from-primary/15 via-card to-accent/10 p-8 sm:p-12 lg:p-14">
          <div className="absolute -right-12 -top-24 h-64 w-64 rounded-full bg-primary/10 blur-3xl" />
          <div className="relative flex flex-col items-start justify-between gap-8 md:flex-row md:items-center">
            <div className="max-w-2xl">
              <span className="inline-flex items-center gap-2 text-xs font-semibold tracking-[0.2em] text-primary">
                <Gamepad2 className="h-4 w-4" /> THE NEXT CHAPTER IS YOURS
              </span>
              <h2 className="mt-3 font-display text-3xl font-bold sm:text-4xl">
                Curious what you could make?
              </h2>
              <p className="mt-3 text-sm leading-7 text-muted-foreground sm:text-base">
                Step into ExpertsTeam, explore the tools and turn that idea you have been thinking
                about into your next project.
              </p>
            </div>
            <div className="flex shrink-0 flex-col gap-3 sm:flex-row">
              <Link to="/auth">
                <Button size="lg" className="w-full sm:w-auto">
                  Create your account <ArrowRight className="ml-2 h-4 w-4" />
                </Button>
              </Link>
              <Link to="/community">
                <Button size="lg" variant="outline" className="w-full sm:w-auto">
                  <Users className="mr-2 h-4 w-4" /> Meet the community
                </Button>
              </Link>
            </div>
          </div>
        </div>
      </section>
    </PageShell>
  );
}
