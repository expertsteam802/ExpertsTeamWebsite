import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, Coins, Cpu, Loader2, RefreshCw } from "lucide-react";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { StudioPlanCheckoutButton } from "@/components/studio-plan-checkout";
import { useAuth } from "@/hooks/use-auth";
import { useStudioUsage } from "@/hooks/use-studio-usage";
import { supabase } from "@/integrations/supabase/client";
import {
  BUILD_CREDITS,
  formatMinutes,
  STUDIO_PLANS,
  type StudioPlan,
  type StudioPlanCode,
  type StudioUsage,
} from "@/lib/studio-plans";
import { cn } from "@/lib/utils";
import { StudioButton, studioFocus } from "./studio-ui";

const number = (value: number) => value.toLocaleString("en-US");

function when(value: string, options: Intl.DateTimeFormatOptions): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString(undefined, options);
}

/** "tomorrow at 02:00" in the reader's own time. */
export function resetText(resetsAt: string): string {
  const date = new Date(resetsAt);
  if (Number.isNaN(date.getTime())) return "tomorrow";
  const today = new Date();
  const time = when(resetsAt, { hour: "2-digit", minute: "2-digit" });
  return (date.toDateString() === today.toDateString() ? "today at " : "tomorrow at ") + time;
}

function Meter({
  icon,
  label,
  left,
  limit,
  value,
  note,
}: {
  icon: ReactNode;
  label: string;
  left: number;
  limit: number;
  value: string;
  note: string;
}) {
  const share = limit ? Math.min(100, Math.max(0, (left / limit) * 100)) : 0;
  return (
    <div>
      <div className="flex items-center justify-between gap-3 text-xs">
        <span className="flex items-center gap-1.5 text-[#CBD5E1]">
          {icon}
          {label}
        </span>
        <span className="font-semibold tabular-nums text-white">{value}</span>
      </div>
      <div
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={limit}
        aria-valuenow={left}
        className="mt-2 h-1.5 overflow-hidden rounded-full bg-[#1E293B]"
      >
        <div
          className={cn("h-full rounded-full", share > 15 ? "bg-[#3B82F6]" : "bg-[#F59E0B]")}
          style={{ width: share + "%" }}
        />
      </div>
      <p className="mt-1.5 text-[11px] leading-4 text-[#94A3B8]">{note}</p>
    </div>
  );
}

export function UsageMeters({ usage }: { usage: StudioUsage }) {
  if (usage.unlimited) {
    return (
      <p className="text-xs leading-5 text-[#CBD5E1]">
        Administrator account: you have no personal limits. The monthly limit of all shared machines
        together still counts.
      </p>
    );
  }
  return (
    <div className="space-y-4">
      <Meter
        icon={<Coins size={13} className="text-[#F59E0B]" />}
        label="Today's credits"
        left={usage.dailyLeft}
        limit={usage.dailyLimit}
        value={`${number(usage.dailyLeft)} of ${number(usage.dailyLimit)} left`}
        note={`Fills up again ${resetText(usage.resetsAt)}.`}
      />
      <div className="flex items-baseline justify-between gap-3 border-t border-[#1E293B] pt-3 text-xs">
        <span className="text-[#CBD5E1]">
          Extra credits
          <span className="mt-0.5 block text-[11px] text-[#94A3B8]">
            Used after today's credits. They never expire.
          </span>
        </span>
        <span className="font-semibold tabular-nums text-white">{number(usage.balance)}</span>
      </div>
      <div className="border-t border-[#1E293B] pt-3">
        <Meter
          icon={<Cpu size={13} className="text-[#60A5FA]" />}
          label="Shared machine time"
          left={usage.machineMinutesLimit - usage.machineMinutesUsed}
          limit={usage.machineMinutesLimit}
          value={`${formatMinutes(usage.machineMinutesLimit - usage.machineMinutesUsed)} of ${formatMinutes(usage.machineMinutesLimit)} left`}
          note="Only for the advanced agent on our machine. The chat builder and the preview do not use it."
        />
      </div>
    </div>
  );
}

