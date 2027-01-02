import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, Coins, Gift } from "lucide-react";

import { CreditRewardsPanel } from "@/components/credit-rewards-panel";
import { CreditTopupPanel } from "@/components/credit-topup-panel";
import { PageShell } from "@/components/layout/page-shell";
import { Card } from "@/components/ui/card";
import { useAuth } from "@/hooks/use-auth";
import { useStudioUsage } from "@/hooks/use-studio-usage";
import { resetText } from "@/components/studio/studio-usage";

export const Route = createFileRoute("/_authenticated/earn")({
  head: () => ({
    meta: [
      { title: "Credits | ExpertsTeam" },
      { name: "description", content: "Manage your ExpertsTeam credits, daily rewards and referrals." },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: CreditsPage,
});

function CreditsPage() {
  const { profile } = useAuth();
  const usage = useStudioUsage().data;

  return (
    <PageShell>
      <main className="mx-auto max-w-6xl space-y-7 px-4 py-8 sm:py-12">
        <Link to="/dashboard" className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="h-4 w-4" /> Back to dashboard
        </Link>
        <section className="grid gap-5 md:grid-cols-[1fr_auto] md:items-center">
          <div>
            <span className="inline-flex items-center gap-2 rounded-full border border-primary/25 bg-primary/10 px-3 py-1 text-xs font-semibold text-primary">
              <Gift className="h-3.5 w-3.5" /> Member rewards
            </span>
            <h1 className="mt-4 font-display text-3xl font-bold sm:text-4xl">Your credits</h1>
            <p className="mt-3 max-w-2xl text-sm leading-6 text-muted-foreground">
              You get free credits to build with every day. Extra credits from check-ins, friends or a plan are used after them and never expire.
            </p>
          </div>
          <Card className="min-w-44 border-primary/25 bg-background/80 p-5">
            <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground"><Coins className="h-4 w-4 text-primary" /> {usage && !usage.unlimited ? "Ready to use now" : "Extra credits"}</div>
            <p className="mt-2 font-display text-4xl font-bold tabular-nums">{(usage && !usage.unlimited ? usage.available : profile?.ai_credits ?? 0).toLocaleString("en-US")}</p>
            {usage && !usage.unlimited && <p className="mt-2 text-xs leading-5 text-muted-foreground">{usage.dailyLeft} of today's {usage.dailyLimit}, plus {usage.balance.toLocaleString("en-US")} extra.<br />Today's fill up again {resetText(usage.resetsAt)}.</p>}
          </Card>
        </section>
        <CreditRewardsPanel />
        <CreditTopupPanel />
      </main>
    </PageShell>
  );
}
