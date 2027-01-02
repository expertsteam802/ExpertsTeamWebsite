import { machineLimitMessage, parseStudioUsage, type StudioUsage } from "@/lib/studio-plans";

type Rpc = (
  name: string,
  args?: Record<string, unknown>,
) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
type RpcClient = { rpc: unknown };

const call = (client: RpcClient, name: string, args?: Record<string, unknown>) =>
  (client.rpc as Rpc).call(client, name, args);

/** The signed-in member's credits and machine time, read with their own session. */
export async function readStudioUsage(client: RpcClient): Promise<StudioUsage> {
  const { data, error } = await call(client, "get_my_studio_usage");
  if (error) throw new Error("Could not load your credits. Try again in a moment.");
  return parseStudioUsage(data);
}

export interface MachineAllowance {
  allowed: boolean;
  unlimited: boolean;
  minutesLeft: number | null;
  reason: string | null;
}

function parseAllowance(value: unknown): MachineAllowance {
  const row = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  return {
    allowed: row.allowed === true,
    unlimited: row.unlimited === true,
    minutesLeft: row.minutes_left == null ? null : Number(row.minutes_left),
    reason: typeof row.reason === "string" ? row.reason : null,
  };
}

async function adminClient() {
  return (await import("@/integrations/supabase/client.server"))
    .supabaseAdmin as unknown as RpcClient;
}

/** Throws with a friendly explanation when the member may not start a shared machine. */
export async function assertSharedMachineAllowed(userId: string): Promise<MachineAllowance> {
  const { data, error } = await call(await adminClient(), "studio_machine_allowance", {
    p_user: userId,
  });
  if (error) throw new Error("Could not check your machine time. Try again in a moment.");
  const allowance = parseAllowance(data);
  if (!allowance.allowed) throw new Error(machineLimitMessage(allowance.reason));
  return allowance;
}

export async function recordSharedMachine(input: {
  userId: string;
  projectId: string;
  machineName: string;
  kind: "agent" | "server";
  event: "start" | "beat" | "end" | "fixed";
  seconds?: number;
}): Promise<MachineAllowance> {
  const { data, error } = await call(await adminClient(), "record_studio_machine", {
    p_user: input.userId,
    p_project: input.projectId,
    p_machine: input.machineName,
    p_kind: input.kind,
    p_event: input.event,
    p_seconds: input.seconds ?? 0,
  });
  if (error) throw new Error("Could not record machine time: " + error.message);
  return parseAllowance(data);
}

/**
 * How long a shared machine may sit unused. It always switches off at some point,
 * because an idle machine still costs money every hour.
 */
export function sharedIdleMinutes(configured: unknown, unlimited: boolean): number {
  const value = Number(configured ?? 30);
  if (!Number.isInteger(value) || value < 0 || value > 1440) return 30;
  const longest = unlimited ? 120 : 30;
  return value === 0 ? longest : Math.min(value, longest);
}

/** Upper limit on the life of one machine, so a run can never outlast the allowance. */
export function sharedLifetimeMinutes(allowance: MachineAllowance): number | undefined {
  if (allowance.minutesLeft === null) return undefined;
  return Math.max(5, Math.min(720, allowance.minutesLeft));
}

/** Uses one of the member's free repairs. Returns false when today's are gone. */
export async function useFreeRepair(userId: string): Promise<boolean> {
  const { data, error } = await call(await adminClient(), "use_free_studio_repair", {
    p_user: userId,
  });
  if (error) throw new Error("Could not check your free repairs. Try again in a moment.");
  return data === true;
}