/** The last things credits were spent on or earned with. */
function RecentActivity() {
  const { user } = useAuth();
  const recent = useQuery({
    queryKey: ["studio-usage", user?.id, "recent"],
    enabled: Boolean(user),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("ai_credit_transactions")
        .select("id,amount,description,created_at")
        .eq("user_id", user!.id)
        .order("created_at", { ascending: false })
        .limit(5);
      if (error) throw error;
      return data;
    },
  });
  if (!recent.data?.length) return null;
  return (
    <div className="border-t border-[#1E293B] pt-3">
      <p className="text-xs text-[#CBD5E1]">Recent</p>
      <ul className="mt-2 space-y-1.5">
        {recent.data.map((item) => (
          <li key={item.id} className="flex items-baseline justify-between gap-3 text-[11px]">
            <span className="min-w-0 truncate text-[#94A3B8]" title={item.description}>
              {item.description}
            </span>
            <span
              className={cn(
                "shrink-0 tabular-nums",
                item.amount > 0 ? "text-[#6EE7B7]" : "text-[#CBD5E1]",
              )}
            >
              {item.amount > 0 ? "+" : "−"}
              {number(Math.abs(item.amount))}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Compact credits button that opens the details. */
export function UsageButton({
  onSeePlans,
  className,
}: {
  onSeePlans: () => void;
  className?: string;
}) {
  const usage = useStudioUsage();
  const [open, setOpen] = useState(false);
  const label = usage.data
    ? usage.data.unlimited
      ? "Unlimited"
      : `${number(usage.data.available)} credits`
    : "Credits";
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <StudioButton
          tone="ghost"
          className={className}
          title="Your credits and usage"
          icon={<Coins size={14} className="text-[#F59E0B]" />}
        >
          {label}
        </StudioButton>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="z-[130] w-[min(320px,calc(100vw-24px))] border-[#26364D] bg-[#0D1322] p-4 text-[#E2E8F0]"
      >
        <div className="mb-4 flex items-center justify-between gap-3">
          <p className="text-sm font-semibold text-white">
            {usage.data ? usage.data.planName + " plan" : "Your usage"}
          </p>
          {usage.data?.expiresAt && (
            <span className="text-[11px] text-[#94A3B8]">
              until {when(usage.data.expiresAt, { day: "numeric", month: "short" })}
            </span>
          )}
        </div>
        {usage.data ? (
          <div className="space-y-4">
            <UsageMeters usage={usage.data} />
            <RecentActivity />
          </div>
        ) : usage.isError ? (
          <StudioButton
            className="w-full"
            onClick={() => void usage.refetch()}
            icon={<RefreshCw size={13} />}
          >
            Could not load. Try again
          </StudioButton>
        ) : (
          <Loader2 size={16} className="mx-auto animate-spin text-[#94A3B8]" />
        )}
        <div className="mt-4 flex gap-2">
          <a
            href="/earn"
            className={cn(
              "inline-flex h-8 flex-1 items-center justify-center rounded-lg border border-[#26364D] text-xs font-medium text-[#CBD5E1] hover:text-white",
              studioFocus,
            )}
          >
            Earn free credits
          </a>
          <StudioButton
            tone="primary"
            className="flex-1"
            onClick={() => {
              setOpen(false);
              onSeePlans();
            }}
          >
            See plans
          </StudioButton>
        </div>
      </PopoverContent>
    </Popover>
  );
}

export function planFeatures(plan: StudioPlan): string[] {
  const shared = `${formatMinutes(plan.machineMinutes)} a month on our shared machine for the advanced agent`;
  if (plan.code === "free") {
    return [
      `${plan.dailyCredits} credits every day, filled up by themselves`,
      "Questions and advice from the builder are free",
      "5 free repairs of preview errors every day",
      "Publish your app on a free link",
      "All your code: download it or keep it on GitHub",
      shared,
    ];
  }
  return [
    `${plan.dailyCredits} credits every day`,
    `${number(plan.extraCredits)} extra credits that never expire`,
    "No “Built with ExpertsTeam” badge on your apps",
    shared,
    `Everything in ${plan.code === "pro" ? "Starter" : "Free"}`,
  ];
}

export function PlanCards({ onClose }: { onClose?: () => void }) {
  const { user } = useAuth();
  const usage = useStudioUsage();
  const current = usage.data?.plan;
  const order: StudioPlanCode[] = ["free", "starter", "pro"];
  return (
    <div className="grid gap-3 md:grid-cols-3">
      {order.map((code) => {
        const plan = STUDIO_PLANS[code];
        const active = current === code;
        const included = Boolean(current) && order.indexOf(current!) > order.indexOf(code);
        return (
          <section
            key={code}
            aria-label={plan.name + " plan"}
            className={cn(
              "flex flex-col rounded-2xl border bg-[#0F1726] p-5",
              code === "free" ? "border-[#3B82F6]/60" : "border-[#26364D]",
            )}
          >
            <div className="flex min-h-6 items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-white">{plan.name}</h3>
              {active && (
                <span className="rounded-full bg-[#3B82F6]/15 px-2 py-0.5 text-[11px] font-medium text-[#93C5FD]">
                  Your plan
                </span>
              )}
            </div>
            <p className="mt-3 flex items-baseline gap-2">
              <span className="text-4xl font-bold tracking-tight text-white">{plan.priceUsd}</span>
              <span className="text-xs text-[#94A3B8]">
                {plan.priceRwf ? "for 30 days" : "no card needed"}
              </span>
            </p>
            <p className="mt-1 min-h-4 text-[11px] text-[#94A3B8]">
              {plan.priceRwf ? `You pay ${number(plan.priceRwf)} RWF` : ""}
            </p>
            <ul className="mt-4 flex-1 space-y-2.5">
              {planFeatures(plan).map((feature) => (
                <li
                  key={feature}
                  className="flex items-start gap-2 text-[13px] leading-5 text-[#CBD5E1]"
                >
                  <Check size={14} className="mt-[3px] shrink-0 text-[#60A5FA]" aria-hidden />
                  {feature}
                </li>
              ))}
            </ul>
            <div className="mt-5">
              {code === "free" ? (
                user && onClose ? (
                  <StudioButton className="h-10 w-full text-sm" onClick={onClose}>
                    Keep building
                  </StudioButton>
                ) : user ? (
                  <a
                    href="/devstudio"
                    className={cn(
                      "flex h-10 items-center justify-center rounded-lg border border-[#334155] text-sm font-medium text-[#E2E8F0] hover:border-[#3B82F6]/60",
                      studioFocus,
                    )}
                  >
                    Start building
                  </a>
                ) : (
                  <a
                    href="/auth?mode=signup&next=%2Fdevstudio"
                    className={cn(
                      "flex h-10 items-center justify-center rounded-lg bg-[#2563EB] text-sm font-medium text-white hover:bg-[#3B82F6]",
                      studioFocus,
                    )}
                  >
                    Start free
                  </a>
                )
              ) : included ? (
                <p className="flex h-10 items-center justify-center text-xs text-[#94A3B8]">
                  Included in your plan
                </p>
              ) : (
                <StudioPlanCheckoutButton
                  planCode={code}
                  className="h-10 w-full bg-[#2563EB] text-sm text-white hover:bg-[#3B82F6]"
                >
                  {active ? "Add 30 days" : "Choose " + plan.name}
                </StudioPlanCheckoutButton>
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
}

export function CreditCosts() {
  const rows = [
    ["Ask a question, plan, or get advice", "Free"],
    ["Build or change something", `${BUILD_CREDITS.fast} credit`],
    ["Build with the stronger mode", `${BUILD_CREDITS.architect} credits`],
    ["A change that fails", "Free"],
    ["Repair an error in the preview", "Free, 5 a day"],
  ];
  return (
    <dl className="divide-y divide-[#1E293B] text-sm">
      {rows.map(([name, cost]) => (
        <div key={name} className="flex items-baseline justify-between gap-4 py-2.5">
          <dt className="text-[#CBD5E1]">{name}</dt>
          <dd className="shrink-0 font-medium text-white">{cost}</dd>
        </div>
      ))}
    </dl>
  );
}
