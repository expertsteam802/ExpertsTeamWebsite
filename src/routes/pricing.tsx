import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowRight, Check, CreditCard, ShieldCheck, Smartphone, Sparkles, Zap } from "lucide-react";

import { PageShell } from "@/components/layout/page-shell";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

export const Route = createFileRoute("/pricing")({
  head: () => ({
    meta: [
      { title: "Dev Studio Plans | ExpertsTeam" },
      {
        name: "description",
        content:
          "Start building for free with ExpertsTeam Dev Studio, or choose an affordable monthly plan for more AI building capacity.",
      },
      { property: "og:title", content: "Dev Studio Plans | ExpertsTeam" },
      {
        property: "og:description",
        content: "Free, Starter and Pro access for building and shipping software with ExpertsTeam.",
      },
    ],
    links: [{ rel: "canonical", href: "https://expertsteam.giize.com/pricing" }],
  }),
  component: PricingPage,
});

const freeFeatures = [
  "Create and save software projects",
  "AI credits through verified partner rewards",
  "Code editor, terminal and browser preview when available",
  "GitHub import and project publishing tools",
  "Learning resources and developer community",
];

const starterFeatures = [
  "Everything in Free",
  "Planned monthly Dev Studio AI allowance",
  "Expanded room for iterative builds",
  "Priority access when capacity is available",
  "30-day plan period",
];

const proFeatures = [
  "Everything in Starter",
  "Higher monthly AI allowance",
  "More room for larger and longer builds",
  "Higher priority when build capacity is busy",
  "30-day plan period",
];

function FeatureList({ items }: { items: string[] }) {
  return (
    <ul className="mt-6 space-y-3">
      {items.map((feature) => (
        <li key={feature} className="flex items-start gap-2 text-sm leading-6">
          <Check className="mt-1 h-4 w-4 shrink-0 text-primary" />
          <span>{feature}</span>
        </li>
      ))}
    </ul>
  );
}

function PricingPage() {
  return (
    <PageShell>
      <main className="mx-auto max-w-6xl px-4 py-12 sm:py-16">
        <header className="mx-auto max-w-3xl text-center">
          <span className="inline-flex items-center gap-2 rounded-full border border-primary/25 bg-primary/10 px-3 py-1.5 text-xs font-semibold text-primary">
            <Sparkles className="h-3.5 w-3.5" /> Dev Studio
          </span>
          <h1 className="mt-5 font-display text-4xl font-bold tracking-tight sm:text-6xl">
            Build more. <span className="brand-text">Pay less.</span>
          </h1>
          <p className="mx-auto mt-5 max-w-2xl text-base leading-7 text-muted-foreground">
            Start free, earn credits through partner rewards, or choose a low-cost 30-day plan when you need more building capacity.
          </p>
        </header>

        <section aria-label="Dev Studio plans" className="mt-10 grid gap-5 lg:grid-cols-3">
          <Card className="flex flex-col p-6 sm:p-7">
            <div className="flex items-center gap-2 text-sm font-semibold text-muted-foreground">
              <Zap className="h-4 w-4" /> FREE
            </div>
            <div className="mt-5 flex items-end gap-2">
              <span className="font-display text-5xl font-bold">$0</span>
              <span className="pb-1.5 text-sm text-muted-foreground">forever</span>
            </div>
            <p className="mt-3 text-sm leading-6 text-muted-foreground">
              The essentials to learn, collaborate and start building without a payment card.
            </p>
            <FeatureList items={freeFeatures} />
            <Button asChild variant="outline" className="mt-8 w-full">
              <Link to="/auth">Create free account <ArrowRight className="ml-2 h-4 w-4" /></Link>
            </Button>
          </Card>

          <Card className="flex flex-col border-primary/35 p-6 shadow-xl shadow-primary/5 sm:p-7">
            <div className="flex items-center gap-2 text-sm font-semibold text-primary">
              <Sparkles className="h-4 w-4" /> STARTER
            </div>
            <div className="mt-5 flex items-end gap-2">
              <span className="font-display text-5xl font-bold">$0.34</span>
              <span className="pb-1.5 text-sm text-muted-foreground">/ 30 days</span>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">500 RWF reference price · USD display estimate</p>
            <p className="mt-3 text-sm leading-6 text-muted-foreground">
              An affordable step up for builders who use Dev Studio regularly.
            </p>
            <FeatureList items={starterFeatures} />
            <Button asChild className="mt-8 w-full">
              <Link to="/ai">Open Dev Studio <ArrowRight className="ml-2 h-4 w-4" /></Link>
            </Button>
          </Card>

          <Card className="flex flex-col p-6 sm:p-7">
            <div className="flex items-center gap-2 text-sm font-semibold text-primary">
              <Sparkles className="h-4 w-4" /> PRO
            </div>
            <div className="mt-5 flex items-end gap-2">
              <span className="font-display text-5xl font-bold">$0.68</span>
              <span className="pb-1.5 text-sm text-muted-foreground">/ 30 days</span>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">1,000 RWF reference price · USD display estimate</p>
            <p className="mt-3 text-sm leading-6 text-muted-foreground">
              More headroom for frequent building and larger development sessions.
            </p>
            <FeatureList items={proFeatures} />
            <Button asChild variant="outline" className="mt-8 w-full">
              <Link to="/ai">Open Dev Studio <ArrowRight className="ml-2 h-4 w-4" /></Link>
            </Button>
          </Card>
        </section>

        <section className="mt-8 grid gap-4 rounded-2xl border border-border bg-card/60 p-5 sm:grid-cols-[1fr_auto] sm:items-center sm:p-6">
          <div>
            <h2 className="font-semibold">Payment methods for Rwanda</h2>
            <p className="mt-1 text-sm leading-6 text-muted-foreground">
              Flutterwave supports MTN Mobile Money, Airtel Money and cards in Rwanda. Published local fees are 3.5% for mobile money and 4.8% for cards, before applicable taxes.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-muted-foreground">
            <span className="inline-flex items-center gap-1 rounded-lg border px-3 py-2"><Smartphone className="h-4 w-4" /> MTN MoMo</span>
            <span className="inline-flex items-center gap-1 rounded-lg border px-3 py-2"><Smartphone className="h-4 w-4" /> Airtel</span>
            <span className="inline-flex items-center gap-1 rounded-lg border px-3 py-2"><CreditCard className="h-4 w-4" /> Cards</span>
          </div>
        </section>

        <div className="mt-8 flex items-start gap-3 rounded-xl border border-border/70 p-4 text-sm text-muted-foreground">
          <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
          <p>
            USD prices are rounded reference conversions of 500 RWF and 1,000 RWF using the 18 Dec 2026 rate. The final checkout must confirm the live amount, provider fees and currency before payment. Starter and Pro are proposed tiers. Their separate entitlements and verified checkout must be activated before either paid plan is sold.
          </p>
        </div>

        <p className="mt-7 text-center text-xs leading-5 text-muted-foreground">
          Hosting, external AI providers and third-party infrastructure may have separate usage limits or charges.
        </p>
      </main>
    </PageShell>
  );
}
