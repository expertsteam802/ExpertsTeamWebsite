import { createHash, randomBytes, randomUUID } from "node:crypto";
import { APP_URL } from "@/lib/app-url";
import { posix as path } from "node:path";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { assertPluginConnectionAllowed } from "@/lib/plugin-access-policy.server";
import { isSensitiveProjectPath, isInternalRuntimeProjectPath } from "@/lib/agent-project-paths";
import {
  buildExpertsCliInstructions,
  fetchExpertAgentBinary,
  cliPrompt,
  kiloCliPermissions,
  mergeOpenCodeV1Permissions,
  mergeOpenCodeV1TuiConfig,
  mergeOpenCodeV2CliConfig,
  opencodeNpmInstallFlags,
  terminalBridgeSource,
  terminalActionClientSource,
  type AgentProjectBinaryAsset,
} from "@/lib/daytona-terminal.server";
import { isInstaBoxMachineNotFoundError } from "./instabox-terminal.utils";

const API = "https://api.instabox.sh";
const WORKDIR = "/data/home";
const BRIDGE_DIR = path.join(WORKDIR, ".experts-terminal-bridge");
const PORT = 4175;
const SESSION_IDLE_TIMEOUT_SECONDS = 10 * 60;
// InstaBox delete deadlines are one-shot and cannot be extended after creation.
// Keep a provider-side 24h backstop; the server cleanup removes idle sessions much sooner.
const PROVIDER_DELETE_AFTER_SECONDS = 24 * 60 * 60;
// Twice the provider's own deletion deadline: past this, a row that still cannot
// be cleaned up no longer stands for a live machine.
const ABANDONED_SESSION_AFTER_MS = 2 * PROVIDER_DELETE_AFTER_SECONDS * 1000;
type JsonRecord = Record<string, unknown>;
type AdminResult = { data: unknown; error: { message: string } | null };
type AdminQuery = PromiseLike<AdminResult> & {
  select(columns: string): AdminQuery;
  eq(column: string, value: unknown): AdminQuery;
  in(column: string, values: unknown[]): AdminQuery;
  order(column: string, options?: { ascending?: boolean }): AdminQuery;
  limit(count: number): AdminQuery;
  lte(column: string, value: unknown): AdminQuery;
  maybeSingle(): PromiseLike<AdminResult>;
  update(values: Record<string, unknown>): AdminQuery;
  insert(values: Record<string, unknown>): PromiseLike<AdminResult>;
  upsert(values: Record<string, unknown>[], options?: { onConflict?: string; ignoreDuplicates?: boolean }): PromiseLike<AdminResult>;
};
type AdminClient = {
  from(table: string): AdminQuery;
  rpc(name: string, args: Record<string, unknown>): PromiseLike<AdminResult>;
};
function adminClient(): AdminClient {
  return supabaseAdmin as unknown as AdminClient;
}

function shellQuote(value: string) {
  return "'" + value.replace(/'/g, "'\\''") + "'";
}

function safeRelativePath(value: string) {
  return Boolean(value && !value.startsWith("/") && !value.includes("\\") &&
    !value.split("/").some((part) => !part || part === "." || part === "..") &&
    !isSensitiveProjectPath(value));
}

function readObject(value: unknown): JsonRecord {
  return value && typeof value === "object" && !Array.isArray(value) ? value as JsonRecord : {};
}

async function pluginConnection(userId: string) {
  const db = adminClient();
  const { data, error } = await db.from("user_plugin_connections")
    .select("id,provider_account_id,display_name,provider_username,scopes,status")
    .eq("user_id", userId).eq("provider", "instabox").eq("status", "connected")
    .order("updated_at", { ascending: false }).limit(1).maybeSingle();
  if (error) throw new Error("Could not verify your InstaBox connection: " + error.message);
  if (!data) return null;
  const connectionRow = readObject(data);
  await assertPluginConnectionAllowed("instabox", userId, typeof connectionRow.provider_account_id === "string" ? connectionRow.provider_account_id : null);
  const scopes = Array.isArray(connectionRow.scopes) ? connectionRow.scopes as string[] : [];
  for (const scope of ["machines:read", "machines:write", "machines:delete"]) {
    if (!scopes.includes(scope)) throw new Error("Your InstaBox connection is missing the " + scope + " permission. Reconnect InstaBox and approve all terminal permissions.");
  }
  return connectionRow as unknown as { id: string; provider_account_id: string; display_name: string; provider_username: string | null; scopes: string[]; status: string };
}

async function readInstaBoxTokenPayload(userId: string): Promise<JsonRecord> {
  const adminDb = adminClient();
  const { data, error } = await adminDb.rpc("get_user_plugin_oauth_secret", {
    p_user_id: userId, p_provider: "instabox",
  });
  if (error) throw new Error("Could not read your encrypted InstaBox connection: " + error.message);
  const payload = readObject(data);
  if (typeof payload.access_token !== "string" || typeof payload.refresh_token !== "string") {
    throw new Error("Your InstaBox connection is incomplete. Reconnect InstaBox.");
  }
  return payload;
}

async function refreshInstaBoxAccessToken(userId: string): Promise<string> {
  const initial = await readInstaBoxTokenPayload(userId);
  const expiresAt = Number(initial.expires_at ?? 0);
  if (expiresAt > Date.now() + 90_000) return String(initial.access_token);

  const lockToken = randomUUID();
  const adminDb = adminClient();
  const lock = await adminDb.rpc("acquire_plugin_oauth_refresh_lock", {
    p_user_id: userId, p_provider: "instabox", p_lock_token: lockToken, p_lease_seconds: 90,
  });
  if (lock.error) throw new Error("Could not safely coordinate InstaBox token refresh: " + lock.error.message);
  if (lock.data !== true) {
    for (let attempt = 0; attempt < 24; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      const latest = await readInstaBoxTokenPayload(userId);
      if (Number(latest.expires_at ?? 0) > Date.now() + 30_000) return String(latest.access_token);
    }
    throw new Error("Another InstaBox token refresh is still in progress. Retry in a moment.");
  }

  try {
    const latest = await readInstaBoxTokenPayload(userId);
    if (Number(latest.expires_at ?? 0) > Date.now() + 90_000) return String(latest.access_token);
    const clientId = process.env.INSTABOX_OAUTH_CLIENT_ID?.trim();
    if (!clientId) throw new Error("InstaBox OAuth client ID is not configured on the server.");
    const form = new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: String(latest.refresh_token),
      client_id: clientId,
    });
    const response = await fetch(API + "/oauth/token", {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: form, signal: AbortSignal.timeout(20_000),
    });
    const body = await response.json() as { access_token?: string; refresh_token?: string; expires_in?: number; token_type?: string; scope?: string; error?: string; error_description?: string };
    if (!response.ok || !body.access_token || !body.refresh_token) {
      if (body.error === "invalid_grant" || response.status === 401) {
        const db = adminClient();
        await db.from("user_plugin_connections").update({ status: "needs_reauth", updated_at: new Date().toISOString() })
          .eq("user_id", userId).eq("provider", "instabox");
        throw new Error("Your InstaBox authorization expired or was revoked. Reconnect InstaBox to continue.");
      }
      throw new Error(body.error_description || body.error || "InstaBox token refresh failed.");
    }
    const connection = await pluginConnection(userId);
    if (!connection) throw new Error("Your InstaBox connection was revoked during token refresh.");
    const payload = {
      ...latest,
      access_token: body.access_token,
      refresh_token: body.refresh_token,
      token_type: body.token_type || "Bearer",
      expires_at: Date.now() + Number(body.expires_in || 3600) * 1000,
      auth_method: "oauth_pkce",
    };
    const stored = await adminDb.rpc("store_plugin_oauth_connection", {
      p_user_id: userId,
      p_provider: "instabox",
      p_display_name: connection.display_name || "InstaBox workspace",
      p_provider_account_id: connection.provider_account_id,
      p_provider_username: connection.provider_username || "Connected workspace",
      p_scopes: body.scope ? body.scope.split(/\s+/).filter(Boolean) : connection.scopes,
      p_token_payload: payload,
    });
    if (stored.error) throw new Error("Could not save the rotated InstaBox refresh token: " + stored.error.message);
    return body.access_token;
  } finally {
    await Promise.resolve(adminDb.rpc("release_plugin_oauth_refresh_lock", {
      p_user_id: userId, p_provider: "instabox", p_lock_token: lockToken,
    })).catch(() => undefined);
  }
}

