import { appUrl } from "@/lib/app-url";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect } from "react";
import {
  ArrowRight,
  Braces,
  CheckCircle2,
  Code2,
  Cpu,
  Layers3,
  ShieldCheck,
  Sparkles,
  Users,
  Workflow,
} from "lucide-react";

import { PageShell } from "@/components/layout/page-shell";
import { VideoGrid, type VideoItem } from "@/components/video-grid";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { supabase } from "@/integrations/supabase/client";
import { resolvePublishedAppHost } from "@/lib/deployment.functions";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "ExpertsTeam Technologies | Custom Software & Digital Products" },
      {
        name: "description",
        content:
          "ExpertsTeam Technologies designs and develops custom software, websites, web applications and business systems. Explore our software services, products and DevStudio.",
      },
      { property: "og:title", content: "ExpertsTeam Technologies | Custom Software & Digital Products" },
      {
        property: "og:description",
        content:
          "Custom software, websites, web applications and business systems designed around real-world needs.",
      },
      { property: "og:url", content: appUrl("/") },
      { property: "og:image", content: appUrl("/logo.svg?v=20261228-1") },
      { property: "og:image:alt", content: "ExpertsTeam Technologies — custom software and digital products" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: "ExpertsTeam Technologies | Custom Software & Digital Products" },
      {
        name: "twitter:description",
        content:
          "Custom software, websites, web applications and business systems designed around real-world needs.",
      },
      { name: "twitter:image", content: appUrl("/logo.svg?v=20261228-1") },
    ],
    links: [{ rel: "canonical", href: appUrl("/") }],
  }),
  component: Index,
});

const SERVICES = [
  {
    number: "01",
    icon: Code2,
    title: "Custom software",
    description:
      "Purpose-built applications that fit your processes, users and business goals.",
    details: "Internal tools · Portals · Workflow systems",
  },
  {
    number: "02",
    icon: Layers3,
    title: "Websites & web apps",
    description:
      "Fast, responsive digital experiences built to communicate clearly and work reliably.",
    details: "Business websites · Web apps · Customer portals",
  },
  {
    number: "03",
    icon: Workflow,
    title: "Business systems",
    description:
      "Connected systems that organise information, reduce repetitive work and support better decisions.",
    details: "Dashboards · Management tools · Integrations",
  },
  {
    number: "04",
    icon: Sparkles,
    title: "Digital products",
    description:
      "Useful products and tools designed, developed and improved for real people.",
    details: "Product development · Prototypes · Improvements",
  },
];

const PRINCIPLES = [
  {
    icon: CheckCircle2,
    title: "Understand the problem",
    text: "We start with the people, goals and workflow behind the request.",
  },
  {
    icon: Braces,
    title: "Build with clarity",
    text: "The solution is shaped around maintainable technology and a clear user experience.",
  },
  {
    icon: ShieldCheck,
    title: "Test and hand over",
    text: "We review the result, address issues and make the next steps clear.",
  },
];

