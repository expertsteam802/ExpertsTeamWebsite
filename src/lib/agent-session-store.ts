/** Remembers which agent machine belongs to a project so a reload can reattach to it. No tokens are stored. */
export type AgentRuntimeProvider = "instabox" | "daytona" | "upstash" | "codespaces";

export interface StoredAgentSession {
  provider: AgentRuntimeProvider;
  sandboxName: string;
  cli: string;
  startedAt: number;
}

type SessionStorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const PROVIDERS: readonly string[] = ["instabox", "daytona", "upstash", "codespaces"];
// Every provider removes an abandoned machine within 24 hours.
const MAX_AGE_MS = 24 * 60 * 60 * 1000;
const keyFor = (userId: string, projectId: string) => "devstudio.agent-session:" + userId + ":" + projectId;

export function rememberAgentSession(storage: SessionStorageLike, userId: string, projectId: string, session: StoredAgentSession) {
  try { storage.setItem(keyFor(userId, projectId), JSON.stringify(session)); } catch { /* storage may be disabled */ }
}

export function forgetAgentSession(storage: SessionStorageLike, userId: string, projectId: string) {
  try { storage.removeItem(keyFor(userId, projectId)); storage.removeItem(fingerprintKey(userId, projectId)); } catch { /* storage may be disabled */ }
}

export function readAgentSession(storage: SessionStorageLike, userId: string, projectId: string, now = Date.now()): StoredAgentSession | null {
  try {
    const value = JSON.parse(storage.getItem(keyFor(userId, projectId)) ?? "null") as Partial<StoredAgentSession> | null;
    if (!value || !PROVIDERS.includes(String(value.provider)) || typeof value.sandboxName !== "string" || value.sandboxName.length < 20) return null;
    const persistent = value.provider === "upstash" || value.provider === "codespaces";
    if (typeof value.startedAt !== "number" || (!persistent && now - value.startedAt > MAX_AGE_MS)) return null;
    return { provider: value.provider as AgentRuntimeProvider, sandboxName: value.sandboxName, cli: String(value.cli ?? "opencode"), startedAt: value.startedAt };
  } catch {
    return null;
  }
}

/** True when the provider says the machine no longer exists, as opposed to a temporary network failure. */
export function isAgentSessionGone(message: string): boolean {
  return /terminal session (?:is unavailable|has expired|is no longer available)|session has expired or is no longer available|workspace could not be found|(?:machine|sandbox|box|codespace).{0,80}(?:not found|does not exist|no longer)|\b404\b/i.test(message);
}

const fingerprintKey = (userId: string, projectId: string) => "devstudio.agent-files:" + userId + ":" + projectId;

/** Remember what the machine last had (fingerprints only), see restoreMergeBase. */
export function rememberMachineFingerprints(storage: SessionStorageLike, userId: string, projectId: string, sandboxName: string, files: Record<string, string>) {
  try { storage.setItem(fingerprintKey(userId, projectId), JSON.stringify({ sandboxName, files })); } catch { /* storage may be disabled */ }
}

export function readMachineFingerprints(storage: SessionStorageLike, userId: string, projectId: string, sandboxName: string): Record<string, string> | null {
  try {
    const value = JSON.parse(storage.getItem(fingerprintKey(userId, projectId)) ?? "null") as { sandboxName?: string; files?: Record<string, string> } | null;
    return value?.sandboxName === sandboxName && value.files && typeof value.files === "object" ? value.files : null;
  } catch {
    return null;
  }
}
