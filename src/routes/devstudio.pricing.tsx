import { appUrl } from "@/lib/app-url";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Check, CreditCard, ShieldCheck, Smartphone, Sparkles, Zap } from "lucide-react";

import { PageShell } from "@/components/layout/page-shell";
import { StudioPlanCheckoutButton } from "@/components/studio-plan-checkout";
import { FlutterwavePaymentReturn } from "@/components/flutterwave-payment-return";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

export const Route = createFileRoute("/devstudio/pricing")({
  head: () => ({
    meta: [
      { name: "robots", content: "noindex, nofollow" },
      { title: "DevStudio Plans | ExpertsTeam" },
      { name: "description", content: "Manage your DevStudio AI building credits with affordable 30-day plans." },
      { property: "og:title", content: "DevStudio Plans | ExpertsTeam" },
      { property: "og:description", content: "Free, Starter and Pro plans for building and shipping software with ExpertsTeam." },
    ],
    links: [{ rel: "canonical", href: appUrl("/pricing") }],
  }),
  component: PricingPage,
});

const freeFeatures = [
  "100 free AI credits to get started",
  "Create and save software projects",
  "Code editor, terminal and browser preview when available",
  "GitHub, publishing, learning and community features",
];
const starterFeatures = [
  "25,000 AI credits for 30 days",
  "Full DevStudio project workspace",
  "AI-assisted code generation and editing",
  "Terminal, preview and project file persistence",
  "GitHub import and supported deployment integrations",
];
const proFeatures = [
  "100,000 AI credits for 30 days",
  "Everything in Starter",
  "Four times Starter's AI credit allowance",
  "More room for longer and larger AI build sessions",
  "Best value for frequent Dev Studio use",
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
    <main className="min-h-screen bg-[#080B12] text-slate-100">
      <div className="mb-8 flex items-center justify-between border-b border-slate-800 pb-4"><Link to="/devstudio" className="text-sm text-slate-400 hover:text-white">← Back to DevStudio</Link><span className="text-xs font-semibold text-blue-300">DEVSTUDIO</span></div>
      <FlutterwavePaymentReturn />
      <div className="mx-auto max-w-6xl px-4 py-12 sm:py-16">
        <header className="mx-auto max-w-3xl text-center">
          <span className="inline-flex items-center gap-2 rounded-full border border-primary/25 bg-primary/10 px-3 py-1.5 text-xs font-semibold text-primary">
            <Sparkles className="h-3.5 w-3.5" /> Dev Studio
          </span>
          <h1 className="mt-5 font-display text-4xl font-bold tracking-tight sm:text-6xl">
            Build more. <span className="brand-text">Pay less.</span>
          </h1>
          <p className="mx-auto mt-5 max-w-2xl text-base leading-7 text-muted-foreground">
            Start free or choose a 30-day plan when you need more AI building capacity.
          </p>
        </header>

        <section aria-label="Dev Studio plans" className="mt-10 grid gap-5 lg:grid-cols-3">
          <Card className="flex flex-col p-6 sm:p-7">
            <div className="flex items-center gap-2 text-sm font-semibold text-muted-foreground"><Zap className="h-4 w-4" /> FREE</div>
            <div className="mt-5 flex items-end gap-2">
              <span className="font-display text-5xl font-bold">$0</span>
              <span className="pb-1.5 text-sm text-muted-foreground">forever</span>
            </div>
            <p className="mt-3 text-sm leading-6 text-muted-foreground">The essentials to learn, collaborate and start building without a payment card.</p>
            <FeatureList items={freeFeatures} />
            <Button asChild variant="outline" className="mt-8 w-full"><Link to="/auth">Create free account</Link></Button>
          </Card>

          <Card className="flex flex-col border-primary/40 p-6 shadow-xl shadow-primary/5 sm:p-7">
            <div className="flex items-center gap-2 text-sm font-semibold text-primary"><Sparkles className="h-4 w-4" /> STARTER</div>
            <div className="mt-5 flex items-end gap-2">
              <span className="font-display text-5xl font-bold">$0.34</span>
              <span className="pb-1.5 text-sm text-muted-foreground">/ 30 days</span>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">500 RWF · local checkout amount</p>
            <p className="mt-3 text-sm leading-6 text-muted-foreground">A low-cost upgrade for builders who want more AI capacity.</p>
            <FeatureList items={starterFeatures} />
            <StudioPlanCheckoutButton planCode="starter" className="mt-8 w-full">Get Starter · 500 RWF</StudioPlanCheckoutButton>
          </Card>

          <Card className="flex flex-col p-6 sm:p-7">
            <div className="flex items-center gap-2 text-sm font-semibold text-primary"><Sparkles className="h-4 w-4" /> PRO</div>
            <div className="mt-5 flex items-end gap-2">
              <span className="font-display text-5xl font-bold">$0.68</span>
              <span className="pb-1.5 text-sm text-muted-foreground">/ 30 days</span>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">1,000 RWF · local checkout amount</p>
            <p className="mt-3 text-sm leading-6 text-muted-foreground">Four times the Starter AI allowance for frequent builders.</p>
            <FeatureList items={proFeatures} />
            <StudioPlanCheckoutButton planCode="pro" className="mt-8 w-full">Get Pro · 1,000 RWF</StudioPlanCheckoutButton>
          </Card>
        </section>

        <section aria-label="Payment methods" className="mt-8 grid gap-4 rounded-2xl border border-border bg-card/60 p-5 sm:grid-cols-[1fr_auto] sm:items-center sm:p-6">
          <div>
            <h2 className="font-semibold">Pay securely in Rwanda</h2>
            <p className="mt-1 text-sm leading-6 text-muted-foreground">Flutterwave checkout supports Rwanda mobile money and debit/credit cards. The available network options are shown on the secure payment page.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-muted-foreground">
            <span className="inline-flex items-center gap-1 rounded-lg border px-3 py-2"><Smartphone className="h-4 w-4" /> MTN Mobile Money</span>
            <span className="inline-flex items-center gap-1 rounded-lg border px-3 py-2"><Smartphone className="h-4 w-4" /> Airtel Money</span>
            <span className="inline-flex items-center gap-1 rounded-lg border px-3 py-2"><CreditCard className="h-4 w-4" /> Visa / Mastercard</span>
          </div>
        </section>

        <div className="mt-8 flex items-start gap-3 rounded-xl border border-border/70 p-4 text-sm text-muted-foreground">
          <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
          <p>USD amounts are rounded reference conversions. Rwanda checkout charges the exact local price shown in RWF. Plans last 30 days and do not auto-renew; renew when you choose. Payment is activated only after Flutterwave verifies the transaction.</p>
        </div>
      </main>
    </div>
  );
}
