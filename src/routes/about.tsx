import { appUrl } from "@/lib/app-url";
import { createFileRoute, Link } from "@tanstack/react-router";

import { PageShell } from "@/components/layout/page-shell";
import { Card } from "@/components/ui/card";

export const Route = createFileRoute("/about")({
  head: () => ({
    meta: [
      { title: "About ExpertsTeam Technologies | Software & Digital Products" },
      {
        name: "description",
        content:
          "Meet ExpertsTeam Technologies: a technology company creating custom software, websites, business systems and digital products, with learning and community experiences.",
      },
      { property: "og:title", content: "About ExpertsTeam Technologies" },
      {
        property: "og:description",
        content: "Our company, software services, digital products and technology ecosystem.",
      },
    ],
    links: [{ rel: "canonical", href: appUrl("/about") }],
  }),
  component: AboutPage,
});

function AboutPage() {
  return (
    <PageShell>
      <main className="mx-auto max-w-5xl px-4 py-12 sm:py-16">
        <section className="max-w-3xl">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-primary">About the company</p>
          <h1 className="mt-3 font-display text-4xl font-bold tracking-tight sm:text-5xl">
            Technology that moves ideas forward.
          </h1>
          <p className="mt-5 text-lg leading-8 text-muted-foreground">
            ExpertsTeam Technologies is a technology company focused on building useful digital
            products, custom software and connected online experiences. We bring together software
            development, practical technology resources, learning and community in one growing
            ecosystem.
          </p>
        </section>
        <section className="mt-10 grid gap-4 sm:grid-cols-2" aria-label="What ExpertsTeam does">
          <Card className="p-6">
            <h2 className="font-display text-xl font-semibold">Software solutions</h2>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              Websites, business systems, dashboards and custom applications designed around
              real requirements and workflows.
            </p>
          </Card>
          <Card className="p-6">
            <h2 className="font-display text-xl font-semibold">Digital products</h2>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              Practical online tools and products that make it easier to create, work, learn and share.
            </p>
          </Card>
          <Card className="p-6">
            <h2 className="font-display text-xl font-semibold">Learning and resources</h2>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              Tutorials, coding lessons, videos and useful downloads that support continuous
              learning and hands-on progress.
            </p>
          </Card>
          <Card className="p-6">
            <h2 className="font-display text-xl font-semibold">Community and collaboration</h2>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              A place for learners and creators to exchange ideas, ask questions and share projects.
            </p>
          </Card>
        </section>
        <section className="mt-10 rounded-2xl border border-border bg-card p-6 sm:p-8">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-primary">Our product ecosystem</p>
          <h2 className="mt-2 font-display text-2xl font-bold">Products built under ExpertsTeam</h2>
          <p className="mt-3 max-w-3xl text-sm leading-7 text-muted-foreground">
            DevStudio is one of the products developed by ExpertsTeam Technologies. It provides
            an integrated environment for creating and improving software projects. It sits
            alongside our wider software services, learning resources, community and digital
            products—not in place of the company itself.
          </p>
        </section>
        <div className="mt-10 flex flex-wrap gap-4 text-sm">
          <Link to="/software" className="font-semibold text-primary hover:underline">Explore software services</Link>
          <Link to="/explore" className="font-semibold text-primary hover:underline">Discover our products</Link>
          <Link to="/contact" className="font-semibold text-primary hover:underline">Contact the team</Link>
        </div>
      </main>
    </PageShell>
  );
}