function Index() {
  const resolvePublishedHost = useServerFn(resolvePublishedAppHost);

  useEffect(() => {
    if (window.location.pathname !== "/") return;
    let active = true;
    const host = window.location.hostname.toLowerCase();
    void resolvePublishedHost({ data: { host } })
      .then((result) => {
        const slug = result?.slug;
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
      <main>
        <section className="relative isolate overflow-hidden border-b border-border/70">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -right-48 top-[-10rem] h-[34rem] w-[34rem] rounded-full bg-primary/10 blur-3xl"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -bottom-56 left-[18%] h-[30rem] w-[30rem] rounded-full bg-blue-500/10 blur-3xl"
          />
          <div className="relative mx-auto grid max-w-7xl items-center gap-12 px-4 pb-16 pt-16 sm:px-6 sm:pb-20 sm:pt-20 lg:grid-cols-[1.04fr_.96fr] lg:gap-14 lg:px-8 lg:pb-24 lg:pt-24">
            <div className="max-w-2xl">
              <div className="inline-flex items-center gap-2 rounded-full border border-primary/25 bg-primary/10 px-3.5 py-1.5 text-[11px] font-semibold tracking-[0.16em] text-primary">
                <span className="h-1.5 w-1.5 rounded-full bg-primary" />
                SOFTWARE ENGINEERING · DIGITAL PRODUCTS
              </div>
              <h1 className="mt-7 font-display text-[2.65rem] font-semibold leading-[1.06] tracking-[-0.055em] sm:text-6xl lg:text-[4.25rem]">
                Technology built around{" "}
                <span className="brand-text">your next move.</span>
              </h1>
              <p className="mt-6 max-w-xl text-base leading-8 text-muted-foreground sm:text-lg">
                ExpertsTeam Technologies is a software company creating custom software,
                websites, web applications and business systems that solve practical problems.
              </p>
              <div className="mt-8 flex flex-col gap-3 sm:flex-row">
                <Link to="/software">
                  <Button size="lg" className="h-12 w-full px-6 font-semibold sm:w-auto">
                    Discuss a project
                    <ArrowRight className="ml-2 h-4 w-4" />
                  </Button>
                </Link>
                <Link to="/showcase">
                  <Button size="lg" variant="outline" className="h-12 w-full px-6 sm:w-auto">
                    Explore our work
                  </Button>
                </Link>
              </div>
              <div className="mt-9 flex flex-wrap gap-x-6 gap-y-3 border-t border-border/70 pt-5 text-xs text-muted-foreground">
                <span className="inline-flex items-center gap-2">
                  <Code2 className="h-4 w-4 text-primary" /> Purpose-built software
                </span>
                <span className="inline-flex items-center gap-2">
                  <Cpu className="h-4 w-4 text-primary" /> Practical technology
                </span>
                <span className="inline-flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-primary" /> Built for real use
                </span>
              </div>
            </div>

            <div className="relative mx-auto w-full max-w-[620px]">
              <div className="absolute -inset-5 rounded-[2rem] bg-primary/10 blur-3xl" />
              <div className="relative overflow-hidden rounded-[1.6rem] border border-white/10 bg-[#080E1A] shadow-2xl shadow-black/40">
                <img
                  src="/experts-team-platform-visual.svg"
                  alt="A visual overview of the ExpertsTeam digital product and software ecosystem"
                  className="block h-auto w-full"
                  loading="eager"
                  fetchPriority="high"
                />
              </div>
              <div className="absolute -bottom-4 left-4 right-4 flex items-center justify-between gap-3 rounded-xl border border-border bg-card/95 px-4 py-3 shadow-xl backdrop-blur sm:left-8 sm:right-8">
                <div>
                  <p className="text-xs font-semibold text-foreground">From idea to working software</p>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">Plan · Design · Develop · Improve</p>
                </div>
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                  <Braces className="h-4 w-4" />
                </span>
              </div>
            </div>
          </div>
        </section>

        <section className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8 lg:py-20">
          <div className="flex flex-col justify-between gap-5 md:flex-row md:items-end">
            <div className="max-w-2xl">
              <p className="text-[11px] font-semibold tracking-[0.2em] text-primary">
                WHAT WE BUILD
              </p>
              <h2 className="mt-3 font-display text-3xl font-semibold tracking-tight sm:text-4xl">
                Software that makes work simpler.
              </h2>
              <p className="mt-4 text-sm leading-7 text-muted-foreground sm:text-base">
                Clear solutions for the tasks, services and experiences that matter to your
                organisation.
              </p>
            </div>
            <Link
              to="/software"
              className="inline-flex items-center gap-2 text-sm font-semibold text-primary hover:underline"
            >
              View software services <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
          <div className="mt-9 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {SERVICES.map((service) => (
              <Card
                key={service.number}
                className="group relative flex h-full flex-col gap-5 overflow-hidden border-border/80 bg-card/80 p-6 transition-all duration-200 hover:-translate-y-1 hover:border-primary/40"
              >
                <div className="flex items-center justify-between">
                  <span className="grid h-11 w-11 place-items-center rounded-xl border border-primary/20 bg-primary/10 text-primary">
                    <service.icon className="h-5 w-5" />
                  </span>
                  <span className="font-mono text-xs text-muted-foreground/60">{service.number}</span>
                </div>
                <div className="flex-1">
                  <h3 className="font-display text-lg font-semibold">{service.title}</h3>
                  <p className="mt-2 text-sm leading-6 text-muted-foreground">{service.description}</p>
                </div>
                <p className="border-t border-border/70 pt-4 text-[11px] leading-5 text-muted-foreground">
                  {service.details}
                </p>
              </Card>
            ))}
          </div>
        </section>

        <section className="border-y border-border/70 bg-surface/35">
          <div className="mx-auto grid max-w-7xl gap-10 px-4 py-16 sm:px-6 lg:grid-cols-[.85fr_1.15fr] lg:px-8 lg:py-20">
            <div className="max-w-lg">
              <p className="text-[11px] font-semibold tracking-[0.2em] text-primary">
                HOW WE WORK
              </p>
              <h2 className="mt-3 font-display text-3xl font-semibold tracking-tight sm:text-4xl">
                A clear path from challenge to solution.
              </h2>
              <p className="mt-4 text-sm leading-7 text-muted-foreground sm:text-base">
                Good software starts with understanding what needs to change. We keep the process
                practical, collaborative and focused on the result.
              </p>
              <Link to="/about" className="mt-6 inline-flex items-center gap-2 text-sm font-semibold text-primary hover:underline">
                More about ExpertsTeam <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
            <div className="grid gap-3">
              {PRINCIPLES.map((principle, index) => (
                <div
                  key={principle.title}
                  className="flex gap-4 rounded-xl border border-border/80 bg-card/70 p-5"
                >
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                    <principle.icon className="h-5 w-5" />
                  </span>
                  <div>
                    <p className="text-[10px] font-semibold tracking-[0.16em] text-primary">
                      STEP 0{index + 1}
                    </p>
                    <h3 className="mt-1 font-display text-base font-semibold">{principle.title}</h3>
                    <p className="mt-1 text-sm leading-6 text-muted-foreground">{principle.text}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8 lg:py-20">
          <div className="flex flex-col gap-5 md:flex-row md:items-end md:justify-between">
            <div className="max-w-2xl">
              <p className="text-[11px] font-semibold tracking-[0.2em] text-primary">
                OUR DIGITAL ECOSYSTEM
              </p>
              <h2 className="mt-3 font-display text-3xl font-semibold tracking-tight sm:text-4xl">
                Products and spaces from ExpertsTeam.
              </h2>
              <p className="mt-4 text-sm leading-7 text-muted-foreground sm:text-base">
                Alongside custom software services, we develop products and community spaces that
                help people build, connect and collaborate.
              </p>
            </div>
          </div>
          <div className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <Link to="/devstudio" className="group rounded-xl border border-border bg-card/70 p-5 transition-colors hover:border-primary/40">
              <Sparkles className="h-5 w-5 text-primary" />
              <h3 className="mt-3 font-display text-base font-semibold">DevStudio</h3>
              <p className="mt-1 text-sm leading-6 text-muted-foreground">Plan, build, edit and preview software projects in one workspace.</p>
              <span className="mt-4 inline-flex items-center gap-2 text-xs font-semibold text-primary">Explore DevStudio <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-1" /></span>
            </Link>
            <Link to="/community" className="group rounded-xl border border-border bg-card/70 p-5 transition-colors hover:border-primary/40">
              <Users className="h-5 w-5 text-primary" />
              <h3 className="mt-3 font-display text-base font-semibold">Community</h3>
              <p className="mt-1 text-sm leading-6 text-muted-foreground">Connect with people, exchange ideas and share projects.</p>
              <span className="mt-4 inline-flex items-center gap-2 text-xs font-semibold text-primary">Visit community <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-1" /></span>
            </Link>
            <Link to="/showcase" className="group rounded-xl border border-border bg-card/70 p-5 transition-colors hover:border-primary/40">
              <Layers3 className="h-5 w-5 text-primary" />
              <h3 className="mt-3 font-display text-base font-semibold">Project showcase</h3>
              <p className="mt-1 text-sm leading-6 text-muted-foreground">Discover projects and digital work shared by the community.</p>
              <span className="mt-4 inline-flex items-center gap-2 text-xs font-semibold text-primary">View projects <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-1" /></span>
            </Link>
          </div>
        </section>

        {videos && videos.length > 0 && (
          <section className="border-y border-border/70 bg-surface/35">
            <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8">
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div>
                  <p className="text-[11px] font-semibold tracking-[0.2em] text-primary">INSIGHTS & UPDATES</p>
                  <h2 className="mt-3 font-display text-3xl font-semibold tracking-tight sm:text-4xl">
                    Ideas, explained and demonstrated.
                  </h2>
                  <p className="mt-3 max-w-xl text-sm leading-6 text-muted-foreground">
                    Watch the latest videos from the ExpertsTeam creator community.
                  </p>
                </div>
                <Link to="/videos" className="inline-flex items-center gap-2 text-sm font-semibold text-primary hover:underline">
                  Browse videos <ArrowRight className="h-4 w-4" />
                </Link>
              </div>
              <div className="mt-8">
                <VideoGrid videos={videos} />
              </div>
            </div>
          </section>
        )}

        <section className="px-4 py-16 sm:px-6 lg:px-8 lg:py-20">
          <div className="relative mx-auto max-w-7xl overflow-hidden rounded-2xl border border-primary/25 bg-card px-6 py-10 sm:px-10 lg:flex lg:items-center lg:justify-between lg:gap-10 lg:px-12">
            <div aria-hidden="true" className="pointer-events-none absolute -right-24 -top-32 h-72 w-72 rounded-full bg-primary/10 blur-3xl" />
            <div className="relative max-w-2xl">
              <p className="text-[11px] font-semibold tracking-[0.2em] text-primary">LET'S BUILD SOMETHING USEFUL</p>
              <h2 className="mt-3 font-display text-3xl font-semibold tracking-tight sm:text-4xl">
                Have a project in mind?
              </h2>
              <p className="mt-3 text-sm leading-7 text-muted-foreground sm:text-base">
                Tell us what you are trying to achieve. We can review the requirements and discuss
                a practical way forward.
              </p>
            </div>
            <div className="relative mt-7 flex shrink-0 flex-col gap-3 sm:flex-row lg:mt-0">
              <Link to="/software">
                <Button size="lg" className="w-full sm:w-auto">Start a project <ArrowRight className="ml-2 h-4 w-4" /></Button>
              </Link>
              <Link to="/contact">
                <Button size="lg" variant="outline" className="w-full sm:w-auto">Contact us</Button>
              </Link>
            </div>
          </div>
          <p className="mx-auto mt-6 max-w-7xl text-center text-xs text-muted-foreground">
            ExpertsTeam Technologies · Software engineering and digital products
          </p>
        </section>
      </main>
    </PageShell>
  );
}