async function apiRequest(token: string, endpoint: string, init: RequestInit = {}, idempotency = false, confirmDelete = ""): Promise<JsonRecord> {
  const headers = new Headers(init.headers);
  headers.set("Authorization", "Bearer " + token);
  headers.set("Accept", "application/json");
  if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  if (idempotency) headers.set("Idempotency-Key", randomUUID());
  if (confirmDelete) headers.set("X-Confirm-Delete", confirmDelete);
  const response = await fetch(API + endpoint, { ...init, headers, signal: AbortSignal.timeout(660_000) });
  const text = await response.text();
  let body: JsonRecord = {};
  try { body = readObject(text ? JSON.parse(text) : {}); }
  catch { body = { message: text.slice(0, 1500) }; }
  if (!response.ok) {
    const error = readObject(body.error);
    const code = typeof error.code === "string" ? error.code : "";
    const message = typeof error.message === "string" ? error.message : typeof body.message === "string" ? body.message : "InstaBox API request failed.";
    throw new Error("InstaBox API " + response.status + (code ? " [" + code + "]" : "") + ": " + message);
  }
  return body;
}

async function execMachine(token: string, machineId: string, cmd: string, env?: Record<string, string>, timeout = 120) {
  const envPrefix = Object.entries(env ?? {}).map(([key, value]) => {
    if (!/^[A-Z_][A-Z0-9_]*$/.test(key)) throw new Error("Invalid terminal environment variable name.");
    return "export " + key + "=" + shellQuote(value) + "; ";
  }).join("");
  const body = await apiRequest(token, "/v1/machines/" + encodeURIComponent(machineId) + "/exec", {
    method: "POST",
    body: JSON.stringify({ cmd: envPrefix + cmd, cwd: WORKDIR, timeoutSeconds: timeout }),
  });
  const exitCode = Number(body.exitCode ?? body.exit_code ?? 0);
  const output = [body.stdout, body.stderr].filter((value): value is string => typeof value === "string" && value.length > 0).join("\n");
  if (exitCode !== 0) {
    const commandLabel = cmd.replace(/\s+/g, " ").trim().slice(0, 220);
    throw new Error("InstaBox command failed with exit code " + exitCode + " [" + commandLabel + "]." +
      (output ? "\n" + output.slice(-6000) : "\nThe provider returned no stdout or stderr."));
  }
  return output;
}

async function readMachineTextFile(token: string, machineId: string, relativePath: string): Promise<string | null> {
  const filePath = path.join(WORKDIR, relativePath);
  const response = await fetch(
    API + "/v1/machines/" + encodeURIComponent(machineId) + "/files/content?path=" + encodeURIComponent(filePath),
    { headers: { Authorization: "Bearer " + token, Accept: "application/octet-stream" }, signal: AbortSignal.timeout(30_000) },
  );
  if (response.status === 404) return null;
  if (!response.ok) throw new Error("Could not checkpoint the Expert Agent usage ledger (HTTP " + response.status + ").");
  return Buffer.from(await response.arrayBuffer()).toString("utf8");
}

async function checkpointInstaBoxUsageLedger(userId: string, projectId: string, machineId: string) {
  const providerToken = await refreshInstaBoxAccessToken(userId);
  const [ledgerText, ackText] = await Promise.all([
    readMachineTextFile(providerToken, machineId, ".expert-agent/usage/ledger.jsonl"),
    readMachineTextFile(providerToken, machineId, ".expert-agent/usage/acknowledged.jsonl"),
  ]);
  if (!ledgerText) return { checkpointed: 0 };

  const parseLines = (value: string, label: string) => {
    const lines = value.split("\n").filter(Boolean);
    return lines.flatMap((line, index) => {
      try { return [JSON.parse(line) as Record<string, unknown>]; }
      catch {
        if (index === lines.length - 1 && !value.endsWith("\n")) return [];
        throw new Error("The " + label + " contains a corrupt record at line " + (index + 1) + "; refusing to delete the machine.");
      }
    });
  };
  const records = parseLines(ledgerText, "local usage ledger");
  const acknowledgements = ackText ? parseLines(ackText, "usage acknowledgement log") : [];
  const acknowledged = new Set(acknowledgements.flatMap((row) =>
    row.type === "ack" && Array.isArray(row.eventIds) ? row.eventIds.filter((id): id is string => typeof id === "string") : [],
  ));
  const pending = records.filter((row) =>
    row.type === "usage" && typeof row.eventId === "string" && !acknowledged.has(row.eventId),
  );
  if (!pending.length) return { checkpointed: 0 };

  const rows = pending.map((row) => {
    const tokens = row.tokens && typeof row.tokens === "object" ? row.tokens as Record<string, unknown> : {};
    const number = (value: unknown) => Number.isFinite(Number(value)) ? Math.max(0, Math.trunc(Number(value))) : 0;
    if (row.projectId !== projectId || typeof row.eventId !== "string" || typeof row.sessionId !== "string") {
      throw new Error("The local usage ledger contains an event for another project or an invalid identity; refusing to delete the machine.");
    }
    return {
      project_id: projectId,
      user_id: userId,
      event_id: row.eventId,
      session_id: row.sessionId,
      provider: String(row.provider ?? "unknown").slice(0, 120),
      model: String(row.model ?? "unknown").slice(0, 240),
      input_tokens: number(tokens.input),
      output_tokens: number(tokens.output),
      reasoning_tokens: number(tokens.reasoning),
      cache_read_tokens: number(tokens.cacheRead),
      cache_write_tokens: number(tokens.cacheWrite),
      provider_reported_cost_usd: row.providerReportedCostUsd == null ? null : Math.max(0, Number(row.providerReportedCostUsd) || 0),
      occurred_at: typeof row.occurredAt === "string" ? row.occurredAt : new Date().toISOString(),
    };
  });

  const db = adminClient();
  const { error } = await db.from("devstudio_project_usage_events")
    .upsert(rows, { onConflict: "project_id,event_id", ignoreDuplicates: true });
  if (error) throw new Error("Could not checkpoint pending usage before deleting the InstaBox machine: " + error.message);
  return { checkpointed: rows.length };
}

async function writeFiles(token: string, machineId: string, entries: Array<{ filePath: string; bytes: Buffer }>) {
  const valid = entries.filter((entry) => safeRelativePath(entry.filePath));
  const directories = [...new Set(valid.map((entry) => path.dirname(path.join(WORKDIR, entry.filePath))))];
  if (directories.length) {
    await execMachine(token, machineId, "mkdir -p -- " + directories.map(shellQuote).join(" "), undefined, 60);
  }
  const queue = [...valid];
  const worker = async () => {
    while (queue.length) {
      const entry = queue.shift();
      if (!entry) return;
      const endpoint = API + "/v1/machines/" + encodeURIComponent(machineId) +
        "/files?path=" + encodeURIComponent(path.join(WORKDIR, entry.filePath));
      const uploadBody = new Uint8Array(entry.bytes.byteLength);
      uploadBody.set(entry.bytes);
      const response = await fetch(endpoint, {
        method: "PUT",
        headers: {
          Authorization: "Bearer " + token,
          Accept: "application/json",
          "Content-Type": "application/octet-stream",
        },
        body: uploadBody,
        signal: AbortSignal.timeout(60_000),
      });
      if (!response.ok) {
        const detail = await response.text().catch(() => "");
        throw new Error("Could not upload InstaBox project file " + entry.filePath +
          " (HTTP " + response.status + "): " + detail.slice(0, 800));
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, queue.length) }, () => worker()));
}

