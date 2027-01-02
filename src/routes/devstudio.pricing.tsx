import type { ReactNode } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";

import { FlutterwavePaymentReturn } from "@/components/flutterwave-payment-return";
import { CreditCosts, PlanCards, UsageMeters } from "@/components/studio/studio-usage";
import { useStudioUsage } from "@/hooks/use-studio-usage";
import { appUrl } from "@/lib/app-url";
import { formatMinutes, STUDIO_PLANS } from "@/lib/studio-plans";

const description = `Build websites and apps by describing them. ${STUDIO_PLANS.free.dailyCredits} free credits every day, and paid plans from ${STUDIO_PLANS.starter.priceUsd} to ${STUDIO_PLANS.pro.priceUsd} for 30 days.`;

export const Route = createFileRoute("/devstudio/pricing")({
  head: () => ({
    meta: [
      { name: "robots", content: "noindex, nofollow" },
      { title: "DevStudio plans and credits | ExpertsTeam" },
      { name: "description", content: description },
      { property: "og:title", content: "DevStudio plans and credits | ExpertsTeam" },
      { property: "og:description", content: description },
    ],
    links: [{ rel: "canonical", href: appUrl("/devstudio/pricing") }],
  }),
  component: PricingPage,
});

const comparison = [
  {
    label: "Building for free",
    ours: `${STUDIO_PLANS.free.dailyCredits} credits every day`,
    lovable: "5 credits a day, at most 30 a month",
    bolt: "300K tokens a day, at most 1M a month",
  },
  {
    label: "First paid plan",
    ours: `${STUDIO_PLANS.starter.priceUsd} for 30 days`,
    lovable: "$25 a month",
    bolt: "$25 a month",
  },
  {
    label: "Remove the builder's badge from your app",
    ours: `From ${STUDIO_PLANS.starter.priceUsd}`,
    lovable: "From $25 a month",
    bolt: "From $25 a month",
  },
];

const questions: Array<[string, ReactNode]> = [
  [
    "What is a credit?",
    "One credit is one thing you ask the builder to make or change. It does not matter how long the text is.",
  ],
  [
    "What happens when today's credits are used up?",
    "Your app stays online and you can still edit, preview, publish and ask questions. New credits arrive the next day. Extra credits from a plan, a daily check-in or an invited friend are used only after today's credits.",
  ],
  [
    "What is shared machine time?",
    <>
      Most people never need it. The chat builder and the preview run without it. It is for the
      advanced agent, which works in a real computer in the cloud. Free includes{" "}
      {formatMinutes(STUDIO_PLANS.free.machineMinutes)} a month on our machine. You can also connect
      your own GitHub, InstaBox or Upstash account, and that time is not counted here. All members
      share a monthly limit on our machines, so they can be full at the end of a month.
    </>,
  ],
  [
    "Does a plan renew by itself?",
    "No. A plan lasts 30 days and then you are back on Free, without a new payment. Your apps and your extra credits stay. If you pay again early, the 30 days are added to the time you have left.",
  ],
  [
    "How do I pay?",
    "With MTN Mobile Money, Airtel Money, Visa or Mastercard, through Flutterwave. You pay the amount in RWF. The dollar amounts are rounded. The plan starts when Flutterwave confirms the payment.",
  ],
];

function MyUsage() {
  const usage = useStudioUsage();
  if (!usage.data) return null;
  return (
    <section
      aria-labelledby="plan-usage"
      className="mt-12 rounded-2xl border border-[#26364D] bg-[#0F1726] p-5 sm:p-6"
    >
      <div className="grid gap-6 md:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] md:gap-10">
        <div>
          <h2 id="plan-usage" className="text-lg font-semibold text-white">
            Your usage
          </h2>
          <p className="mt-2 text-sm leading-6 text-[#A9B6C9]">
            You are on {usage.data.planName}
            {usage.data.expiresAt
              ? ` until ${new Date(usage.data.expiresAt).toLocaleDateString(undefined, { day: "numeric", month: "long" })}`
              : ""}
            . You can{" "}
            <Link to="/earn" className="text-[#93C5FD] underline underline-offset-2">
              earn more credits
            </Link>{" "}
            for free.
          </p>
        </div>
        <UsageMeters usage={usage.data} />
      </div>
    </section>
  );
}

