/**
 * What each DevStudio plan includes. The database table `studio_plans` enforces
 * these numbers; this copy only describes them on the page. A test keeps both equal.
 */
export type StudioPlanCode = "free" | "starter" | "pro";

export interface StudioPlan {
  code: StudioPlanCode;
  name: string;
  priceRwf: number;
  /** Rounded for reading. The checkout always charges the RWF amount. */
  priceUsd: string;
  dailyCredits: number;
  extraCredits: number;
  machineMinutes: number;
  hideBadge: boolean;
}

export const STUDIO_PLANS: Record<StudioPlanCode, StudioPlan> = {
  free: {
    code: "free",
    name: "Free",
    priceRwf: 0,
    priceUsd: "$0",
    dailyCredits: 15,
    extraCredits: 0,
    machineMinutes: 120,
    hideBadge: false,
  },
  starter: {
    code: "starter",
    name: "Starter",
    priceRwf: 1000,
    priceUsd: "$0.70",
    dailyCredits: 50,
    extraCredits: 300,
    machineMinutes: 360,
    hideBadge: true,
  },
  pro: {
    code: "pro",
    name: "Pro",
    priceRwf: 2900,
    priceUsd: "$2",
    dailyCredits: 150,
    extraCredits: 1000,
    machineMinutes: 1200,
    hideBadge: true,
  },
};

/** What one message to the builder costs. Questions are free. */
export const BUILD_CREDITS = { fast: 1, balanced: 2, architect: 3 } as const;

/** Time on a shared server that is counted when a Node.js app is started. It sleeps when idle. */
export const SERVER_START_MINUTES = 30;

export interface StudioUsage {
  plan: StudioPlanCode;
  planName: string;
  expiresAt: string | null;
  dailyLimit: number;
  dailyUsed: number;
  dailyLeft: number;
  balance: number;
  available: number;
  resetsAt: string;
  machineMinutesLimit: number;
  machineMinutesUsed: number;
  machineResetsAt: string;
  unlimited: boolean;
}

export function parseStudioUsage(value: unknown): StudioUsage {
  const row = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const number = (key: string) => Math.max(0, Number(row[key] ?? 0) || 0);
  const plan = row.plan === "starter" || row.plan === "pro" ? row.plan : "free";
  return {
    plan,
    planName: STUDIO_PLANS[plan].name,
    expiresAt: typeof row.expires_at === "string" ? row.expires_at : null,
    dailyLimit: number("daily_limit"),
    dailyUsed: number("daily_used"),
    dailyLeft: number("daily_left"),
    balance: number("balance"),
    available: number("available"),
    resetsAt: String(row.resets_at ?? ""),
    machineMinutesLimit: number("machine_minutes_limit"),
    machineMinutesUsed: number("machine_minutes_used"),
    machineResetsAt: String(row.machine_resets_at ?? ""),
    unlimited: row.unlimited === true,
  };
}

/** "2 h", "45 min", "1 h 30 min" */
export function formatMinutes(minutes: number): string {
  const whole = Math.max(0, Math.round(minutes));
  const hours = Math.floor(whole / 60);
  const rest = whole % 60;
  if (!hours) return `${rest} min`;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

export function machineLimitMessage(reason: string | null | undefined): string {
  if (reason === "platform") {
    return "The shared machines are fully used this month. You can keep building in the chat, or run the agent on your own free GitHub, InstaBox or Upstash account.";
  }
  if (reason === "busy") {
    return "You already have two shared machines running. End one of them, or wait 30 minutes for it to switch off.";
  }
  return "You have used this month's shared machine time. You can keep building in the chat, or run the agent on your own free GitHub, InstaBox or Upstash account.";
}