async function installCli(token: string, machineId: string, cli: "kilo" | "opencode" | "aider") {
  const pathEnv = "$HOME/.npm-global/bin:$HOME/.local/bin:$PATH";
  if (cli === "aider") {
    const existing = await execMachine(token, machineId,
      "export PATH=" + pathEnv + "; command -v aider >/dev/null 2>&1 && printf ready || true", undefined, 15).catch(() => "");
    if (existing.trim()) return;
    await execMachine(token, machineId,
      "export PATH=" + pathEnv + "; if ! command -v uv >/dev/null 2>&1; then curl -LsSf https://aider.chat/install.sh | sh; fi; export PATH=" + pathEnv + "; uv tool install --python 3.12 aider-chat@latest",
      undefined, 600);
    return;
  }
  if (cli === "opencode") {
    const existing = await execMachine(token, machineId,
      "export PATH=" + pathEnv + "; command -v opencode >/dev/null 2>&1 && opencode --version >/dev/null 2>&1 && command -v expert-agent >/dev/null 2>&1 && printf ready || true", undefined, 15).catch(() => "");
    if (existing.trim()) return;
    const archive = await fetchExpertAgentBinary("opencode");
    const archivePath = ".experts-agent-opencode-linux-x64.tar.gz";
    await writeFiles(token, machineId, [{ filePath: archivePath, bytes: archive }]);
    const installDir = path.join(WORKDIR, ".local/share/expert-agent/opencode");
    await execMachine(token, machineId,
      "export PATH=" + pathEnv + "; mkdir -p " + shellQuote(installDir) + " \"$HOME/.local/bin\"" +
      " && tar -xzf " + shellQuote(path.join(WORKDIR, archivePath)) + " -C " + shellQuote(installDir) +
      " && executable=$(find " + shellQuote(installDir) + " -type f -name opencode -perm /111 -print -quit)" +
      " && test -n \"$executable\" && ln -sfn \"$executable\" \"$HOME/.local/bin/opencode\" && ln -sfn \"$executable\" \"$HOME/.local/bin/expert-agent\"",
      undefined, 180);
    // The installer creates both aliases from the same verified archive executable.
    // Avoid readlink -f here: minimal container images may not support that GNU option.
    // Check each prerequisite separately so failures produce actionable diagnostics.
    await execMachine(token, machineId,
      "export PATH=" + pathEnv + "; opencode_path=$(command -v opencode) || { echo 'opencode command not found on PATH' >&2; exit 1; }; " +
      "expert_agent_path=$(command -v expert-agent) || { echo 'expert-agent command not found on PATH' >&2; exit 1; }; " +
      "test -x \"$opencode_path\" || { echo 'opencode target is not executable' >&2; exit 1; }; " +
      "test -x \"$expert_agent_path\" || { echo 'expert-agent target is not executable' >&2; exit 1; }; " +
      "\"$opencode_path\" --version && printf 'Expert Agent executable and command aliases verified.\\n'",
      undefined, 30);
    // Run help as a separate check so failures identify the exact command.
    await execMachine(token, machineId,
      "export PATH=" + pathEnv + "; opencode --help >/dev/null && printf 'Expert Agent CLI help verified.\\n'",
      undefined, 30);
    return;
  }
  if (cli === "kilo") {
    const existing = await execMachine(token, machineId,
      "export PATH=" + pathEnv + "; command -v kilo >/dev/null 2>&1 && kilo --version >/dev/null 2>&1 && command -v expert-agent >/dev/null 2>&1 && printf ready || true", undefined, 15).catch(() => "");
    if (existing.trim()) return;
    const archive = await fetchExpertAgentBinary("kilo");
    const archivePath = ".experts-agent-kilo-linux-x64.tar.gz";
    await writeFiles(token, machineId, [{ filePath: archivePath, bytes: archive }]);
    const installDir = path.join(WORKDIR, ".local/share/expert-agent/kilo");
    await execMachine(token, machineId,
      "export PATH=" + pathEnv + "; mkdir -p " + shellQuote(installDir) + " \"$HOME/.local/bin\"" +
      " && tar -xzf " + shellQuote(path.join(WORKDIR, archivePath)) + " -C " + shellQuote(installDir) +
      " && executable=$(find " + shellQuote(installDir) + " -type f -name kilo -perm /111 -print -quit)" +
      " && test -n \"$executable\" && ln -sfn \"$executable\" \"$HOME/.local/bin/kilo\" && ln -sfn \"$executable\" \"$HOME/.local/bin/expert-agent\"",
      undefined, 180);
    await execMachine(token, machineId,
      "export PATH=" + pathEnv + "; kilo --help >/dev/null && printf 'Expert Agent Kilo engine verified.\\n'",
      undefined, 30);
    return;
  }
  throw new Error("Unsupported Expert Agent CLI engine.");
}

async function findInstaBoxMachineByLaunchId(token: string, launchId: string): Promise<string> {
  const query = new URLSearchParams();
  query.append("metadata", "launch_id:" + launchId);
  query.append("metadata", "managed_by:expertsteam-devstudio");
  const result = await apiRequest(token, "/v1/machines?" + query.toString());
  const data = readObject(result.data);
  const candidates = Array.isArray(result.machines) ? result.machines :
    Array.isArray(data.machines) ? data.machines :
    Array.isArray(result.sandboxes) ? result.sandboxes : Array.isArray(result.data) ? result.data : [];
  for (const item of candidates) {
    const candidate = readObject(item);
    const metadata = readObject(candidate.metadata);
    if (metadata.launch_id === launchId && metadata.managed_by === "expertsteam-devstudio") {
      const id = String(candidate.id ?? candidate.machineId ?? candidate.machine_id ?? "");
      if (id) return id;
    }
  }
  return "";
}

async function findInstaBoxMachineByProject(token: string, userHash: string, projectHash: string): Promise<JsonRecord | null> {
  const query = new URLSearchParams();
  query.append("metadata", "user_hash:" + userHash);
  query.append("metadata", "project_hash:" + projectHash);
  query.append("metadata", "managed_by:expertsteam-devstudio");
  const result = await apiRequest(token, "/v1/machines?" + query.toString());
  const data = readObject(result.data);
  const candidates = Array.isArray(result.machines) ? result.machines :
    Array.isArray(data.machines) ? data.machines :
    Array.isArray(result.data) ? result.data : [];
  for (const item of candidates) {
    const machine = readObject(item);
    const metadata = readObject(machine.metadata);
    if (metadata.user_hash === userHash && metadata.project_hash === projectHash && metadata.managed_by === "expertsteam-devstudio") return machine;
  }
  return null;
}