function PricingPage() {
  return (
    <main className="min-h-screen bg-[#080B12] text-slate-100">
      <header className="flex h-[52px] items-center border-b border-[#1E293B] px-4 sm:px-7">
        <Link
          to="/devstudio"
          className="inline-flex items-center gap-2 text-sm text-[#A9B6C9] hover:text-white"
        >
          <ArrowLeft size={15} aria-hidden /> DevStudio
        </Link>
      </header>
      <FlutterwavePaymentReturn />
      <div className="mx-auto max-w-5xl px-4 pb-20 pt-12 sm:px-6 sm:pt-16">
        <h1 className="max-w-2xl text-balance text-3xl font-semibold leading-tight tracking-tight text-white sm:text-5xl">
          Build free every day. The biggest plan is {STUDIO_PLANS.pro.priceUsd}.
        </h1>
        <p className="mt-4 max-w-2xl text-base leading-7 text-[#A9B6C9]">
          Free has everything you need to make an app and put it online. Pay only if you want to
          build more each day.
        </p>

        <div className="mt-10">
          <PlanCards />
        </div>

        <MyUsage />

        <div className="mt-16 grid gap-12 md:grid-cols-2">
          <section aria-labelledby="plan-costs">
            <h2 id="plan-costs" className="text-xl font-semibold text-white">
              What uses credits
            </h2>
            <div className="mt-4">
              <CreditCosts />
            </div>
          </section>
          <section aria-labelledby="plan-compare">
            <h2 id="plan-compare" className="text-xl font-semibold text-white">
              Next to Lovable and Bolt
            </h2>
            <div className="mt-4 divide-y divide-[#1E293B]">
              {comparison.map((row) => (
                <div key={row.label} className="py-3">
                  <h3 className="text-sm font-medium text-white">{row.label}</h3>
                  <dl className="mt-2 grid grid-cols-3 gap-3 text-[13px] leading-5">
                    <div>
                      <dt className="text-[11px] text-[#93C5FD]">DevStudio</dt>
                      <dd className="text-white">{row.ours}</dd>
                    </div>
                    <div>
                      <dt className="text-[11px] text-[#94A3B8]">Lovable</dt>
                      <dd className="text-[#CBD5E1]">{row.lovable}</dd>
                    </div>
                    <div>
                      <dt className="text-[11px] text-[#94A3B8]">Bolt</dt>
                      <dd className="text-[#CBD5E1]">{row.bolt}</dd>
                    </div>
                  </dl>
                </div>
              ))}
            </div>
            <p className="mt-3 text-xs leading-5 text-[#94A3B8]">
              Checked in January 2027 for{" "}
              <a
                href="https://costgoat.com/pricing/lovable"
                target="_blank"
                rel="noreferrer"
                className="underline underline-offset-2 hover:text-white"
              >
                Lovable
              </a>{" "}
              and{" "}
              <a
                href="https://bolt.new/pricing"
                target="_blank"
                rel="noreferrer"
                className="underline underline-offset-2 hover:text-white"
              >
                Bolt
              </a>
              . Prices can change, and credits and tokens are not the same unit.
            </p>
          </section>
        </div>

        <section aria-labelledby="plan-questions" className="mt-16">
          <h2 id="plan-questions" className="text-xl font-semibold text-white">
            Questions
          </h2>
          <div className="mt-4 divide-y divide-[#1E293B] border-y border-[#1E293B]">
            {questions.map(([question, answer]) => (
              <details key={question} className="group py-4">
                <summary className="cursor-pointer text-sm font-medium text-white marker:text-[#60A5FA]">
                  {question}
                </summary>
                <p className="mt-2 max-w-2xl text-sm leading-6 text-[#A9B6C9]">{answer}</p>
              </details>
            ))}
          </div>
        </section>
      </div>
    </main>
  );
}