async function waitForMachine(
  token: string,
  created: JsonRecord,
  onMachineId?: (machineId: string) => void,
  launchId?: string,
): Promise<string> {
  const data = readObject(created.data);
  const operation = readObject(created.operation ?? data.operation ?? created.result);
  const machine = readObject(created.machine ?? data.machine ?? operation.machine);
  const operationIsRoot = typeof created.id === "string" &&
    (created.id.startsWith("op_") || Boolean(
      created.machineId || created.machine_id || created.type || created.state || created.status || created.phase,
    ));
  let machineId = String(
    created.machineId ?? created.machine_id ?? data.machineId ?? data.machine_id ??
    machine.id ?? operation.machineId ?? operation.machine_id ?? "",
  );
  // InstaBox POST /v1/machines returns the operation itself: root id is the operation ID.
  const operationId = String(
    created.operationId ?? created.operation_id ?? data.operationId ?? data.operation_id ??
    operation.id ?? (operationIsRoot ? created.id : ""),
  );
  if (machineId) onMachineId?.(machineId);

  const successStates = ["succeeded", "success", "completed", "done"];
  let operationState = "";
  let lastOperationLookupError = "";
  if (operationId) {
    for (let attempt = 0; attempt < 180; attempt += 1) {
      try {
        const result = await apiRequest(token, "/v1/operations/" + encodeURIComponent(operationId));
        const opData = readObject(result.data);
        const op = readObject(result.operation ?? opData.operation ?? result);
        const operationResult = readObject(op.result);
        const operationMachine = readObject(op.machine);
        machineId = machineId || String(
          op.machineId ?? op.machine_id ?? operationResult.machineId ?? operationResult.machine_id ?? operationMachine.id ?? "",
        );
        if (machineId) onMachineId?.(machineId);
        operationState = String(op.state ?? op.status ?? op.phase ?? "").toLowerCase();
        lastOperationLookupError = "";
        if (["failed", "error", "cancelled", "canceled"].includes(operationState)) {
          const errorObject = readObject(op.error);
          const reason = String(errorObject.message ?? op.error ?? op.message ?? operationResult.error ?? "No provider error details were returned.");
          throw new Error("InstaBox machine creation failed (operation " + operationState + "): " + reason);
        }
        if (successStates.includes(operationState)) break;
        // The provider can mark the machine Running before its create operation
        // reaches a terminal success state. Treat the machine resource as the
        // readiness source of truth instead of waiting out the full operation poll.
        if (machineId && attempt % 2 === 0) {
          const machineResult = await apiRequest(token, "/v1/machines/" + encodeURIComponent(machineId)).catch(() => null);
          if (machineResult) {
            const current = readObject(machineResult.machine ?? machineResult);
            const runtime = readObject(current.runtime);
            const machineState = String(current.state ?? "").toLowerCase();
            if (machineState === "running" && current.ready !== false && runtime.ready !== false) {
              operationState = "succeeded";
              break;
            }
          }
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (!/InstaBox API 404 .*operation not found/i.test(message)) throw error;
        lastOperationLookupError = message;
        // If the operation record is temporarily unavailable, the machine
        // endpoint is an independent source of truth. A ready Running machine
        // proves creation completed, so don't wait out the full operation timeout.
        if (machineId) {
          const machineResult = await apiRequest(token, "/v1/machines/" + encodeURIComponent(machineId)).catch(() => null);
          if (machineResult) {
            const current = readObject(machineResult.machine ?? machineResult);
            const state = String(current.state ?? "").toLowerCase();
            const runtime = readObject(current.runtime);
            if (state === "running" && current.ready !== false && runtime.ready !== false) {
              operationState = "succeeded";
              break;
            }
          }
        }
      }
      if (!machineId && launchId && attempt % 3 === 0) {
        machineId = await findInstaBoxMachineByLaunchId(token, launchId).catch(() => "");
        if (machineId) onMachineId?.(machineId);
      }
      if (successStates.includes(operationState) && machineId) break;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    if (!successStates.includes(operationState)) {
      throw new Error("InstaBox machine creation did not finish within 180 seconds." +
        (lastOperationLookupError ? " Operation lookup: " + lastOperationLookupError : "") +
        " The automatic resolver checked the machine list using its launch label; inspect the InstaBox create operation.");
    }
  }

  if (!machineId && launchId) {
    for (let attempt = 0; attempt < 60 && !machineId; attempt += 1) {
      machineId = await findInstaBoxMachineByLaunchId(token, launchId).catch(() => "");
      if (!machineId) await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
  if (!machineId) {
    throw new Error("InstaBox did not return a machine ID. Automatic recovery searched for this launch's unique machine label but found no matching machine.");
  }
  onMachineId?.(machineId);

  let lastState = "unknown";
  let lastError = "";
  let lastLookupError = "";
  for (let attempt = 0; attempt < 180; attempt += 1) {
    try {
      const result = await apiRequest(token, "/v1/machines/" + encodeURIComponent(machineId));
      const current = readObject(result.machine ?? result);
      const runtime = readObject(current.runtime);
      lastState = String(current.state ?? "unknown").toLowerCase();
      lastError = String(current.lastError ?? current.last_error ?? current.error ?? "");
      lastLookupError = "";
      if (lastState === "running" && current.ready !== false && runtime.ready !== false) return machineId;
      if (["error", "failed", "deleted", "deleting", "stopped"].includes(lastState)) {
        throw new Error("InstaBox machine did not reach Running state (state: " + lastState + ")." +
          (lastError ? " Provider detail: " + lastError : "") +
          " Check the machine's InstaBox logs and create/start operation.");
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!isInstaBoxMachineNotFoundError(error)) throw error;
      lastLookupError = message;
      if (launchId && attempt % 5 === 0) {
        const recovered = await findInstaBoxMachineByLaunchId(token, launchId).catch(() => "");
        if (recovered && recovered !== machineId) {
          machineId = recovered;
          onMachineId?.(machineId);
        }
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error("InstaBox machine is still not ready after 180 seconds (last state: " + lastState + ")." +
    (lastError ? " Provider detail: " + lastError : "") +
    (lastLookupError ? " Last lookup: " + lastLookupError : "") +
    " Automatic recovery completed; no CLI installation was attempted.");
}
/** Reattach to this project's live machine, or return null when a new one is needed. */
async function reuseRunningInstaBoxSession(userId: string, projectId: string, cli: "kilo" | "opencode" | "aider") {
  const { data, error } = await adminClient().from("instabox_terminal_sessions")
    .select("machine_id").eq("user_id", userId).eq("project_id", projectId).eq("status", "running")
    .order("last_activity_at", { ascending: false }).limit(1).maybeSingle();
  if (error || !data) return null;
  const machineId = String(readObject(data).machine_id ?? "");
  if (!machineId) return null;
  try {
    const refreshed = await refreshInstaBoxTerminalSession(userId, projectId, machineId);
    return {
      sandboxName: "instabox:" + machineId, url: refreshed.url, token: refreshed.token,
      toolkitStatus: "skipped" as const, cli, provider: "instabox" as const,
      accountId: "instabox" as const, reused: true,
    };
  } catch (refreshError) {
    console.warn("[InstaBox] Existing machine could not be reattached; creating a new one:",
      refreshError instanceof Error ? refreshError.message : refreshError);
    return null;
  }
}

export async function startInstaBoxProjectTerminal(
  userId: string,
  projectId: string,
  sourceFiles: Record<string, string>,
  username: string,
  cli: "kilo" | "opencode" | "aider",
  binaryAssets: AgentProjectBinaryAsset[] = [],
) {
  const connection = await pluginConnection(userId);
  if (!connection) throw new Error("Connect InstaBox in Connections to start using DevStudio Terminal and Agent. Authorize your own InstaBox workspace, then return to this project and launch Agent.");
  const token = await refreshInstaBoxAccessToken(userId);
  // A healthy machine for this same project is reattached, so launching again or
  // opening a second tab keeps the running agent conversation. Otherwise every
  // machine previously assigned to this user is removed before creating a fresh
  // one, including machines whose DB row was lost.
  const db = adminClient();
  const reusable = await reuseRunningInstaBoxSession(userId, projectId, cli);
  if (reusable) return reusable;
  const userHash = createHash("sha256").update(userId).digest("hex").slice(0, 16);
  const projectHash = createHash("sha256").update(projectId).digest("hex").slice(0, 16);
  const { data: previousSessions, error: previousError } = await db.from("instabox_terminal_sessions")
    .select("project_id,machine_id,status").eq("user_id", userId)
    .in("status", ["starting", "running", "stopped", "error", "deleting"]);
  if (previousError) throw new Error("Could not check previous InstaBox sessions: " + previousError.message);

  const deletedMachineIds = new Set<string>();
  for (const item of Array.isArray(previousSessions) ? previousSessions : []) {
    const row = readObject(item);
    const oldProjectId = String(row.project_id ?? "");
    const oldMachineId = String(row.machine_id ?? "");
    if (!oldProjectId || !oldMachineId || deletedMachineIds.has(oldMachineId)) continue;
    await deleteInstaBoxTerminalSession(userId, oldProjectId, oldMachineId);
    deletedMachineIds.add(oldMachineId);
  }

  // Also find orphaned provider machines when a prior request died before saving
  // its machine ID to the database. Match the user-owned metadata label exactly.
  const machineQuery = new URLSearchParams();
  machineQuery.append("metadata", "user_hash:" + userHash);
  machineQuery.append("metadata", "managed_by:expertsteam-devstudio");
  const listed = await apiRequest(token, "/v1/machines?" + machineQuery.toString());
  const listedData = readObject(listed.data);
  const providerMachines = Array.isArray(listed.machines) ? listed.machines :
    Array.isArray(listedData.machines) ? listedData.machines :
    Array.isArray(listed.data) ? listed.data : [];
  for (const item of providerMachines) {
    const machine = readObject(item);
    const metadata = readObject(machine.metadata);
    const orphanId = String(machine.id ?? machine.machineId ?? machine.machine_id ?? "");
    if (!orphanId || metadata.user_hash !== userHash || metadata.managed_by !== "expertsteam-devstudio" || deletedMachineIds.has(orphanId)) continue;
    await deleteInstaBoxMachineAndWait(token, orphanId);
    deletedMachineIds.add(orphanId);
  }

  // Confirm the one-machine slot is clear before starting a new allocation.
  const remaining = await apiRequest(token, "/v1/machines?" + machineQuery.toString());
  const remainingData = readObject(remaining.data);
  const remainingMachines = Array.isArray(remaining.machines) ? remaining.machines :
    Array.isArray(remainingData.machines) ? remainingData.machines :
    Array.isArray(remaining.data) ? remaining.data : [];
  if (remainingMachines.some((item) => {
    const metadata = readObject(readObject(item).metadata);
    return metadata.user_hash === userHash && metadata.managed_by === "expertsteam-devstudio";
  })) {
    throw new Error("An earlier InstaBox machine is still being deleted. DevStudio will not create another machine until the old one is gone.");
  }
  let machineId = "";
  const machineName = ("et-" + createHash("sha256").update(userId + ":" + projectId + ":" + randomUUID()).digest("hex").slice(0, 24)).slice(0, 32);
  try {
    const launchId = randomUUID();
    const created = await apiRequest(token, "/v1/machines", {
      method: "POST",
      body: JSON.stringify({
        name: machineName,
        templateId: "agent-browser",
        deleteAfterSeconds: PROVIDER_DELETE_AFTER_SECONDS,
        metadata: {
          managed_by: "expertsteam-devstudio",
          user_hash: userHash,
          project_hash: projectHash,
          launch_id: launchId,
        },
      }),
    }, true);
    machineId = String(created.machineId ?? created.machine_id ?? readObject(created.machine).id ?? readObject(created.operation).machineId ?? readObject(created.operation).machine_id ?? "");
    machineId = await waitForMachine(token, created, (resolvedMachineId) => { machineId = resolvedMachineId; }, launchId);
    const workdir = WORKDIR;
    const cliFiles = Object.fromEntries(Object.entries(sourceFiles).filter(([filePath]) => !isSensitiveProjectPath(filePath) && !isInternalRuntimeProjectPath(filePath)));
    if (!Object.keys(cliFiles).length) throw new Error("This project has no safe source files to open in the terminal.");
    const managedFiles = {
      ...cliFiles,
      ".experts-terminal-session.md": "# DevStudio terminal session continuity\n\n- Read AGENTS.md before changing files.\n- Inspect the existing application before editing.\n- Preserve the real framework entry point and never replace the app with a starter template.\n- Confirm project-file sync before claiming changes are saved.\n",
      "AGENTS.md": buildExpertsCliInstructions(cliFiles),
    };
    const binaryEntries = binaryAssets.filter((asset) => safeRelativePath(asset.filePath) && !isInternalRuntimeProjectPath(asset.filePath)).map((asset) => ({ filePath: asset.filePath, bytes: asset.buffer }));
    const projectUpload = writeFiles(token, machineId, [
      ...Object.entries(managedFiles).map(([filePath, value]) => ({ filePath, bytes: Buffer.from(value, "utf8") })),
      ...binaryEntries,
    ]);
    const cliInstall = installCli(token, machineId, cli);
    const homeConfig = "/data/home/.config";
    await execMachine(token, machineId, "mkdir -p " + shellQuote(BRIDGE_DIR) + " " + shellQuote(homeConfig + "/kilo") + " " + shellQuote(homeConfig + "/opencode/themes") + " " + shellQuote(path.join(WORKDIR, ".kilo")));
    const kiloConfig = JSON.stringify(kiloCliPermissions(), null, 2) + "\n";
    const openCodeConfig = JSON.stringify(mergeOpenCodeV1Permissions(null), null, 2) + "\n";
    const tuiConfig = JSON.stringify(mergeOpenCodeV1TuiConfig(null), null, 2) + "\n";
    const cliConfig = JSON.stringify(mergeOpenCodeV2CliConfig(null), null, 2) + "\n";
    const openCodeTheme = JSON.stringify({"$schema":"https://opencode.ai/theme.json","defs":{},"theme":{"primary":{"dark":"#3B82F6","light":"#3B82F6"},"secondary":{"dark":"#60A5FA","light":"#60A5FA"},"accent":{"dark":"#38BDF8","light":"#38BDF8"},"error":{"dark":"#F87171","light":"#F87171"},"warning":{"dark":"#F59E0B","light":"#F59E0B"},"success":{"dark":"#10B981","light":"#10B981"},"info":{"dark":"#38BDF8","light":"#38BDF8"},"text":{"dark":"#E5EDF9","light":"#E5EDF9"},"textMuted":{"dark":"#8FA3BF","light":"#8FA3BF"},"background":{"dark":"#0B0F17","light":"#0B0F17"},"backgroundPanel":{"dark":"#111827","light":"#111827"},"backgroundElement":{"dark":"#172235","light":"#172235"},"border":{"dark":"#1E293B","light":"#1E293B"},"borderActive":{"dark":"#3B82F6","light":"#3B82F6"},"borderSubtle":{"dark":"#182438","light":"#182438"},"diffAdded":{"dark":"#10B981","light":"#10B981"},"diffRemoved":{"dark":"#F87171","light":"#F87171"},"diffContext":{"dark":"#8FA3BF","light":"#8FA3BF"},"diffHunkHeader":{"dark":"#60A5FA","light":"#60A5FA"},"diffHighlightAdded":{"dark":"#34D399","light":"#34D399"},"diffHighlightRemoved":{"dark":"#FCA5A5","light":"#FCA5A5"},"diffAddedBg":{"dark":"#102B2A","light":"#102B2A"},"diffRemovedBg":{"dark":"#321C27","light":"#321C27"},"diffContextBg":{"dark":"#111827","light":"#111827"},"diffLineNumber":{"dark":"#64748B","light":"#64748B"},"diffAddedLineNumberBg":{"dark":"#12352F","light":"#12352F"},"diffRemovedLineNumberBg":{"dark":"#3B202B","light":"#3B202B"},"markdownText":{"dark":"#DCE7F7","light":"#DCE7F7"},"markdownHeading":{"dark":"#60A5FA","light":"#60A5FA"},"markdownLink":{"dark":"#38BDF8","light":"#38BDF8"},"markdownLinkText":{"dark":"#60A5FA","light":"#60A5FA"},"markdownCode":{"dark":"#34D399","light":"#34D399"},"markdownBlockQuote":{"dark":"#8FA3BF","light":"#8FA3BF"},"markdownEmph":{"dark":"#F59E0B","light":"#F59E0B"},"markdownStrong":{"dark":"#E5EDF9","light":"#E5EDF9"},"markdownHorizontalRule":{"dark":"#334155","light":"#334155"},"markdownListItem":{"dark":"#60A5FA","light":"#60A5FA"},"markdownListEnumeration":{"dark":"#38BDF8","light":"#38BDF8"},"markdownImage":{"dark":"#38BDF8","light":"#38BDF8"},"markdownImageText":{"dark":"#8FA3BF","light":"#8FA3BF"},"markdownCodeBlock":{"dark":"#DCE7F7","light":"#DCE7F7"},"syntaxComment":{"dark":"#71839D","light":"#71839D"},"syntaxKeyword":{"dark":"#60A5FA","light":"#60A5FA"},"syntaxFunction":{"dark":"#38BDF8","light":"#38BDF8"},"syntaxVariable":{"dark":"#CBD5E1","light":"#CBD5E1"},"syntaxString":{"dark":"#34D399","light":"#34D399"},"syntaxNumber":{"dark":"#F59E0B","light":"#F59E0B"},"syntaxType":{"dark":"#22D3EE","light":"#22D3EE"},"syntaxOperator":{"dark":"#93C5FD","light":"#93C5FD"},"syntaxPunctuation":{"dark":"#A8B8CF","light":"#A8B8CF"}}}, null, 2) + "\n";
    const terminalToken = randomBytes(32).toString("hex");
    const usageSessionId = randomUUID();
    const bridgeFiles = [
      { filePath: ".config/kilo/kilo.jsonc", bytes: Buffer.from(kiloConfig) },
      { filePath: ".kilo/kilo.jsonc", bytes: Buffer.from(kiloConfig) },
      { filePath: ".config/opencode/opencode.json", bytes: Buffer.from(openCodeConfig) },
      { filePath: ".config/opencode/tui.json", bytes: Buffer.from(tuiConfig) },
      { filePath: ".config/opencode/cli.json", bytes: Buffer.from(cliConfig) },
      { filePath: ".config/opencode/themes/devstudio-blue.json", bytes: Buffer.from(openCodeTheme) },
      { filePath: ".experts-terminal-bridge/package.json", bytes: Buffer.from(JSON.stringify({ private: true, type: "commonjs", dependencies: { ws: "^8.18.3" } })) },
      { filePath: ".experts-terminal-bridge/server.cjs", bytes: Buffer.from(terminalBridgeSource(WORKDIR, BRIDGE_DIR)) },
      { filePath: ".experts-terminal-bridge/action.cjs", bytes: Buffer.from(terminalActionClientSource()) },
      { filePath: ".local/bin/devstudio", bytes: Buffer.from("#!/usr/bin/env bash\nexec node /data/home/.experts-terminal-bridge/action.cjs \"$@\"\n") },
      { filePath: ".experts-terminal-bridge/prompt.rc", bytes: Buffer.from(cliPrompt(
        username,
        cli,
        path.join(WORKDIR, ".experts-terminal-cli-state"),
        { projectId, accessToken: terminalToken, apiBaseUrl: APP_URL, sessionId: usageSessionId },
      )) },
      { filePath: ".experts-terminal-token", bytes: Buffer.from(terminalToken) },
    ];
    await projectUpload;
    await writeFiles(token, machineId, bridgeFiles);
    // Do not launch an agent against a partially provisioned bridge. Verify exact files through the provider API.
    for (const requiredPath of [".experts-terminal-bridge/server.cjs", ".experts-terminal-bridge/action.cjs", ".experts-terminal-bridge/prompt.rc", ".local/bin/devstudio"]) {
      const installed = await readMachineTextFile(token, machineId, requiredPath);
      if (!installed?.trim()) throw new Error("DevStudio terminal bridge provisioning is incomplete: " + requiredPath + " is missing after upload.");
    }
    await Promise.all([
      cliInstall,
      execMachine(token, machineId, "cd " + shellQuote(BRIDGE_DIR) + " && (node -e 'require(\"ws\")' >/dev/null 2>&1 || npm install --omit=optional --prefer-offline --no-audit --no-fund)", undefined, 180),
    ]);
    await execMachine(token, machineId,
      "chmod 700 " + shellQuote(path.join(BRIDGE_DIR, "action.cjs")) + " " + shellQuote(path.join(BRIDGE_DIR, "prompt.rc")) +
      " && chmod 755 " + shellQuote(path.join(WORKDIR, ".local/bin/devstudio")),
      undefined, 20);
    const terminalEnvironment = {
      TERMINAL_TOKEN: terminalToken,
      TERMINAL_CWD: WORKDIR,
      TERMINAL_PORT: String(PORT),
      TERMINAL_CLI_RELAUNCH_ENABLED: "1",
      EXPERT_AGENT_PROJECT_ID: projectId,
      EXPERT_AGENT_SESSION_ID: usageSessionId,
      EXPERT_AGENT_ACCESS_TOKEN: terminalToken,
      EXPERT_AGENT_USAGE_API_BASE_URL: APP_URL,
      EXPERT_AGENT_PROJECT_DIR: WORKDIR,
      EXPERT_AGENT_LEDGER_DIR: WORKDIR + "/.expert-agent/usage",
      KILO_ENABLE_EXA: "1",
      KILO_WEBSEARCH_PROVIDER: "kilo-exa",
      KILO_EXPERIMENTAL_SCOUT: "1",
      PATH: "/data/home/.local/bin:/data/home/.npm-global/bin:/opt/npm/bin:/usr/local/bin:/usr/bin:/bin",
    };
    await execMachine(token, machineId, "cd " + shellQuote(BRIDGE_DIR) + " && nohup node server.cjs > server.log 2>&1 < /dev/null &", terminalEnvironment, 20);
    await execMachine(token, machineId,
      "node -e " + shellQuote('fetch("http://127.0.0.1:' + PORT + '/health").then(async r=>{if(!r.ok||(await r.text()).trim()!=="ok")process.exit(1)}).catch(()=>process.exit(1))'),
      undefined, 20);
    const published = await apiRequest(token, "/v1/machines/" + encodeURIComponent(machineId) + "/ports", {
      method: "POST", body: JSON.stringify({ port: PORT, access: "private", rotateToken: true }),
    }, true);
    const portInfo = readObject(published.port);
    const tokenUrl = String(published.tokenUrl ?? published.token_url ?? portInfo.tokenUrl ?? portInfo.token_url ?? "");
    if (!tokenUrl) throw new Error("InstaBox did not return a private terminal port URL.");
    const terminalUrl = new URL(tokenUrl);
    terminalUrl.protocol = "wss:";
    terminalUrl.pathname = "/terminal";
    const db = adminClient();
    const sessionValues = {
      user_id: userId, project_id: projectId, machine_id: machineId, machine_name: machineName,
      status: "running", last_activity_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + SESSION_IDLE_TIMEOUT_SECONDS * 1000).toISOString(),
      terminal_url: terminalUrl.toString(), terminal_token: terminalToken,
    };
    const sessionWrite = await db.from("instabox_terminal_sessions").insert(sessionValues);
    if (sessionWrite.error) throw new Error("Could not register the InstaBox session: " + sessionWrite.error.message);
    // Confirm the command client can authenticate against the deployed API before exposing the terminal.
    const bridgeCheck = await execMachine(token, machineId,
      "PATH=" + shellQuote("/data/home/.local/bin:/data/home/.npm-global/bin:/usr/local/bin:/usr/bin:/bin") + " devstudio doctor",
      terminalEnvironment, 30);
    if (!bridgeCheck.includes('"authenticated": true')) {
      throw new Error("DevStudio action bridge health check did not confirm an authenticated session: " + bridgeCheck.slice(-1600));
    }
    return {
      sandboxName: "instabox:" + machineId, url: terminalUrl.toString(), token: terminalToken,
      toolkitStatus: "skipped" as const, cli, provider: "instabox" as const,
      accountId: "instabox" as const, reused: false,
    };
  } catch (error) {
    const originalError = error instanceof Error ? error : new Error(String(error));
    if (machineId) {
      // Collect provider-side evidence before deleting the failed machine.
      // The logs endpoint works in every machine state and does not wake it.
      try {
        const diagnostics = await apiRequest(
          token,
          "/v1/machines/" + encodeURIComponent(machineId) + "/logs?tail=100",
        );
        const operations = Array.isArray(diagnostics.operations) ? diagnostics.operations : [];
        const operationSummary = operations.slice(-12).map((item) => {
          const operation = readObject(item);
          return {
            type: operation.type ?? operation.action ?? operation.kind,
            status: operation.status,
            error: operation.error ?? operation.message,
          };
        }).filter((item) => item.type || item.status || item.error);
        const consoleLog = typeof diagnostics.console === "string" ? diagnostics.console : "";
        console.error("[InstaBox] Startup failure diagnostics:", {
          machineId,
          originalError: originalError.message,
          state: diagnostics.state,
          consoleTail: consoleLog.slice(-12000),
          operations: operationSummary,
          consoleUnavailable: diagnostics.consoleUnavailable === true,
        });
      } catch (diagnosticError) {
        console.error("[InstaBox] Could not retrieve startup failure diagnostics:", {
          machineId,
          originalError: originalError.message,
          diagnosticError: diagnosticError instanceof Error ? diagnosticError.message : String(diagnosticError),
        });
      }

      // Always attempt deletion after diagnostics; never let cleanup mask the
      // original startup failure.
      await deleteInstaBoxMachineAndWait(token, machineId).catch((cleanupError) =>
        console.error("[InstaBox] Failed to clean up a machine after startup failure:", cleanupError));
    }
    throw originalError;
  }
}

async function deleteInstaBoxMachineAndWait(token: string, machineId: string) {
  const endpoint = "/v1/machines/" + encodeURIComponent(machineId);
  let current: JsonRecord;
  try {
    const response = await apiRequest(token, endpoint);
    current = readObject(response.machine ?? response);
  } catch (error) {
    if (isInstaBoxMachineNotFoundError(error)) return { deleted: true, alreadyGone: true };
    throw error;
  }

  const currentState = String(current.state ?? "").toLowerCase();
  if (currentState === "deleted") return { deleted: true, alreadyGone: true };
  if (currentState !== "deleted") {
    let operationId = "";
    if (currentState !== "deleting") {
      // InstaBox lifecycle endpoints return an asynchronous operation. A 202
      // response is not proof of deletion; retain and poll its operation ID.
      const response = await apiRequest(token, endpoint, { method: "DELETE" }, true, machineId);
      const data = readObject(response.data);
      const operation = readObject(response.operation ?? data.operation ?? response.result ?? response);
      operationId = String(
        response.operationId ?? response.operation_id ?? data.operationId ?? data.operation_id ??
        operation.id ?? (typeof response.id === "string" && response.id.startsWith("op_") ? response.id : ""),
      );
    }

    if (operationId) {
      let operationState = "";
      for (let attempt = 0; attempt < 300; attempt += 1) {
        const response = await apiRequest(token, "/v1/operations/" + encodeURIComponent(operationId));
        const data = readObject(response.data);
        const operation = readObject(response.operation ?? data.operation ?? response);
        operationState = String(operation.state ?? operation.status ?? operation.phase ?? "").toLowerCase();
        if (["failed", "error", "cancelled", "canceled"].includes(operationState)) {
          const detail = readObject(operation.error);
          throw new Error("InstaBox machine deletion failed (" + operationState + "): " +
            String(detail.message ?? operation.error ?? operation.message ?? "No provider error details were returned."));
        }
        if (["succeeded", "success", "completed", "done"].includes(operationState)) break;
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
      if (!["succeeded", "success", "completed", "done"].includes(operationState)) {
        throw new Error("InstaBox deletion operation " + operationId + " did not finish within 300 seconds. DevStudio will not create a replacement machine.");
      }
    }

    // Confirm the resource itself is gone. Do not rely only on an accepted
    // DELETE request or a transient "deleting" state.
    for (let attempt = 0; attempt < 300; attempt += 1) {
      try {
        const response = await apiRequest(token, endpoint);
        const machine = readObject(response.machine ?? response);
        const state = String(machine.state ?? "").toLowerCase();
        if (state === "deleted") return { deleted: true };
        if (state && state !== "deleting") {
          throw new Error("InstaBox machine " + machineId + " remains in state '" + state + "' after its delete operation.");
        }
      } catch (error) {
        if (isInstaBoxMachineNotFoundError(error)) return { deleted: true };
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
  throw new Error("InstaBox has not confirmed deletion of machine " + machineId + ". DevStudio will wait rather than create another machine.");
}

export async function stopInstaBoxTerminalSession(userId: string, projectId: string, machineId: string) {
  return deleteInstaBoxTerminalSession(userId, projectId, machineId);
}

export async function deleteInstaBoxTerminalSession(userId: string, projectId: string, machineId: string) {
  const db = adminClient();
  const { data: session, error } = await db.from("instabox_terminal_sessions")
    .select("machine_id,terminal_token").eq("user_id", userId).eq("project_id", projectId)
    .eq("machine_id", machineId).in("status", ["starting", "running", "stopped", "error", "deleting"]).maybeSingle();
  if (error) throw new Error("Could not verify InstaBox session ownership: " + error.message);
  const token = await refreshInstaBoxAccessToken(userId);
  if (session) {
    const sessionRow = readObject(session);
    if (typeof sessionRow.terminal_token === "string" && sessionRow.terminal_token) {
      try {
        await checkpointInstaBoxUsageLedger(userId, projectId, machineId);
      } catch (checkpointError) {
        // Usage reconciliation must never strand a billable provider machine.
        // Record the failure for operators, then continue with deletion.
        console.error("[InstaBox] Usage checkpoint failed; continuing machine deletion:", {
          machineId,
          projectId,
          error: checkpointError instanceof Error ? checkpointError.message : String(checkpointError),
        });
      }
    }
    const { error: markError } = await db.from("instabox_terminal_sessions").update({ status: "deleting" })
      .eq("machine_id", machineId).eq("user_id", userId);
    if (markError) throw new Error("Could not mark InstaBox machine for deletion: " + markError.message);
  } else {
    // A lost/stale database row must not leave a provider machine alive. Verify
    // the machine's immutable user ownership label before deleting an orphan.
    const userHash = createHash("sha256").update(userId).digest("hex").slice(0, 16);
    const projectHash = createHash("sha256").update(projectId).digest("hex").slice(0, 16);
    let providerMachine: JsonRecord;
    try {
      const response = await apiRequest(token, "/v1/machines/" + encodeURIComponent(machineId));
      providerMachine = readObject(response.machine ?? response);
    } catch (lookupError) {
      if (isInstaBoxMachineNotFoundError(lookupError)) {
        return { stopped: true, deleted: true, alreadyGone: true };
      }
      throw lookupError;
    }
    const metadata = readObject(providerMachine.metadata);
    if (metadata.user_hash !== userHash || metadata.project_hash !== projectHash || metadata.managed_by !== "expertsteam-devstudio") {
      throw new Error("Refusing to delete an InstaBox machine that cannot be verified as belonging to this DevStudio user.");
    }
  }
  await deleteInstaBoxMachineAndWait(token, machineId);
  const { error: updateError } = await db.from("instabox_terminal_sessions").update({
    status: "deleted", deleted_at: new Date().toISOString(), terminal_url: "", terminal_token: "",
  }).eq("machine_id", machineId).eq("user_id", userId);
  if (updateError) throw new Error("InstaBox machine was deleted, but its DevStudio session state could not be saved: " + updateError.message);
  return { stopped: true, deleted: true };
}

export async function deleteOrphanedInstaBoxMachinesForUser(userId: string) {
  const token = await refreshInstaBoxAccessToken(userId);
  const userHash = createHash("sha256").update(userId).digest("hex").slice(0, 16);
  const query = new URLSearchParams({ metadata: "user_hash:" + userHash });
  const listed = await apiRequest(token, "/v1/machines?" + query.toString());
  const listedData = readObject(listed.data);
  const machines = Array.isArray(listed.machines) ? listed.machines :
    Array.isArray(listedData.machines) ? listedData.machines :
    Array.isArray(listed.data) ? listed.data : [];
  const owned = machines.flatMap((item) => {
    const machine = readObject(item);
    const metadata = readObject(machine.metadata);
    const machineId = String(machine.id ?? machine.machineId ?? machine.machine_id ?? "");
    return machineId && metadata.user_hash === userHash && metadata.managed_by === "expertsteam-devstudio"
      ? [machineId] : [];
  });
  const results = await Promise.all(owned.map(async (machineId) => {
    try {
      await deleteInstaBoxMachineAndWait(token, machineId);
      return { machineId, deleted: true };
    } catch (error) {
      console.error("[InstaBox] Orphan machine cleanup failed:", machineId, error);
      return { machineId, deleted: false, error: error instanceof Error ? error.message : String(error) };
    }
  }));
  const failed = results.filter((result) => !result.deleted);
  if (failed.length) {
    throw new Error("Could not delete every orphaned InstaBox machine: " + failed.map((result) => result.machineId).join(", "));
  }
  return { scanned: owned.length, deleted: results.length };
}

export async function cleanupExpiredInstaBoxTerminalSessions() {
  const db = adminClient();
  const { data: sessions, error } = await db.from("instabox_terminal_sessions")
    .select("user_id,project_id,machine_id,expires_at")
    .in("status", ["starting", "running", "stopped", "error", "deleting"])
    .lte("expires_at", new Date().toISOString())
    .order("expires_at", { ascending: true })
    .limit(5);
  if (error) throw new Error("Could not list expired InstaBox sessions: " + error.message);

  const rows = Array.isArray(sessions) ? sessions : [];
  const results = await Promise.all(rows.map(async (item) => {
    const row = readObject(item);
    const userId = String(row.user_id ?? "");
    const projectId = String(row.project_id ?? "");
    const machineId = String(row.machine_id ?? "");
    if (!userId || !projectId || !machineId) return null;
    try {
      const result = await deleteInstaBoxTerminalSession(userId, projectId, machineId);
      return { machineId, deleted: result.deleted };
    } catch (error) {
      console.error("[InstaBox] Expired machine cleanup failed:", machineId, error);
      // The provider deletes machines by itself after 24 hours. Without this, a
      // member whose InstaBox authorization was revoked keeps a failing row at
      // the front of this oldest-first batch and blocks newer expired machines.
      const expiredAt = Date.parse(String(row.expires_at ?? ""));
      if (Number.isFinite(expiredAt) && Date.now() - expiredAt > ABANDONED_SESSION_AFTER_MS) {
        const { error: closeError } = await db.from("instabox_terminal_sessions").update({
          status: "deleted", deleted_at: new Date().toISOString(), terminal_url: "", terminal_token: "",
        }).eq("machine_id", machineId).eq("user_id", userId);
        if (closeError) console.error("[InstaBox] Could not close abandoned session:", machineId, closeError.message);
      }
      return { machineId, deleted: false, error: error instanceof Error ? error.message : String(error) };
    }
  }));
  return { scanned: rows.length, results: results.filter((result): result is NonNullable<typeof result> => result !== null) };
}

export async function touchInstaBoxTerminalSession(userId: string, projectId: string, machineId: string) {
  const now = new Date().toISOString();
  const { data, error } = await adminClient().from("instabox_terminal_sessions")
    .update({
      last_activity_at: now,
      expires_at: new Date(Date.now() + SESSION_IDLE_TIMEOUT_SECONDS * 1000).toISOString(),
    })
    .eq("user_id", userId).eq("project_id", projectId).eq("machine_id", machineId).eq("status", "running")
    .select("machine_id").maybeSingle();
  if (error) throw new Error("Could not record InstaBox terminal activity: " + error.message);
  if (!data) throw new Error("This InstaBox terminal session has expired or is no longer available.");
  return { ok: true };
}

export async function refreshInstaBoxTerminalSession(userId: string, projectId: string, machineId: string) {
  const db = adminClient();
  const { data, error } = await db.from("instabox_terminal_sessions")
    .select("machine_id,terminal_url,terminal_token").eq("user_id", userId).eq("project_id", projectId).eq("machine_id", machineId)
    .eq("status", "running").maybeSingle();
  if (error) throw new Error("Could not refresh InstaBox session activity: " + error.message);
  if (!data) throw new Error("This InstaBox terminal session has expired or is no longer available.");
  const token = await refreshInstaBoxAccessToken(userId);
  const session = readObject(data);
  const terminalToken = String(session.terminal_token ?? "");
  if (!terminalToken) throw new Error("The InstaBox terminal authentication token is missing. Reconnect the workspace.");
  const healthCheck = "node -e " + shellQuote('fetch("http://127.0.0.1:' + PORT + '/health").then(async r=>{if(!r.ok||(await r.text()).trim()!=="ok")process.exit(1)}).catch(()=>process.exit(1))');
  try {
    await execMachine(token, machineId, healthCheck, undefined, 5);
  } catch {
    // The machine can remain Running even after its terminal bridge process exits.
    // Restart only the bridge, then verify health before returning its saved URL.
    await execMachine(token, machineId,
      "cd " + shellQuote(BRIDGE_DIR) + " && nohup node server.cjs > server.log 2>&1 < /dev/null &",
      {
        TERMINAL_TOKEN: terminalToken,
        TERMINAL_CWD: WORKDIR,
        TERMINAL_PORT: String(PORT),
        TERMINAL_CLI_RELAUNCH_ENABLED: "1",
        EXPERT_AGENT_PROJECT_ID: projectId,
        EXPERT_AGENT_ACCESS_TOKEN: terminalToken,
        EXPERT_AGENT_USAGE_API_BASE_URL: APP_URL,
        EXPERT_AGENT_PROJECT_DIR: WORKDIR,
        EXPERT_AGENT_LEDGER_DIR: WORKDIR + "/.expert-agent/usage",
        KILO_ENABLE_EXA: "1",
        KILO_WEBSEARCH_PROVIDER: "kilo-exa",
        KILO_EXPERIMENTAL_SCOUT: "1",
        PATH: "/data/home/.npm-global/bin:/data/home/.local/bin:/opt/npm/bin:/usr/local/bin:/usr/bin:/bin",
      },
      10,
    );
    let healthy = false;
    for (let attempt = 0; attempt < 6; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      try {
        await execMachine(token, machineId, healthCheck, undefined, 5);
        healthy = true;
        break;
      } catch { /* allow the bridge a moment to bind its port */ }
    }
    if (!healthy) throw new Error("The InstaBox machine is running, but its terminal bridge could not be restored. Check .experts-terminal-bridge/server.log.");
  }
  // Private InstaBox port URLs contain a provider token. Rotate it on every
  // reconnect so a stale browser URL cannot keep failing WebSocket handshakes.
  const published = await apiRequest(token, "/v1/machines/" + encodeURIComponent(machineId) + "/ports", {
    method: "POST", body: JSON.stringify({ port: PORT, access: "private", rotateToken: true }),
  }, true);
  const portInfo = readObject(published.port);
  const tokenUrl = String(published.tokenUrl ?? published.token_url ?? portInfo.tokenUrl ?? portInfo.token_url ?? "");
  if (!tokenUrl) throw new Error("InstaBox did not return a refreshed private terminal port URL.");
  const terminalUrl = new URL(tokenUrl);
  terminalUrl.protocol = "wss:";
  terminalUrl.pathname = "/terminal";
  const { error: updateError } = await db.from("instabox_terminal_sessions")
    .update({
      terminal_url: terminalUrl.toString(),
      last_activity_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + SESSION_IDLE_TIMEOUT_SECONDS * 1000).toISOString(),
    })
    .eq("user_id", userId).eq("project_id", projectId).eq("machine_id", machineId).eq("status", "running");
  if (updateError) throw new Error("Could not refresh InstaBox session activity: " + updateError.message);
  return { ok: true, url: terminalUrl.toString(), token: terminalToken };
}

export async function writeInstaBoxTerminalFiles(userId: string, projectId: string, machineId: string, files: Record<string, string>, binaryAssets: AgentProjectBinaryAsset[] = [], deletePaths: string[] = []) {
  const db = adminClient();
  const { data: session, error } = await db.from("instabox_terminal_sessions")
    .select("machine_id").eq("user_id", userId).eq("project_id", projectId).eq("machine_id", machineId).eq("status", "running").maybeSingle();
  if (error || !session) throw new Error("Your InstaBox terminal session is unavailable. Reconnect it before syncing.");
  const token = await refreshInstaBoxAccessToken(userId);
  const textEntries = Object.entries(files).filter(([filePath]) => safeRelativePath(filePath) && !isInternalRuntimeProjectPath(filePath));
  const assets = binaryAssets.filter((asset) => safeRelativePath(asset.filePath) && !isInternalRuntimeProjectPath(asset.filePath));
  await writeFiles(token, machineId, [
    ...textEntries.map(([filePath, value]) => ({ filePath, bytes: Buffer.from(value, "utf8") })),
    ...assets.map((asset) => ({ filePath: asset.filePath, bytes: asset.buffer })),
  ]);
  const safeDeletes = deletePaths.filter((filePath) => safeRelativePath(filePath) && !isInternalRuntimeProjectPath(filePath));
  if (safeDeletes.length) {
    await execMachine(token, machineId, "rm -f -- " + safeDeletes.map((filePath) => shellQuote(path.join(WORKDIR, filePath))).join(" "));
  }
  await touchInstaBoxTerminalSession(userId, projectId, machineId);
  return { ok: true };
}

export async function readInstaBoxTerminalFiles(userId: string, projectId: string, machineId: string) {
  const db = adminClient();
  const { data: session, error } = await db.from("instabox_terminal_sessions")
    .select("machine_id").eq("user_id", userId).eq("project_id", projectId).eq("machine_id", machineId).eq("status", "running").maybeSingle();
  if (error || !session) throw new Error("Your InstaBox terminal session is unavailable. Reconnect it before syncing.");
  const token = await refreshInstaBoxAccessToken(userId);
  const files: Record<string, string> = {};
  const binaryAssets: AgentProjectBinaryAsset[] = [];
  const mimeByExtension: Record<string, string> = {
    png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif",
    svg: "image/svg+xml", ico: "image/x-icon", avif: "image/avif", mp4: "video/mp4", webm: "video/webm",
    mp3: "audio/mpeg", wav: "audio/wav", pdf: "application/pdf", zip: "application/zip",
    woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf", otf: "font/otf",
  };
  const seen = new Set<string>();
  const downloads: Array<{ fullPath: string; relative: string; row: JsonRecord }> = [];
  const walk = async (directory: string, depth: number): Promise<void> => {
    if (depth > 16) return;
    let cursor = "";
    do {
      const query = new URLSearchParams({ path: directory, depth: "1", limit: "1000" });
      if (cursor) query.set("cursor", cursor);
      const listing = await apiRequest(token, "/v1/machines/" + encodeURIComponent(machineId) + "/files?" + query.toString());
      const listingData = readObject(listing.data);
      const entries = Array.isArray(listing.files) ? listing.files : Array.isArray(listing.entries) ? listing.entries : Array.isArray(listingData.files) ? listingData.files as unknown[] : [];
      for (const item of entries) {
      const row = readObject(item);
      const rawPath = String(row.path ?? row.name ?? "");
      if (!rawPath) continue;
      const fullPath = rawPath.startsWith("/") ? rawPath : path.join(directory, rawPath);
      const relative = fullPath.startsWith(WORKDIR + "/") ? fullPath.slice(WORKDIR.length + 1) : "";
      if (!relative || !safeRelativePath(relative) || isInternalRuntimeProjectPath(relative) || seen.has(relative) || row.type === "symlink" || row.isSymlink === true) continue;
      seen.add(relative);
      if (row.type === "dir" || row.type === "directory" || row.isDirectory === true || row.is_dir === true || row.isDir === true) {
        await walk(fullPath, depth + 1);
        continue;
      }
      downloads.push({ fullPath, relative, row });
      }
      cursor = String(listing.next_cursor ?? listing.nextCursor ?? "");
    } while (cursor);
  };
  await walk(WORKDIR, 0);

  // Downloading one file per round trip made every sync slow on real projects.
  const downloadNext = async (): Promise<void> => {
    for (let item = downloads.shift(); item; item = downloads.shift()) {
      const { fullPath, relative, row } = item;
      const response = await fetch(API + "/v1/machines/" + encodeURIComponent(machineId) + "/files/content?path=" + encodeURIComponent(fullPath), {
        headers: { Authorization: "Bearer " + token, Accept: "application/octet-stream" },
        signal: AbortSignal.timeout(60_000),
      });
      if (response.status === 404) continue; // removed while the snapshot was being taken
      if (!response.ok) throw new Error("Could not download InstaBox project file " + relative + " (HTTP " + response.status + ").");
      const bytes = Buffer.from(await response.arrayBuffer());
      const extension = relative.split(".").pop()?.toLowerCase() ?? "";
      const mimeType = response.headers.get("content-type")?.split(";")[0] || String(row.mimeType ?? row.mime_type ?? mimeByExtension[extension] ?? "text/plain");
      const binaryExtension = /^(png|jpe?g|webp|gif|avif|ico|mp4|webm|mov|mp3|wav|ogg|pdf|zip|gz|woff2?|ttf|otf|bin|wasm)$/i.test(extension);
      const isBinary = row.isBinary === true || binaryExtension || mimeType.startsWith("image/") || mimeType.startsWith("video/") || mimeType.startsWith("audio/") ||
        mimeType === "application/pdf" || mimeType === "application/zip" || mimeType.startsWith("font/") || mimeType === "application/wasm";
      if (isBinary) {
        binaryAssets.push({ filePath: relative, buffer: bytes, mimeType, sha256: createHash("sha256").update(bytes).digest("hex") });
      } else {
        files[relative] = bytes.toString("utf8");
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(8, downloads.length) }, () => downloadNext()));
  return { files, binaryAssets };
}
