import { appUrl } from "@/lib/app-url";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { posix as path } from "node:path";
import { Daytona } from "@daytona/sdk";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { VISUAL_SELECT_BRIDGE } from "@/lib/sandbox";
import { isInternalRuntimeProjectPath, isSensitiveProjectPath } from "@/lib/agent-project-paths";

export type AgentProjectFiles = Record<string, string>;

const META_FILE = ".experts-agent-files.json";
const BRIDGE_DIR = ".experts-terminal-bridge";
const TOKEN_FILE = ".experts-terminal-token";
const TERMINAL_PORT = 4175;
const WORKSPACE_IDLE_MINUTES = 30;
export const DAYTONA_TERMINAL_SESSION_TTL_MINUTES = 12 * 60;
export const DAYTONA_FREE_TERMINAL_RESOURCES = { cpu: 1, memory: 1 } as const;
export const DAYTONA_FREE_TERMINAL_MIN_MEMORY_BYTES = 1024 * 1024 * 1024;
// CLI sandboxes are disposable: active terminal use refreshes Daytona activity,
// idle sessions auto-stop, and a 12-hour wall-clock TTL is the final cleanup guard.
// In the v0 SDK, auto-stop 0 disables idle stop and auto-delete 0 deletes immediately after stop.

type CliName = "kilo" | "opencode" | "aider";
type CommandResponse = { result?: string; artifacts?: { stdout?: string }; exitCode?: number };
type DaytonaSnapshot = { id?: string; name?: string; sandboxId?: string; sourceSandboxId?: string };
type DaytonaSandbox = {
  id?: string;
  name?: string;
  state?: string;
  cpu?: number;
  memory?: number;
  start: (timeout?: number) => Promise<void>;
  refreshData?: () => Promise<void>;
  resize?: (resources: { cpu?: number; memory?: number; disk?: number }, timeout?: number) => Promise<void>;
  stop: () => Promise<void>;
  delete: (timeout?: number, force?: boolean) => Promise<void>;
  setAutostopInterval?: (interval: number) => Promise<void>;
  setAutoDeleteInterval?: (interval: number) => Promise<void>;
  setTtl?: (ttlMinutes: number) => Promise<void>;
  setPublic?: (isPublic: boolean) => Promise<void>;
  refreshActivity?: () => Promise<void>;
  getWorkDir?: () => Promise<string>;
  getPreviewLink: (port: number) => Promise<{ url: string; token?: string }>;
  getSignedPreviewUrl?: (port: number, expiresInSeconds?: number) => Promise<{ url: string; token?: string }>;
  fs: {
    downloadFile: (filePath: string) => Promise<Buffer>;
    uploadFile: (file: Buffer, filePath: string) => Promise<void>;
    uploadFiles: (files: Array<{ destination: string; source: Buffer }>) => Promise<void>;
  };
  process: {
    executeCommand: (script: string, cwd?: string, env?: Record<string, string>, timeout?: number) => Promise<CommandResponse>;
  };
};
type DaytonaApi = {
  get: (name: string) => Promise<DaytonaSandbox>;
  list: () => AsyncIterable<DaytonaSandbox>;
  create: (options: Record<string, unknown>) => Promise<DaytonaSandbox>;
  snapshot?: {
    list: (query: { page: number; limit: number; sourceSandboxId: string }) => Promise<{ items?: DaytonaSnapshot[]; totalPages?: number }>;
    delete: (snapshot: DaytonaSnapshot) => Promise<void>;
  };
};

/* eslint-disable no-control-regex */
export type DaytonaAccountId = "daytona1" | "daytona2";

function daytonaTarget(accountId: DaytonaAccountId): string | undefined {
  const configured = (accountId === "daytona2" ? process.env.DAYTONA_TARGET_2 : process.env.DAYTONA_TARGET)?.trim();
  // Never guess "us" or "eu": Daytona organizations can have different
  // container-region entitlements and each organization owns its default.
  return configured && configured !== "earth" ? configured : undefined;
}

function client(accountId: DaytonaAccountId = "daytona1", useConfiguredTarget = true, apiKeyOverride?: string) {
  const apiKey = apiKeyOverride?.trim() || (accountId === "daytona2" ? process.env.DAYTONA_API_KEY_2 : process.env.DAYTONA_API_KEY)?.trim();
  if (!apiKey) throw new Error(accountId === "daytona2"
    ? "The second Daytona account is not configured. Add DAYTONA_API_KEY_2 to the Vercel server environment."
    : "Daytona is not configured. Add DAYTONA_API_KEY to the Vercel server environment.");
  const target = useConfiguredTarget ? daytonaTarget(accountId) : undefined;
  // The SDK also reads DAYTONA_TARGET from process.env when target is omitted.
  // Temporarily mask that global override so the organization default is used
  // for the fallback client; restore it immediately after synchronous setup.
  const environmentTarget = process.env.DAYTONA_TARGET;
  delete process.env.DAYTONA_TARGET;
  try {
    const api = new Daytona({ apiKey, ...(target ? { target } : {}) }) as unknown as DaytonaApi;
    return { api };
  } finally {
    if (environmentTarget !== undefined) process.env.DAYTONA_TARGET = environmentTarget;
  }
}

function isDaytonaRegionError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /region.{0,60}(not available|unavailable)|no default region|default region.{0,40}(missing|not set)/i.test(message);
}

function accountFromSandboxName(name: string): DaytonaAccountId {
  return name.startsWith("experts-terminal-2-") ? "daytona2" : "daytona1";
}

function shellQuote(value: string) {
  return "'" + value.replace(/'/g, "'\\''") + "'";
}

function cleanOutput(value: string) {
  return value
    .replace(/\x1B\[[0-?]*[ -/]*[@-~]/g, "")
    .replace(/\x1B\][^\x07]*(?:\x07|\x1B\\)/g, "")
    .replace(/\r\n?/g, "\n")
    .slice(-30_000);
}

export function daytonaTerminalSandboxName(userId: string, projectId: string, accountId: DaytonaAccountId = "daytona1", sessionId?: string) {
  const owner = createHash("sha256").update(userId).digest("hex").slice(0, 12);
  const project = createHash("sha256").update(projectId).digest("hex").slice(0, 12);
  const prefix = accountId === "daytona2" ? "experts-terminal-2-" : "experts-terminal-";
  // Every CLI launch gets a unique disposable session, regardless of user rank.
  return prefix + owner + "-" + project + "-p1" + (sessionId ? "-s" + sessionId.replace(/[^a-f0-9]/gi, "").slice(0, 8) : "");
}
export function isDaytonaProjectTerminalSandboxName(
  userId: string,
  projectId: string,
  accountId: DaytonaAccountId,
  sandboxName: string,
) {
  const baseName = daytonaTerminalSandboxName(userId, projectId, accountId);
  if (sandboxName === baseName) return true;
  const suffix = sandboxName.startsWith(baseName + "-s") ? sandboxName.slice(baseName.length + 2) : "";
  return /^[a-f0-9]{8}$/i.test(suffix);
}

export function assertDaytonaTerminalSandboxName(userId: string, name: string, projectId?: string) {
  const owner = createHash("sha256").update(userId).digest("hex").slice(0, 12);
  const project = projectId ? createHash("sha256").update(projectId).digest("hex").slice(0, 12) : "";
  const current = /^experts-terminal-(?:2-)?([a-f0-9]{12})-([a-f0-9]{12})(?:-p1)?(?:-s[a-f0-9]{8})?$/i.exec(name);
  const legacyPrefix = "experts-terminal-" + owner + "-";
  const legacyId = name.startsWith(legacyPrefix) ? name.slice(legacyPrefix.length) : "";
  const legacySession = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(legacyId);
  const validCurrent = Boolean(current && current[1] === owner && (!project || current[2] === project));
  if (!validCurrent && !( !projectId && legacySession)) throw new Error("This terminal session does not belong to this project and signed-in account.");
  return name;
}
export async function getDaytonaProjectPortForwardUrl(sandboxName: string, port: number, apiKeyOverride?: string) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("Choose a valid TCP port between 1 and 65535.");
  }
  const sandbox = await getExistingSandboxForAccount(accountFromSandboxName(sandboxName), sandboxName, apiKeyOverride);
  if (!sandbox) throw new Error("Your saved Daytona workspace could not be found.");
  if (["stopped", "archived"].includes(String(sandbox.state ?? "").toLowerCase())) {
    await sandbox.start(120);
  }
  const preview = await getSignedDaytonaPreviewUrl(sandbox, port);
  const url = new URL(preview);
  if (url.protocol !== "https:" || !url.hostname) {
    throw new Error("Daytona returned an invalid port-forwarding URL.");
  }
  return { url: url.toString(), port };
}


function isDaytonaNotFound(error: unknown): boolean {
  const value = error && typeof error === "object" ? error as { status?: unknown; statusCode?: unknown } : {};
  const status = value.status ?? value.statusCode;
  const message = error instanceof Error ? error.message : String(error);
  return Number(status) === 404 || /\b404\b|sandbox.{0,80}(not found|does not exist)|not found/i.test(message);
}

async function getSignedDaytonaPreviewUrl(sandbox: DaytonaSandbox, port: number, expiresInSeconds = 3600): Promise<string> {
  if (typeof sandbox.getSignedPreviewUrl !== "function") {
    throw new Error("This Daytona SDK version does not support private signed preview URLs. Update the Daytona SDK before exposing sandbox ports.");
  }
  const signed = await sandbox.getSignedPreviewUrl(port, expiresInSeconds);
  const url = new URL(signed.url);
  if (url.protocol !== "https:" || !url.hostname) {
    throw new Error("Daytona returned an invalid signed preview URL.");
  }
  return url.toString();
}

async function getExistingSandboxByName(api: DaytonaApi, name: string): Promise<DaytonaSandbox | undefined> {
  try {
    // Daytona v0 supports get() by exact sandbox ID or name. This avoids
    // listing every sandbox on the account whenever an Agent workspace opens.
    return await api.get(name);
  } catch (error) {
    if (isDaytonaNotFound(error)) return undefined;
    throw error;
  }
}

async function getExistingSandboxForAccount(accountId: DaytonaAccountId, name: string, apiKeyOverride?: string): Promise<DaytonaSandbox | undefined> {
  const configuredTarget = daytonaTarget(accountId);
  try {
    return await getExistingSandboxByName(client(accountId, true, apiKeyOverride).api, name);
  } catch (error) {
    if (!configuredTarget || !isDaytonaRegionError(error)) throw error;
    return getExistingSandboxByName(client(accountId, false, apiKeyOverride).api, name);
  }
}

async function getOrCreateSandbox(api: DaytonaApi, name: string, idleTimeoutMinutes = WORKSPACE_IDLE_MINUTES, persistentTerminal = false, targetOverride?: string, terminalWorkspace = false, lifetimeMinutes?: number): Promise<DaytonaSandbox> {
  // A member's run may never outlast the machine time they have left.
  const ttlMinutes = Math.min(terminalWorkspace ? DAYTONA_TERMINAL_SESSION_TTL_MINUTES : Infinity, lifetimeMinutes ?? Infinity);
  const hasTtl = Number.isFinite(ttlMinutes);
  // Every terminal session expires after its configured idle window; stopped sandboxes are then deleted immediately.
  const autoStopInterval = terminalWorkspace
    ? (idleTimeoutMinutes > 0 ? idleTimeoutMinutes : WORKSPACE_IDLE_MINUTES)
    : idleTimeoutMinutes;
  // Session sandboxes are disposable: delete immediately after Daytona stops them.
  const autoDeleteInterval = 0;
  // Use Daytona's documented free default: 1 vCPU, 1 GiB RAM, 3 GiB disk.
  // Do not request custom resources or invoke resize: resize is not enabled
  // for every organization and can fail with Cannot POST .../resize.
  // Only create after a confirmed not-found response. A timeout, auth or region
  // error is ambiguous: creating now could duplicate the user's persistent CLI.
  let sandbox: DaytonaSandbox | undefined;
  if (persistentTerminal) {
    sandbox = await getExistingSandboxByName(api, name);
  }

  if (!sandbox) {
    try {
      sandbox = await api.create({
        name,
        language: "typescript",
        public: false,
        // Member sessions are explicitly ephemeral: no resumable workspace or snapshots.
        ephemeral: !persistentTerminal,
        ...(persistentTerminal && targetOverride ? { target: targetOverride } : {}),
        autoStopInterval,
        autoDeleteInterval,
        ...(hasTtl ? { ttlMinutes } : {}),
      });
    } catch (createError) {
      const createMessage = createError instanceof Error ? createError.message : String(createError);
      const resourceRejected = terminalWorkspace &&
        /resource|memory|cpu|quota|capacity|limit exceeded/i.test(createMessage);
      if (resourceRejected && terminalWorkspace) {
        // Never silently downgrade a coding CLI to Daytona's 1 GiB default.
        // Keep the configured Starter profile explicit so resource failures
        // are surfaced rather than masking an undersized runtime.
        if (persistentTerminal) {
          const racedSandbox = await getExistingSandboxByName(api, name).catch(() => undefined);
          if (racedSandbox) sandbox = racedSandbox;
          else throw new Error("Daytona could not allocate its documented free default terminal (1 vCPU / 1 GiB RAM / 3 GiB disk). Check the organization's remaining Tier 1 compute pool and disk quota, and confirm this API key belongs to the intended organization. Original error: " + createMessage);
        } else {
          throw createError;
        }
      } else {
        // Only persistent names can race: a new member session has a unique
        // random suffix and must never reconnect to an unrelated old workspace.
        if (!persistentTerminal) throw createError;
        try {
          const racedSandbox = await getExistingSandboxByName(api, name);
          if (!racedSandbox) throw createError;
          sandbox = racedSandbox;
        } catch {
          throw createError;
        }
      }
    }
  }
  if (["stopped", "archived"].includes(String(sandbox.state ?? "").toLowerCase())) {
    await sandbox.start(120);
  }

  try {
    // Verify the container's real cgroup limit rather than trusting SDK metadata.
    // The free default is 1 GiB; reject sandboxes provisioned below that floor.
    const memoryLimitOutput = await command(
      sandbox,
      "if [ -r /sys/fs/cgroup/memory.max ]; then cat /sys/fs/cgroup/memory.max; elif [ -r /sys/fs/cgroup/memory/memory.limit_in_bytes ]; then cat /sys/fs/cgroup/memory/memory.limit_in_bytes; else echo unknown; fi",
      await workspacePath(sandbox),
      undefined,
      15,
    );
    const memoryLimitBytes = Number(memoryLimitOutput.trim());
    const minimumMemoryBytes = DAYTONA_FREE_TERMINAL_MIN_MEMORY_BYTES;
    if (Number.isFinite(memoryLimitBytes) && memoryLimitBytes > 0 && memoryLimitBytes < minimumMemoryBytes) {
      throw new Error("Daytona terminal memory is limited to " + (memoryLimitBytes / 1024 / 1024 / 1024).toFixed(2) + " GiB. The free Daytona sandbox profile provides 1 GiB RAM. Free unused organization capacity or reconnect after the sandbox is available.");
    }
    if (!Number.isFinite(memoryLimitBytes) && memoryLimitOutput.trim() !== "max") {
      throw new Error("Could not verify the Daytona terminal memory limit; refusing to launch the coding CLI in an unverified sandbox.");
    }

    if (typeof sandbox.setAutostopInterval === "function") await sandbox.setAutostopInterval(autoStopInterval);
    if (typeof sandbox.setAutoDeleteInterval === "function") await sandbox.setAutoDeleteInterval(autoDeleteInterval);
    if (hasTtl && typeof sandbox.setTtl === "function") await sandbox.setTtl(ttlMinutes);
    if (typeof sandbox.setPublic === "function") await sandbox.setPublic(false);
    if (typeof sandbox.refreshActivity === "function") await sandbox.refreshActivity();
    return sandbox;
  } catch (error) {
    if (terminalWorkspace) {
      await sandbox.delete(60, true).catch((cleanupError) =>
        console.warn("[Agent Studio] Failed to delete a terminal sandbox after startup validation failed:", cleanupError)
      );
    }
    throw error;
  }
}

async function getOrCreateSandboxForAccount(
  accountId: DaytonaAccountId,
  name: string,
  idleTimeoutMinutes = WORKSPACE_IDLE_MINUTES,
  persistentTerminal = false,
  lifetimeMinutes?: number,
): Promise<DaytonaSandbox> {
  const configuredTarget = daytonaTarget(accountId);
  let api = client(accountId).api;
  try {
    return await getOrCreateSandbox(api, name, idleTimeoutMinutes, persistentTerminal, configuredTarget, false, lifetimeMinutes);
  } catch (error) {
    if (!configuredTarget || !isDaytonaRegionError(error)) throw error;
    console.warn("[Agent Studio] Configured Daytona target is unavailable; retrying with the organization default region.");
    api = client(accountId, false).api;
    return getOrCreateSandbox(api, name, idleTimeoutMinutes, persistentTerminal, undefined, false, lifetimeMinutes);
  }
}

async function workspacePath(sandbox: DaytonaSandbox) {
  const candidate = typeof sandbox.getWorkDir === "function" ? await sandbox.getWorkDir() : "";
  return typeof candidate === "string" && candidate.startsWith("/") ? candidate : "/workspace";
}

async function command(
  sandbox: DaytonaSandbox,
  script: string,
  cwd: string,
  env?: Record<string, string>,
  timeoutSeconds = 120,
) {
  const response = await sandbox.process.executeCommand(script, cwd, env, timeoutSeconds);
  const output = String(response?.result ?? response?.artifacts?.stdout ?? "");
  if (Number(response?.exitCode ?? 0) !== 0) {
    throw new Error(output.slice(-5000) || "Sandbox command failed with exit code " + response.exitCode + ".");
  }
  return output;
}

const PACKAGE_INSTALL_ENVIRONMENT_KEYS = new Set([
  "NPM_TOKEN",
  "NODE_AUTH_TOKEN",
  "YARN_NPM_AUTH_TOKEN",
  "PNPM_NPM_AUTH_TOKEN",
  "GITHUB_PACKAGES_TOKEN",
  "GH_PACKAGES_TOKEN",
  "CODEARTIFACT_AUTH_TOKEN",
]);

export function packageInstallEnvironment(environment: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(environment).filter(([key]) => PACKAGE_INSTALL_ENVIRONMENT_KEYS.has(key)),
  );
}

const PACKAGE_MANAGER_CREDENTIAL_FILES = new Set([
  ".npmrc", ".netrc", ".pypirc", ".yarnrc", ".yarnrc.yml", ".pnpmrc",
]);

export function packageManagerCredentialPaths(sourceFiles: AgentProjectFiles): string[] {
  return Object.keys(sourceFiles).filter((filePath) =>
    PACKAGE_MANAGER_CREDENTIAL_FILES.has(filePath.split("/").at(-1)?.toLowerCase() ?? ""),
  );
}

export async function removePackageManagerCredentialFiles(
  sandbox: DaytonaSandbox,
  sourceFiles: AgentProjectFiles,
  workdir: string,
): Promise<void> {
  const paths = packageManagerCredentialPaths(sourceFiles);
  if (!paths.length) return;
  await command(
    sandbox,
    "rm -f -- " + paths.map((filePath) => shellQuote(path.join(workdir, filePath))).join(" "),
    workdir,
    undefined,
    15,
  );
}

async function installDaytonaDependencies(
  sandbox: DaytonaSandbox,
  sourceFiles: AgentProjectFiles,
  workdir: string,
  env?: Record<string, string>,
) {
  const hasBunLock = Boolean(sourceFiles["bun.lock"] || sourceFiles["bun.lockb"]);
  const install = sourceFiles["pnpm-lock.yaml"] ? "pnpm install --no-frozen-lockfile"
    : sourceFiles["yarn.lock"] ? "corepack yarn install --non-interactive"
    : hasBunLock ? "bun install"
    : "npm install --no-audit --no-fund";
  try {
    await command(sandbox, install, workdir, env, 300);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    // Bun's DNS resolver can fail on a registry manifest even when the same
    // registry is reachable through Node/npm. Retry once without a new lockfile.
    if (!hasBunLock || !/DNSResolveFailed|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ETIMEDOUT/i.test(detail)) throw error;
    try {
      await command(sandbox, "npm install --no-audit --no-fund --package-lock=false", workdir, env, 300);
    } catch (fallbackError) {
      const fallbackDetail = fallbackError instanceof Error ? fallbackError.message : String(fallbackError);
      throw new Error("Bun registry resolution failed and npm fallback also failed. Bun: " +
        detail.slice(-1800) + " npm: " + fallbackDetail.slice(-1800));
    }
  }
}

async function readText(sandbox: DaytonaSandbox, filePath: string): Promise<string | null> {
  try {
    const buffer = await sandbox.fs.downloadFile(filePath);
    return buffer?.toString("utf8") ?? null;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/not found|no such file|404/i.test(message)) return null;
    throw error;
  }
}

async function uploadFiles(sandbox: DaytonaSandbox, files: Array<{ destination: string; source: Buffer }>) {
  for (let offset = 0; offset < files.length; offset += 12) {
    await sandbox.fs.uploadFiles(files.slice(offset, offset + 12));
  }
}

export function terminalBridgeEnvironment(token: string, workdir: string, pathValue: string): Record<string, string> {
  // The coding CLI must never inherit project runtime secrets. Those values
  // belong only to the app preview/build process, not the interactive shell.
  return {
    TERMINAL_TOKEN: token,
    TERMINAL_CWD: workdir,
    TERMINAL_PORT: String(TERMINAL_PORT),
    TERMINAL_CLI_RELAUNCH_ENABLED: "1",
    KILO_ENABLE_EXA: "1",
    KILO_WEBSEARCH_PROVIDER: "kilo-exa",
    KILO_EXPERIMENTAL_SCOUT: "1",
    PATH: pathValue,
  };
}

export function terminalActionClientSource() {
  return String.raw`const fs = require("node:fs");
const path = require("node:path");
const { randomUUID, createHash } = require("node:crypto");

function readOption(args, name) {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
}

function splitSqlStatements(source) {
  const statements = [];
  let start = 0;
  let quote = "";
  let dollarTag = "";
  let lineComment = false;
  let blockDepth = 0;
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    const next = source[i + 1];
    if (lineComment) { if (ch === "\n") lineComment = false; continue; }
    if (blockDepth > 0) {
      if (ch === "/" && next === "*") { blockDepth += 1; i += 1; }
      else if (ch === "*" && next === "/") { blockDepth -= 1; i += 1; }
      continue;
    }
    if (dollarTag) {
      if (source.startsWith(dollarTag, i)) { i += dollarTag.length - 1; dollarTag = ""; }
      continue;
    }
    if (quote === "'") {
      if (ch === "'" && next === "'") { i += 1; continue; }
      if (ch === "'") quote = "";
      continue;
    }
    if (quote === '"') {
      if (ch === '"' && next === '"') { i += 1; continue; }
      if (ch === '"') quote = "";
      continue;
    }
    if (ch === "-" && next === "-") { lineComment = true; i += 1; continue; }
    if (ch === "/" && next === "*") { blockDepth = 1; i += 1; continue; }
    if (ch === "'" || ch === '"') { quote = ch; continue; }
    if (ch === "$") {
      const match = /^\$[A-Za-z_][A-Za-z0-9_]*\$|^\$\$/.exec(source.slice(i));
      if (match) { dollarTag = match[0]; i += dollarTag.length - 1; continue; }
    }
    if (ch === ";") {
      const statement = source.slice(start, i).trim();
      if (statement) statements.push(statement);
      start = i + 1;
    }
  }
  const tail = source.slice(start).trim();
  if (tail) statements.push(tail);
  if (quote || dollarTag || blockDepth > 0) throw new Error("The SQL file has an unfinished quote, dollar-quoted block, or comment. Nothing was executed.");
  return statements;
}

async function sendAction(baseUrl, projectId, token, action, sql, name) {
  const requestId = randomUUID();
  const url = baseUrl.replace(/\/$/, "") + "/api/devstudio/terminal/actions/" + encodeURIComponent(projectId);
  const response = await fetch(url, {
    method: "POST",
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ ...(sql ? { sql } : {}), ...(name ? { name } : {}), action, requestId }),
    signal: AbortSignal.timeout(120000),
  });
  const text = await response.text();
  let result;
  try { result = text ? JSON.parse(text) : {}; } catch { result = { error: text.slice(0, 2000) }; }
  if (!response.ok || result.ok !== true) {
    const message = typeof result.error === "string" ? result.error : "DevStudio action failed (HTTP " + response.status + ").";
    throw new Error(message);
  }
  return result;
}

async function main() {
  const args = process.argv.slice(2);
  const projectId = process.env.EXPERT_AGENT_PROJECT_ID;
  const token = process.env.EXPERT_AGENT_ACCESS_TOKEN;
  const baseUrl = process.env.EXPERT_AGENT_USAGE_API_BASE_URL;
  if (!projectId || !token || !baseUrl) throw new Error("This workspace has no active DevStudio action session. Reconnect the terminal.");
  if (args[0] === "supabase" && args[1] === "migrate") {
    const file = readOption(args, "--file");
    if (!file) throw new Error("Provide a migration file with --file <path>.");
    const workspaceRoot = fs.realpathSync(process.cwd());
    const requestedPath = path.resolve(workspaceRoot, file);
    const migrationPath = fs.realpathSync(requestedPath);
    const relativeMigrationPath = path.relative(workspaceRoot, migrationPath);
    if (!relativeMigrationPath || relativeMigrationPath === ".." || relativeMigrationPath.startsWith(".." + path.sep) || path.isAbsolute(relativeMigrationPath)) {
      throw new Error("Migration files must be inside the current project workspace.");
    }
    if (!fs.statSync(migrationPath).isFile()) throw new Error("The migration path must point to a regular file.");
    const sql = fs.readFileSync(migrationPath, "utf8");
    const statements = splitSqlStatements(sql);
    if (!statements.length) throw new Error("The migration file contains no SQL statements.");
    if (Buffer.byteLength(sql, "utf8") > 800_000) throw new Error("A migration must be smaller than 800 KB.");
    const migrationBase = path.basename(file).replace(/\.[^.]+$/, "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 90) || "schema_update";
    const migrationHash = createHash("sha256").update(sql, "utf8").digest("hex").slice(0, 16);
    const migrationName = "devstudio_" + migrationHash + "_" + migrationBase;
    const result = await sendAction(baseUrl, projectId, token, "supabase.migrations.apply", sql, migrationName);
    const verification = await sendAction(baseUrl, projectId, token, "supabase.schemas.read");
    process.stdout.write(JSON.stringify({
      ok: true,
      migrationFile: file,
      migrationName,
      migrationRequests: 1,
      migrationResult: result.result,
      schemaReadbackVerified: verification.ok === true,
      schemaReadback: verification.result,
    }, null, 2) + "\n");
    return;
  }
  let action;
  let payload = {};
  if (args[0] === "doctor" || args[0] === "health") {
    action = "devstudio.health";
  } else if (args[0] === "supabase" && args[1] === "sql" && ["read", "write"].includes(args[2])) {
    action = "supabase.sql." + args[2];
    const file = readOption(args, "--file");
    const inlineSql = readOption(args, "--sql");
    const sql = file ? fs.readFileSync(path.resolve(process.cwd(), file), "utf8") : inlineSql;
    if (!sql || !sql.trim()) throw new Error("Provide SQL with --file <path> or --sql <statement>.");
    payload.sql = sql;
    // Route table-definition SQL through its dedicated permission so the
    // Agent can use the natural "sql write" command without hitting a DDL guard.
    if (action === "supabase.sql.write") {
      const statement = sql.replace(/^\s*(?:--[^\n]*\n\s*)*/, "").trim();
      if (/^create\s+table\b/i.test(statement)) action = "supabase.tables.create";
      else if (/^alter\s+table\b/i.test(statement)) action = "supabase.tables.alter";
      else if (/^drop\s+table\b/i.test(statement)) action = "supabase.tables.drop";
    }
  } else if (args[0] === "supabase" && args[1] === "tables" && ["create", "alter", "drop"].includes(args[2])) {
    action = "supabase.tables." + args[2];
    const file = readOption(args, "--file");
    const inlineSql = readOption(args, "--sql");
    const sql = file ? fs.readFileSync(path.resolve(process.cwd(), file), "utf8") : inlineSql;
    if (!sql || !sql.trim()) throw new Error("Provide one SQL statement with --file <path> or --sql <statement>.");
    payload.sql = sql;
  } else if (args[0] === "supabase" && args[1] === "schemas") {
    action = "supabase.schemas.read";
  } else if (args[0] === "vercel" && args[1] === "deploy") {
    action = "vercel.deploy";
  } else {
    throw new Error("Usage: devstudio doctor | devstudio supabase schemas | devstudio supabase sql <read|write> --file <path> | devstudio supabase migrate --file <path> | devstudio supabase tables <create|alter|drop> --file <path> | devstudio vercel deploy");
  }
  const result = await sendAction(baseUrl, projectId, token, action, payload.sql);
  process.stdout.write(JSON.stringify(result, null, 2) + "\n");
}

main().catch((error) => {
  process.stderr.write("DevStudio action failed: " + (error instanceof Error ? error.message : String(error)) + "\n");
  process.exitCode = 1;
});
`;
}

export function terminalBridgeSource(workdir: string, bridgeDir: string) {
  const ttyFile = path.join(workdir, ".experts-terminal-tty");
  const cliStateFile = path.join(workdir, ".experts-terminal-cli-state");
  return [
    'const http = require("node:http");',
    'const { spawn, spawnSync } = require("node:child_process");',
    'const { timingSafeEqual } = require("node:crypto");',
    'const fs = require("node:fs");',
    'const { WebSocketServer } = require("ws");',
    "let activeShell = null;",
    "let activeClient = null;",
    "let activeTtyFile = null;",
    // Bounded copy of recent output so a reloaded page shows the session it reattaches to.
    "let replay = []; let replayBytes = 0; const replayModes = new Map();",
    // Terminal modes (alternate screen, mouse, bracketed paste) set by output that was already trimmed.
    'const trackModes = (chunk) => { const matcher = new RegExp(String.fromCharCode(27) + "\\\\[\\\\?([0-9;]+)([hl])", "g"); let match; const text = chunk.toString("latin1"); while ((match = matcher.exec(text))) for (const mode of match[1].split(";")) { if (match[2] === "h") replayModes.set(mode, true); else replayModes.delete(mode); } };',
    'const remember = (data) => { const chunk = Buffer.from(data); replay.push(chunk); replayBytes += chunk.length; while (replay.length > 1 && replayBytes > 262144) { const old = replay.shift(); replayBytes -= old.length; trackModes(old); } };',
    'const sendReplay = (client) => { if (!replayBytes || client.readyState !== 1) return; const escape = String.fromCharCode(27); const prefix = escape + "c" + [...replayModes.keys()].map((mode) => escape + "[?" + mode + "h").join(""); const history = Buffer.concat([Buffer.from(prefix), ...replay]); pendingOutputBytes += history.length; client.send(history, { binary: true, compress: false }); client.expertsRedraw = true; };',
    "let pendingOutputBytes = 0;",
    "let outputPaused = false;",
    "let resizeTimer = null;",
    "let resizeRevision = 0;",
    "let pendingResize = null;",
    // PTY output is binary terminal data. Force WebSocket binary frames so
    // ANSI/OSC/UTF-8 bytes are never stringified or normalized in transit.
    // Keep a generous bounded output buffer: pausing a busy TUI at 256 KB can stall PTY echo while xterm is parsing a large redraw.
    'const sendLiveOutput = (data) => { remember(data); if (!activeClient || activeClient.readyState !== 1) return; const payload = Buffer.from(data); activeClient.send(payload, { binary: true, compress: false }); pendingOutputBytes += payload.length; if (!outputPaused && pendingOutputBytes >= 4194304 && activeShell) { activeShell.stdout.pause(); activeShell.stderr.pause(); outputPaused = true; } };',
    'const applyTerminalSize = (cols, rows, attempt = 0) => { pendingResize = { cols, rows }; if (resizeTimer) clearTimeout(resizeTimer); resizeTimer = setTimeout(() => { resizeTimer = null; const size = pendingResize; pendingResize = null; if (!size) return; const revision = ++resizeRevision; let ttyPath = ""; try { ttyPath = activeTtyFile && fs.existsSync(activeTtyFile) ? fs.readFileSync(activeTtyFile, "utf8").trim() : ""; } catch {} if (!ttyPath) { if (attempt < 40) setTimeout(() => applyTerminalSize(size.cols, size.rows, attempt + 1), 50); return; } if (!/^\\/dev\\/pts\\/\\d+$/.test(ttyPath)) return; const resize = spawn("stty", ["-F", ttyPath, "rows", String(size.rows), "cols", String(size.cols)], { stdio: "ignore" }); resize.on("close", (code) => { if (revision !== resizeRevision) return; if (code !== 0) { if (attempt < 2) setTimeout(() => applyTerminalSize(size.cols, size.rows, attempt + 1), 50); return; } if (activeClient && activeClient.readyState === 1) activeClient.send(String.fromCharCode(0) + JSON.stringify({ type: "resize-ack", cols: size.cols, rows: size.rows, revision })); }); resize.on("error", () => { if (revision === resizeRevision && attempt < 2) setTimeout(() => applyTerminalSize(size.cols, size.rows, attempt + 1), 50); }); }, 30); };',
    'const server = http.createServer((request, response) => {',
    '  if (request.url === "/health") { response.writeHead(200, { "content-type": "text/plain", "cache-control": "no-store" }); response.end("ok"); return; }',
    '  if (request.url === "/sync" && request.method === "POST" && process.env.TERMINAL_GIT_SYNC_ENABLED === "1") {',
    '    const expected = Buffer.from(process.env.TERMINAL_TOKEN || ""); const supplied = Buffer.from(String(request.headers.authorization || "").replace(/^Bearer\\s+/i, "").trim());',
    '    if (!expected.length || expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) { response.writeHead(401, { "content-type": "application/json", "cache-control": "no-store" }); response.end(JSON.stringify({ ok: false, error: "Unauthorized terminal sync." })); return; }',
    '    const cwd = process.env.TERMINAL_CWD || process.cwd();',
    '    const status = spawnSync("git", ["-C", cwd, "status", "--porcelain", "--untracked-files=all", "--", ".", ":!.experts-terminal-cli-state", ":!.experts-terminal-tty*", ":!.experts-terminal-session.md", ":!.experts-terminal-bridge/**", ":!.expert-agent/**", ":!.kilo/**", ":!.opencode/**"], { encoding: "utf8", timeout: 5000 });',
    '    if (status.error || status.status !== 0) { response.writeHead(502, { "content-type": "application/json", "cache-control": "no-store" }); response.end(JSON.stringify({ ok: false, error: "Could not inspect the Codespaces working tree." })); return; }',
    '    if (String(status.stdout || "").trim()) { response.writeHead(409, { "content-type": "application/json", "cache-control": "no-store" }); response.end(JSON.stringify({ ok: false, reason: "dirty", error: "Local Codespaces changes are not committed; remote editor changes were saved to the GitHub branch but not pulled over local work." })); return; }',
    '    const pull = spawnSync("git", ["-C", cwd, "pull", "--ff-only", "--quiet"], { encoding: "utf8", timeout: 20000 });',
    '    if (pull.error || pull.status !== 0) { response.writeHead(409, { "content-type": "application/json", "cache-control": "no-store" }); response.end(JSON.stringify({ ok: false, reason: "pull_failed", error: String(pull.stderr || pull.error?.message || "Git could not fast-forward the linked branch.").slice(0, 1000) })); return; }',
    '    response.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" }); response.end(JSON.stringify({ ok: true, synced: true })); return;',
    '  }',
    "  response.writeHead(404); response.end();",
    "});",
    'const sockets = new WebSocketServer({ noServer: true, maxPayload: 65536, perMessageDeflate: false });',
    'server.on("upgrade", (request, socket, head) => {',
    '  if (new URL(request.url, "http://localhost").pathname !== "/terminal") { socket.destroy(); return; }',
    '  const protocols = String(request.headers["sec-websocket-protocol"] || "").split(",").map((value) => value.trim());',
    '  if (!process.env.TERMINAL_TOKEN || !protocols.includes(process.env.TERMINAL_TOKEN)) { socket.write("HTTP/1.1 401 Unauthorized\\r\\nConnection: close\\r\\n\\r\\n"); socket.destroy(); return; }',
    '  sockets.handleUpgrade(request, socket, head, (client) => { client.expertsSkipKilo = protocols.includes("experts-terminal-probe") || protocols.includes("experts-terminal-plain"); sockets.emit("connection", client); });',
    "});",
    'sockets.on("connection", (client) => {',
    "  if (client._socket && typeof client._socket.setNoDelay === \"function\") client._socket.setNoDelay(true);",
    "  if (activeShell && activeShell.exitCode === null && !activeShell.killed) {",
    "    if (activeClient && activeClient !== client && activeClient.readyState === 1) activeClient.close(4001, \"Terminal reattached in another tab\");",
    "    activeClient = client;",
    "    pendingOutputBytes = 0;",
    "    if (outputPaused && activeShell) { activeShell.stdout.resume(); activeShell.stderr.resume(); }",
    "    outputPaused = false;",
    "    if (!client.expertsSkipKilo && process.env.TERMINAL_CLI_RELAUNCH_ENABLED === \"1\") {",
    "      try {",
    "        const cliState = fs.readFileSync(" + JSON.stringify(cliStateFile) + ", \"utf8\").trim();",
    "        if (cliState === \"idle\" && activeShell.stdin.writable) {",
    "          fs.writeFileSync(" + JSON.stringify(cliStateFile) + ", \"starting\");",
    "          activeShell.stdin.write(\"experts_relaunch_cli\\r\");",
    "        }",
    "      } catch {}",
    "    }",
    "  } else {",
    "    replay = []; replayBytes = 0; replayModes.clear();",
    "    try { fs.unlinkSync(" + JSON.stringify(cliStateFile) + "); } catch {}",
    "    const ttyPath = " + JSON.stringify(ttyFile) + ' + "-" + Date.now();',
    "    activeTtyFile = ttyPath;",
    "    const command = " + JSON.stringify("stty rows 40 cols 120 2>/dev/null || true; tty > ") + " + ttyPath + " + JSON.stringify("; /bin/bash --noprofile --rcfile " + bridgeDir + "/prompt.rc -i") + ";",
    '    const shellEnv = { ...process.env, EXPERTS_SKIP_KILO: client.expertsSkipKilo ? "1" : "0", EXPERTS_CLI_RELAUNCH_ENABLED: process.env.TERMINAL_CLI_RELAUNCH_ENABLED || "0", TERM: "xterm-256color", COLORTERM: "truecolor", FORCE_COLOR: "3", CLICOLOR_FORCE: "1", LANG: process.env.LANG || "C.UTF-8" }; delete shellEnv.NO_COLOR; delete shellEnv.TERMINAL_TOKEN; delete shellEnv.OPENCODE_SERVER_PASSWORD;',
    '    activeShell = spawn("script", ["--quiet", "--flush", "--return", "--command", command, "/dev/null"], { cwd: process.env.TERMINAL_CWD || process.cwd(), env: shellEnv, stdio: ["pipe", "pipe", "pipe"] });',
    "    activeClient = client;",
    '    activeShell.stdout.on("data", sendLiveOutput);',
    '    activeShell.stderr.on("data", sendLiveOutput);',
    '    activeShell.on("error", (error) => { if (activeClient && activeClient.readyState === 1) activeClient.send(String.fromCharCode(13, 10) + "Terminal startup error: " + error.message + String.fromCharCode(13, 10)); });',
    '    activeShell.on("close", (code, signal) => { let cgroup = "unavailable"; try { cgroup = fs.readFileSync("/sys/fs/cgroup/memory.events", "utf8").trim().replace(/\\n/g, ", "); } catch {} let memory = "unavailable"; try { memory = fs.readFileSync("/sys/fs/cgroup/memory.current", "utf8").trim() + "/" + fs.readFileSync("/sys/fs/cgroup/memory.max", "utf8").trim(); } catch {} const oomLikely = signal === "SIGKILL" || code === 137; const detail = "Terminal shell exited (code=" + code + ", signal=" + signal + ")." + (oomLikely ? " Possible sandbox memory kill. " : " ") + "cgroup memory=" + memory + "; events=" + cgroup + "\\n"; try { fs.appendFileSync(".experts-terminal-bridge/terminal.log", new Date().toISOString() + " " + detail); } catch {} if (activeClient && activeClient.readyState === 1) { activeClient.send("\\r\\n[ExpertsTeam diagnostic] " + detail); activeClient.close(); } activeShell = null; activeClient = null; if (activeTtyFile) { try { fs.unlinkSync(activeTtyFile); } catch {} activeTtyFile = null; } });',
    "  }",
    '  client.on("message", (buffer) => {',
    "    if (client !== activeClient || !activeShell) return;",
    "    const value = buffer.toString().replace(new RegExp(String.fromCharCode(27) + \"\\\\[57414(?:;[0-9:]+)?u\", \"g\"), String.fromCharCode(13)).replace(new RegExp(String.fromCharCode(27) + \"\\\\[13(?:;[0-9:]+)?u\", \"g\"), String.fromCharCode(13)).replace(new RegExp(String.fromCharCode(13) + String.fromCharCode(10), \"g\"), String.fromCharCode(13)).replace(new RegExp(String.fromCharCode(10), \"g\"), String.fromCharCode(13));",
    '    if (value.charCodeAt(0) === 0) { try { const control = JSON.parse(value.slice(1)); if (control.type === "ping") client.send(String.fromCharCode(0) + JSON.stringify({ type: "pong", nonce: control.nonce ?? null })); else if (control.type === "replay") sendReplay(client); else if (control.type === "ack") { pendingOutputBytes = Math.max(0, pendingOutputBytes - Math.max(0, Number(control.bytes) || 0)); if (outputPaused && pendingOutputBytes < 1048576 && activeShell) { activeShell.stdout.resume(); activeShell.stderr.resume(); outputPaused = false; } } else if (control.type === "resize") { const cols = Math.max(2, Math.min(300, Number(control.cols) || 120)); const rows = Math.max(2, Math.min(100, Number(control.rows) || 40)); /* full-screen tools repaint only when the size changes */ if (client.expertsRedraw) { client.expertsRedraw = false; applyTerminalSize(cols, Math.max(2, rows - 1)); setTimeout(() => applyTerminalSize(cols, rows), 250); } else applyTerminalSize(cols, rows); } } catch {} return; }',
    "    if (activeShell.stdin.writable) activeShell.stdin.write(value);",
    "  });",
    '  let heartbeatAlive = true;',
    '  client.on("pong", () => { heartbeatAlive = true; });',
    '  const heartbeat = setInterval(() => { if (client.readyState !== 1) { clearInterval(heartbeat); return; } if (!heartbeatAlive) { clearInterval(heartbeat); client.terminate(); return; } heartbeatAlive = false; client.ping(); }, 25000);',
    '  client.on("close", () => { clearInterval(heartbeat); if (activeClient === client) { activeClient = null; if (outputPaused && activeShell) { activeShell.stdout.resume(); activeShell.stderr.resume(); outputPaused = false; pendingOutputBytes = 0; } } });',
    "});",
    'process.on("SIGTERM", () => { if (activeShell && !activeShell.killed) activeShell.kill("SIGTERM"); process.exit(0); });',
    'server.listen(Number(process.env.TERMINAL_PORT || ' + TERMINAL_PORT + '), "0.0.0.0");',
  ].join("\n");
}

function parseJsoncObject(source: string): Record<string, unknown> | null {
  let uncommented = "";
  let inString = false;
  let escaped = false;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index] ?? "";
    const next = source[index + 1] ?? "";
    if (inString) {
      uncommented += char;
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      uncommented += char;
      continue;
    }
    if (char === "/" && next === "/") {
      while (index < source.length && source[index] !== "\n") index += 1;
      uncommented += "\n";
      continue;
    }
    if (char === "/" && next === "*") {
      index += 2;
      while (index < source.length && !(source[index] === "*" && source[index + 1] === "/")) index += 1;
      index += 1;
      continue;
    }
    uncommented += char;
  }

  let normalized = "";
  inString = false;
  escaped = false;
  for (let index = 0; index < uncommented.length; index += 1) {
    const char = uncommented[index] ?? "";
    if (inString) {
      normalized += char;
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      normalized += char;
      continue;
    }
    if (char === ",") {
      let nextIndex = index + 1;
      while (/\s/.test(uncommented[nextIndex] ?? "")) nextIndex += 1;
      if (uncommented[nextIndex] === "}" || uncommented[nextIndex] === "]") continue;
    }
    normalized += char;
  }

  try {
    const parsed: unknown = JSON.parse(normalized);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : null;
  } catch {
    return null;
  }
}

export function mergeOpenCodeV1Permissions(existing: string | null) {
  // The installed @opencode/cli package exposes the V1 "opencode" binary.
  // V1 uses singular "permission" rules; V2's ordered "permissions" arrays
  // are rejected by V1, including when nested under agents.<id>.
  const parsed = existing === null ? {} : parseJsoncObject(existing);
  if (!parsed) return null;

  const existingAgents = parsed.agents && typeof parsed.agents === "object" && !Array.isArray(parsed.agents)
    ? parsed.agents as Record<string, unknown>
    : {};
  const agents: Record<string, unknown> = { ...existingAgents };

  // The previous V2 writer appended an allow-all rule to every configured
  // agent. Preserve that behavior in V1 without leaving any V2-only keys.
  for (const [agentId, value] of Object.entries(agents)) {
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    const current = value as Record<string, unknown>;
    const migratedAgent = { ...current };
    delete migratedAgent.permissions;
    agents[agentId] = { ...migratedAgent, permission: "allow" };
  }

  const migratedConfig = { ...parsed };
  delete migratedConfig.permissions;
  delete migratedConfig.keybind;

  return {
    ...migratedConfig,
    "$schema": parsed["$schema"] || "https://opencode.ai/config.json",
    permission: "allow",
    agents,
  };
}

export function mergeOpenCodeV1TuiConfig(existing: string | null) {
  const parsed = existing === null ? {} : parseJsoncObject(existing);
  if (!parsed) return null;
  const existingKeybinds = parsed.keybinds && typeof parsed.keybinds === "object" && !Array.isArray(parsed.keybinds)
    ? parsed.keybinds as Record<string, unknown>
    : {};
  const submitBindings = String(existingKeybinds.input_submit ?? "return")
    .split(",").map((binding) => binding.trim()).filter(Boolean);
  for (const binding of ["return", "enter", "kpenter"]) {
    if (!submitBindings.includes(binding)) submitBindings.push(binding);
  }
  return {
    ...parsed,
    "$schema": parsed["$schema"] || "https://opencode.ai/tui.json",
    theme: "devstudio-blue",
    keybinds: {
      ...existingKeybinds,
      input_submit: submitBindings.join(","),
      input_newline: existingKeybinds.input_newline ?? "shift+return,ctrl+return,alt+return,ctrl+j",
    },
  };
}

export function mergeOpenCodeV2CliConfig(existing: string | null) {
  const parsed = existing === null ? {} : parseJsoncObject(existing);
  if (!parsed) return null;
  const existingKeybinds = parsed.keybinds && typeof parsed.keybinds === "object" && !Array.isArray(parsed.keybinds)
    ? parsed.keybinds as Record<string, unknown>
    : {};
  const submitBindings = String(existingKeybinds["input.submit"] ?? "return")
    .split(",").map((binding) => binding.trim()).filter(Boolean);
  for (const binding of ["return", "enter", "kpenter"]) {
    if (!submitBindings.includes(binding)) submitBindings.push(binding);
  }
  return {
    ...parsed,
    "$schema": parsed["$schema"] || "https://opencode.ai/v2/cli.json",
    theme: { name: "devstudio-blue", mode: "dark" },
    keybinds: {
      ...existingKeybinds,
      "input.submit": submitBindings.join(","),
      "input.newline": existingKeybinds["input.newline"] ?? "shift+return,ctrl+return,alt+return,ctrl+j",
    },
  };
}

export function kiloCliPermissions() {
  return {
    "$schema": "https://app.kilo.ai/config.json",
    // Full CLI tool access inside this user's isolated InstaBox workspace.
    permission: "allow",
    // Kilo CLI otherwise limits web search to the Kilo provider.
    web_search: true,
  };
}

function mergeCliConfig(existing: string | null, permissions: Record<string, unknown>) {
  if (existing === null) return permissions;
  const parsed = parseJsoncObject(existing);
  if (!parsed) return null;
  return {
    ...parsed,
    ...permissions,
    "$schema": parsed["$schema"] || permissions["$schema"],
  };
}

export function cliLaunchCommand(cli: CliName) {
  const cliLabel = cli === "aider" ? "Aider" : "Expert Agent";
  const diagnostics = [
    'printf "\\n[Workspace resources before CLI launch]\\n"',
    'if command -v free >/dev/null 2>&1; then free -h | head -n 2; fi',
    'for f in /sys/fs/cgroup/memory.current /sys/fs/cgroup/memory.max /sys/fs/cgroup/memory.events /sys/fs/cgroup/memory/memory.usage_in_bytes /sys/fs/cgroup/memory/memory.limit_in_bytes; do if [ -r "$f" ]; then printf "%s: " "$f"; tr "\\n" " " < "$f"; printf "\\n"; fi; done',
  ].join("; ");
  const cliCommand = cli === "aider" ? "aider --yes-always --read AGENTS.md" : cli === "opencode" ? "OPENCODE_ENABLE_EXA=1 OPENCODE_ENABLE_PARALLEL=1 opencode --continue --auto" : cli;
  return "if command -v " + cli + " >/dev/null 2>&1; then " +
    'printf running > "$EXPERTS_CLI_STATE_FILE"; ' + diagnostics + "; " + cliCommand + "; cli_status=$?; " +
    'printf "\\n[Workspace resources after CLI exit]\\n"; ' +
    'for f in /sys/fs/cgroup/memory.current /sys/fs/cgroup/memory.max /sys/fs/cgroup/memory.events /sys/fs/cgroup/memory/memory.usage_in_bytes /sys/fs/cgroup/memory/memory.limit_in_bytes; do if [ -r "$f" ]; then printf "%s: " "$f"; tr "\\n" " " < "$f"; printf "\\n"; fi; done; ' +
    "stty sane 2>/dev/null || true; " +
    'printf "\\033[?1000l\\033[?1002l\\033[?1003l\\033[?1006l\\033[?1015l\\033[?1004l\\033[?2004l\\033[?1049l\\033[?25h\\033[0m"; ' +
    'printf "\\n' + cliLabel + ' exited with code %s. The terminal is still available.\\n" "$cli_status"; ' +
    'if [ "$cli_status" -eq 137 ]; then printf "[Diagnostic] Expert Agent was interrupted. Attempting one automatic resume of the previous conversation...\\n"; OPENCODE_ENABLE_EXA=1 OPENCODE_ENABLE_PARALLEL=1 opencode --continue --auto; cli_status=$?; printf "[Diagnostic] Expert Agent resume exited with code %s.\\n" "$cli_status"; fi; ' +
    'printf idle > "$EXPERTS_CLI_STATE_FILE"; ' +
    'else printf unavailable > "$EXPERTS_CLI_STATE_FILE"; ' +
    'printf "\\nThe ' + cliLabel + ' runtime is unavailable. Reconnect the workspace to repair it.\\n"; fi';
}

export function cliPrompt(
  username: string,
  cli: CliName,
  cliStateFile: string,
  usage?: { projectId: string; accessToken: string; apiBaseUrl: string; sessionId: string },
) {
  const safeUsername = username.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 39) || "ExpertsTeam";
  const launchCommand = cliLaunchCommand(cli);
  return [
    "export PS1=" + shellQuote(safeUsername + "@expertsteam:\\w$ "),
    "export AIDER_YES_ALWAYS=1",
    ...(usage ? [
      "export EXPERT_AGENT_PROJECT_ID=" + shellQuote(usage.projectId),
      "export EXPERT_AGENT_SESSION_ID=" + shellQuote(usage.sessionId),
      "export EXPERT_AGENT_ACCESS_TOKEN=" + shellQuote(usage.accessToken),
      "export EXPERT_AGENT_USAGE_API_BASE_URL=" + shellQuote(usage.apiBaseUrl),
      "export EXPERT_AGENT_PROJECT_DIR=/data/home",
      "export EXPERT_AGENT_LEDGER_DIR=/data/home/.expert-agent/usage",
    ] : []),
    "export EXPERTS_CLI_STATE_FILE=" + shellQuote(cliStateFile),
    "export EXPERTS_CLI_RELAUNCH_COMMAND=" + shellQuote(launchCommand),
    'experts_relaunch_cli() { eval "$EXPERTS_CLI_RELAUNCH_COMMAND"; }',
    "export EXPERTS_CLI_AUTOSTARTED=0",
    'trap \'printf busy > "$EXPERTS_CLI_STATE_FILE"\' DEBUG',
    "_experts_prompt_command() {",
    '  if [ "${EXPERTS_SKIP_KILO:-0}" != "1" ] && [ "${EXPERTS_CLI_AUTOSTARTED:-0}" != "1" ]; then',
    "    EXPERTS_CLI_AUTOSTARTED=1",
    "    experts_relaunch_cli",
    "  fi",
    '  printf idle > "$EXPERTS_CLI_STATE_FILE"',
    "}",
    "PROMPT_COMMAND=_experts_prompt_command",
    "",
  ].join("\n");
}

export function opencodeInstallAllowScriptsFlag(npmVersion: string) {
  const major = Number(/^\s*(\d+)/.exec(npmVersion)?.[1] ?? 0);
  // npm 12 blocks package lifecycle scripts unless explicitly allowlisted.
  // @opencode/cli uses postinstall to select/download the native executable.
  return major >= 12 ? "--allow-scripts=@opencode/cli" : "";
}

export function opencodeNpmInstallFlags(npmVersion: string) {
  return ["--no-audit", "--no-fund", opencodeInstallAllowScriptsFlag(npmVersion)].filter(Boolean).join(" ");
}

async function ensureCliInstalled(sandbox: DaytonaSandbox, cli: CliName, workdir: string) {
  const home = await command(sandbox, 'printf %s "$HOME"', workdir, undefined, 10);
  const globalBin = path.join(home, ".npm-global", "bin");
  const localBin = path.join(home, ".local", "bin");
  // Preserve the image PATH because Daytona may expose npm through a version manager.
  const systemPath = (await command(sandbox, 'printf %s "$PATH"', workdir, undefined, 10)).trim();
  const pathValue = [globalBin, localBin, systemPath, "/usr/local/bin", "/usr/bin", "/bin"]
    .filter(Boolean)
    .join(":");
  const verifyCommand = "export PATH=" + shellQuote(pathValue) + ":$PATH; " +
    "command -v " + cli + " >/dev/null 2>&1 && " + cli + " --version >/dev/null 2>&1 && command -v " + cli + " || true";
  const existing = await command(
    sandbox,
    "bash -lc " + shellQuote(verifyCommand),
    workdir,
    { PATH: pathValue },
    20,
  );
  // A PATH shim is not proof that the CLI is usable: npm can leave the package
  // installed while blocking the native executable's postinstall.
  if (existing.trim() && cli !== "opencode") return { home, globalBin, localBin, pathValue };

  if (cli === "aider") {
    const install = [
      "export PATH=" + shellQuote(pathValue) + ":$PATH",
      "if ! command -v uv >/dev/null 2>&1; then curl -LsSf https://aider.chat/install.sh | sh; fi",
      "export PATH=" + shellQuote(pathValue) + ":$PATH",
      "command -v uv >/dev/null 2>&1 && uv tool install --force --python 3.12 aider-chat@latest",
    ].join(" && ");
    await command(sandbox, "bash -lc " + shellQuote(install), workdir, { PATH: pathValue }, 300);
  } else if (cli === "opencode") {
    const archivePath = path.join(workdir, ".experts-agent-opencode-linux-x64.tar.gz");
    const installDir = path.join(home, ".local", "share", "expert-agent", "opencode");
    await command(sandbox,
      "mkdir -p " + shellQuote(installDir) + " " + shellQuote(localBin) + " && tar -xzf " + shellQuote(archivePath) + " -C " + shellQuote(installDir),
      workdir, { PATH: pathValue }, 180);
    const executable = (await command(sandbox,
      "find " + shellQuote(installDir) + " -type f -name opencode -perm /111 -print -quit",
      workdir, { PATH: pathValue }, 20)).trim();
    if (!executable) throw new Error("The Expert Agent OpenCode release does not contain its executable.");
    await command(sandbox,
      "ln -sfn " + shellQuote(executable) + " " + shellQuote(path.join(localBin, "opencode")) +
      " && ln -sfn " + shellQuote(executable) + " " + shellQuote(path.join(localBin, "expert-agent")),
      workdir, { PATH: pathValue }, 20);
  } else {
    const packageName = "@kilocode/cli";
    const install = [
      "export PATH=" + shellQuote(pathValue) + ":$PATH",
      "mkdir -p " + shellQuote(globalBin),
      "npm config set prefix " + shellQuote(path.join(home, ".npm-global")),
      "npm install --global --force --no-audit --no-fund " + shellQuote(packageName),
    ].join(" && ");
    await command(sandbox, "bash -lc " + shellQuote(install), workdir, { PATH: pathValue }, 300);
  }

  const check = await command(
    sandbox,
    "bash -lc " + shellQuote("export PATH=" + shellQuote(pathValue) + ":$PATH; command -v " + cli + " >/dev/null 2>&1 && " + cli + " --version"),
    workdir,
    { PATH: pathValue },
    30,
  );
  if (!check.trim()) throw new Error(cli + " installed but its executable could not be started. " +
    (cli === "opencode" ? "The native OpenCode binary or npm postinstall is unavailable; check npm lifecycle-script permissions." : "Check the CLI installation output."));
  return { home, globalBin, localBin, pathValue };
}

const PREVIEW_PORT = 5173;
const PREVIEW_META_FILE = ".experts-preview-files.json";
function previewSandboxName(projectId: string, accountId: DaytonaAccountId = "daytona1") {
  return "experts-preview-" + accountId + "-" + projectId.replace(/[^a-zA-Z0-9-]/g, "").slice(0, 30);
}
function safePreviewPath(filePath: string) {
  return Boolean(filePath && !filePath.startsWith("/") && !filePath.includes("\\\\") &&
    !filePath.split("/").some((part) => !part || part === "." || part === "..") &&
    /^[a-zA-Z0-9_@./-]+$/.test(filePath));
}
export async function startDaytonaProjectPreview(
  projectId: string,
  sourceFiles: AgentProjectFiles,
  projectEnvironment: Record<string, string> = {},
  binaryAssets: Array<{ filePath: string; buffer: Buffer; mimeType: string; sha256: string }> = [],
  options: { preferProduction?: boolean; idleTimeoutMinutes?: number; accountId?: DaytonaAccountId; lifetimeMinutes?: number | undefined } = {},
) {
  const entries = Object.entries(sourceFiles);
  if (!entries.length && !binaryAssets.length) throw new Error("Add project files before starting the preview.");
  if (entries.some(([filePath]) => !safePreviewPath(filePath)) || binaryAssets.some((asset) => !safePreviewPath(asset.filePath))) {
    throw new Error("The project contains an invalid file path.");
  }
  const allPaths = new Set(entries.map(([filePath]) => filePath));
  for (const asset of binaryAssets) {
    if (allPaths.has(asset.filePath)) throw new Error("A project path is duplicated between text files and binary assets: " + asset.filePath);
    allPaths.add(asset.filePath);
    const digest = createHash("sha256").update(asset.buffer).digest("hex");
    if (digest !== asset.sha256) throw new Error("The saved binary asset checksum is invalid: " + asset.filePath);
  }
  const accountId = options.accountId ?? "daytona1";
  const { api } = client(accountId);
  const name = previewSandboxName(projectId, accountId);
  let stage = "connecting to Daytona";
  try {
    if (accountId === "daytona1") {
      const legacyName = "experts-preview-" + projectId.replace(/[^a-zA-Z0-9-]/g, "").slice(0, 36);
      try {
        const legacySandbox = await getExistingSandboxByName(api, legacyName);
        if (legacySandbox && !["stopped", "archived"].includes(String(legacySandbox.state ?? "").toLowerCase())) {
          try { await legacySandbox.delete(60, true); }
          catch (deleteError) { console.warn("[Agent Studio] Legacy preview cleanup failed; continuing with the current workspace:", deleteError); }
        }
      } catch (lookupError) {
        console.warn("[Agent Studio] Legacy preview lookup failed; continuing with the current workspace:", lookupError);
      }
    }
    const sandbox = await getOrCreateSandboxForAccount(accountId, name, options.idleTimeoutMinutes, false, options.lifetimeMinutes);
    const workdir = await workspacePath(sandbox);
    stage = "syncing project files";
    await command(sandbox, "mkdir -p " + shellQuote(workdir), workdir, undefined, 20);
    const oldText = await readText(sandbox, path.join(workdir, PREVIEW_META_FILE));
    let oldManifest: Record<string, string> = {};
    try { oldManifest = oldText ? JSON.parse(oldText) as Record<string, string> : {}; } catch { oldManifest = {}; }
    const nextManifest: Record<string, string> = Object.fromEntries(entries.map(([filePath, content]) => [filePath, createHash("sha256").update(content).digest("hex")]));
    for (const asset of binaryAssets) nextManifest[asset.filePath] = asset.sha256;
    const publicEnvironmentHash = createHash("sha256").update(JSON.stringify(projectEnvironment)).digest("hex");
    const environmentChanged = oldManifest["__experts_public_environment__"] !== publicEnvironmentHash;
    nextManifest["__experts_public_environment__"] = publicEnvironmentHash;
    const removed = Object.keys(oldManifest).filter((filePath) => filePath !== "__experts_public_environment__" && !allPaths.has(filePath));
    if (removed.length) await command(sandbox, "rm -rf -- " + removed.map((filePath) => shellQuote(path.join(workdir, filePath))).join(" "), workdir, undefined, 45);
    const changed = entries.filter(([filePath]) => oldManifest[filePath] !== nextManifest[filePath]);
    const changedAssets = binaryAssets.filter((asset) => oldManifest[asset.filePath] !== nextManifest[asset.filePath]);
    if (changed.length || changedAssets.length) {
      const dirs = [...new Set([...changed.map(([filePath]) => path.dirname(path.join(workdir, filePath))), ...changedAssets.map((asset) => path.dirname(path.join(workdir, asset.filePath)))])];
      await command(sandbox, "mkdir -p " + dirs.map(shellQuote).join(" "), workdir, undefined, 30);
      for (const [filePath, content] of changed) {
        await sandbox.fs.uploadFile(Buffer.from(content, "utf8"), path.join(workdir, filePath));
      }
      for (const asset of changedAssets) {
        await sandbox.fs.uploadFile(asset.buffer, path.join(workdir, asset.filePath));
      }
    }
    await sandbox.fs.uploadFile(Buffer.from(JSON.stringify(nextManifest), "utf8"), path.join(workdir, PREVIEW_META_FILE));
    if (environmentChanged || changed.length || changedAssets.length) {
      await command(sandbox, "if [ -f .experts-preview.pid ]; then kill \"$(cat .experts-preview.pid)\" 2>/dev/null || true; fi; rm -f .experts-preview.pid", workdir, undefined, 10);
    }
    let pkg: Record<string, unknown> = {};
    try { pkg = JSON.parse(sourceFiles["package.json"] ?? "{}") as Record<string, unknown>; }
    catch { throw new Error("package.json contains invalid JSON. Fix it before previewing."); }
    const scripts = pkg.scripts && typeof pkg.scripts === "object" ? pkg.scripts as Record<string, string> : {};
    const scriptName = options.preferProduction
      ? (scripts.start ? "start" : scripts.dev ? "dev" : "")
      : (scripts.dev ? "dev" : scripts.start ? "start" : "");
    if (!scriptName) throw new Error(options.preferProduction
      ? "This Node.js project needs a package.json start script for its production server."
      : "This project has no dev or start script. Add one to package.json.");
    const script = String(scripts[scriptName] ?? "");
    const isVite = /vite/i.test(script);
    const isNext = /next\s+(dev|start)/i.test(script);
    const scriptPort = script.match(/(?:--port(?:=|\s+)|PORT=)(\d{2,5})/i)?.[1];
    const sourceText = entries.map(([, content]) => content).join("\n");
    const envPort = sourceText.match(/process\.env\.PORT\s*(?:\|\||\?\?)\s*(\d{2,5})/i)?.[1]
      ?? sourceText.match(/(?:const|let|var)\s+PORT\s*=\s*(\d{2,5})/i)?.[1]
      ?? sourceText.match(/\.listen\(\s*(\d{2,5})/i)?.[1];
    const port = Number(scriptPort ?? envPort ?? (isVite ? PREVIEW_PORT : 3000));
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("The app's preview port is invalid.");
    stage = "installing project dependencies";
    const nodeModules = await command(sandbox, "test -d node_modules && echo yes || echo no", workdir, undefined, 10);
    if (nodeModules.trim() !== "yes" || changed.some(([filePath]) => filePath === "package.json" || /lock/.test(filePath))) {
      await installDaytonaDependencies(sandbox, sourceFiles, workdir, packageInstallEnvironment(projectEnvironment));
    }
    // Registry config may be needed for installation, but must not remain
    // readable by the running app or its build scripts.
    await removePackageManagerCredentialFiles(sandbox, sourceFiles, workdir);
    if (options.preferProduction && scripts.build) {
      stage = "building the Node.js production server";
      const buildCommand = sourceFiles["pnpm-lock.yaml"] ? "pnpm run build"
        : sourceFiles["yarn.lock"] ? "corepack yarn build"
        : sourceFiles["bun.lock"] || sourceFiles["bun.lockb"] ? "bun run build"
        : "npm run build";
      await command(sandbox, buildCommand, workdir, projectEnvironment, 600);
    }
    stage = options.preferProduction ? "starting the production server" : "starting the development server";
    const previewUrl = await getSignedDaytonaPreviewUrl(sandbox, port);
    const host = new URL(previewUrl).hostname;
    if (isVite) {
      const configNames = ["vite.config.ts", "vite.config.js", "vite.config.mts", "vite.config.mjs", "vite.config.cts", "vite.config.cjs"];
      const userConfigName = configNames.find((candidate) => Boolean(sourceFiles[candidate]));
      const configImport = userConfigName ? 'import userConfig from "./' + userConfigName + '";' : "const userConfig = {};";
      const config = [
        'import { mergeConfig } from "vite";', configImport,
        "const previewHost = " + JSON.stringify(host) + ";",
        "const visualSelectBridge = " + JSON.stringify(VISUAL_SELECT_BRIDGE) + ";",
        "export default async (environment) => {",
        ' const base = typeof userConfig === "function" ? await userConfig(environment) : await userConfig;',
        " const visualSelectPlugin = { name: 'experts-visual-select-bridge', transformIndexHtml(html) { const closingHead = html.toLowerCase().lastIndexOf('</head>'); return closingHead >= 0 ? html.slice(0, closingHead) + visualSelectBridge + html.slice(closingHead) : visualSelectBridge + html; } };",
        " const hostConfig = { plugins: [visualSelectPlugin], server: { allowedHosts: [previewHost] }, preview: { allowedHosts: [previewHost] } };",
        " return Array.isArray(base) ? base.map((entry) => mergeConfig(entry, hostConfig)) : mergeConfig(base ?? {}, hostConfig);",
        "};",
      ].join("\n");
      await sandbox.fs.uploadFile(Buffer.from(config, "utf8"), path.join(workdir, ".experts-vite-preview.config.ts"));
    }
    const extraArgs = isNext ? " -- --hostname 0.0.0.0 --port " + port
      : isVite ? " -- --host 0.0.0.0 --port " + port + " --strictPort --config .experts-vite-preview.config.ts" : "";
    stage = "checking the live preview";
    let ready = false;
    let localReady = false;
    let lastError = "The preview server did not respond.";
    try {
      const existing = await fetch(previewUrl, { cache: "no-store", signal: AbortSignal.timeout(1500) });
      ready = existing.ok || (existing.status >= 300 && existing.status < 400);
      if (!ready) lastError = "Preview returned HTTP " + existing.status + ".";
    } catch { ready = false; }
    if (!ready) {
      const start = "nohup npm run " + scriptName + extraArgs + " > .experts-preview.log 2>&1 < /dev/null & echo $! > .experts-preview.pid";
      await command(sandbox, start, workdir,
        {
          ...projectEnvironment,
          ...(options.preferProduction ? { NODE_ENV: "production" } : {}),
          HOST: "0.0.0.0",
          HOSTNAME: "0.0.0.0",
          BIND_ADDR: "0.0.0.0",
          PORT: String(port),
          ...(isVite ? { __VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS: host } : {}),
        }, 30);
      const localProbe = "node -e " + shellQuote(
        'const target = "http://127.0.0.1:' + port + '"; (async () => { for (let i = 0; i < 40; i++) { try { const response = await fetch(target, { signal: AbortSignal.timeout(1000) }); if (response.status < 500) process.exit(0); } catch {} await new Promise(resolve => setTimeout(resolve, 500)); } process.exit(1); })();',
      );
      try {
        await command(sandbox, localProbe, workdir, undefined, 30);
        localReady = true;
      } catch {
        const logs = await readText(sandbox, path.join(workdir, ".experts-preview.log"));
        throw new Error("The project server did not start listening on 127.0.0.1:" + port +
          " inside Daytona." + (logs ? "\n" + logs.slice(-3500) : ""));
      }
      for (let attempt = 0; attempt < 40; attempt++) {
        try {
          const response = await fetch(previewUrl, { cache: "no-store", signal: AbortSignal.timeout(2500) });
          if (response.ok || (response.status >= 300 && response.status < 400)) { ready = true; break; }
          lastError = "Preview returned HTTP " + response.status + ".";
        } catch (error) { lastError = error instanceof Error ? error.message : lastError; }
        await new Promise((resolve) => setTimeout(resolve, 750));
      }
    }
    if (!ready) {
      const logs = await readText(sandbox, path.join(workdir, ".experts-preview.log"));
      if (localReady) {
        throw new Error("The app responds inside Daytona on port " + port +
          ", but the public preview proxy " + host + " refused the connection. " +
          "This points to Daytona port forwarding rather than an app-start or dependency failure." +
          (logs ? "\n" + logs.slice(-2500) : ""));
      }
      throw new Error(lastError + (logs ? "\n" + logs.slice(-3500) : ""));
    }
    return { url: previewUrl, port, sandboxName: name, installOutput: "", recovered: false, provider: "daytona" as const, visualSelectSupported: isVite };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error("Daytona preview failed while " + stage + ": " + detail);
  }
}
export async function deleteDaytonaProjectPreview(projectId: string, accountId: DaytonaAccountId = "daytona1") {
  const { api } = client(accountId);
  const names = [previewSandboxName(projectId, accountId)];
  if (accountId === "daytona1") names.push("experts-preview-" + projectId.replace(/[^a-zA-Z0-9-]/g, "").slice(0, 36));
  let deleted = 0;
  for (const name of [...new Set(names)]) {
    const sandbox = await getExistingSandboxByName(api, name);
    if (!sandbox) continue;
    await sandbox.delete(60, true);
    deleted += 1;
  }
  return { stopped: true, deleted: true, deletedSandboxCount: deleted };
}


function publishableFile(filePath: string) {
  const parts = filePath.replace(/\\\\/g, "/").split("/");
  const filename = parts.at(-1) ?? "";
  return !parts.some((part) => ["node_modules", ".git", ".vercel"].includes(part)) &&
    !isSensitiveProjectPath(filePath) &&
    !/^\.env(?:\.|$)/i.test(filename);
}
function publishMime(filePath: string) {
  const ext = filePath.split(".").pop()?.toLowerCase();
  const types: Record<string, string> = {
    html:"text/html; charset=utf-8", css:"text/css; charset=utf-8", js:"text/javascript; charset=utf-8",
    mjs:"text/javascript; charset=utf-8", cjs:"text/javascript; charset=utf-8", json:"application/json; charset=utf-8",
    map:"application/json; charset=utf-8", svg:"image/svg+xml", png:"image/png", jpg:"image/jpeg", jpeg:"image/jpeg",
    webp:"image/webp", gif:"image/gif", ico:"image/x-icon", woff:"font/woff", woff2:"font/woff2",
    ttf:"font/ttf", otf:"font/otf", wasm:"application/wasm", txt:"text/plain; charset=utf-8", xml:"application/xml",
  };
  return types[ext ?? ""] ?? "application/octet-stream";
}
export async function publishDaytonaProject(
  projectId: string,
  sourceFiles: AgentProjectFiles,
  slug: string,
  userId: string,
  storageClient: SupabaseClient<Database>,
  projectEnvironment: Record<string, string> = {},
  binaryAssets: Array<{ filePath: string; buffer: Buffer; mimeType: string; sha256: string }> = [],
) {
  if (!/^[a-z0-9][a-z0-9-]{1,58}[a-z0-9]$/.test(slug)) throw new Error("The public app address is invalid.");
  const entries = Object.entries(sourceFiles);
  const binaryPaths = new Set<string>();
  for (const asset of binaryAssets) {
    if (!safePreviewPath(asset.filePath) || binaryPaths.has(asset.filePath) || Object.prototype.hasOwnProperty.call(sourceFiles, asset.filePath)) {
      throw new Error("The project contains an invalid or duplicate binary asset path: " + asset.filePath);
    }
    if (!Buffer.isBuffer(asset.buffer)) throw new Error("A binary project asset is invalid: " + asset.filePath);
    binaryPaths.add(asset.filePath);
  }
  if ((!entries.length && !binaryAssets.length) || entries.some(([filePath]) => !safePreviewPath(filePath))) {
    throw new Error("The project contains no publishable source files or has an invalid file path.");
  }

  const name = previewSandboxName(projectId);
  let stage = "connecting to Daytona";
  try {
    const sandbox = await getOrCreateSandboxForAccount("daytona1", name);
    const workdir = await workspacePath(sandbox);
    stage = "syncing project files";
    await command(sandbox, "mkdir -p " + shellQuote(workdir), workdir, undefined, 20);
    const oldText = await readText(sandbox, path.join(workdir, PREVIEW_META_FILE));
    let oldManifest: Record<string, string> = {};
    try { oldManifest = oldText ? JSON.parse(oldText) as Record<string, string> : {}; } catch { oldManifest = {}; }
    const binaryByPath = new Map(binaryAssets.map((asset) => [asset.filePath, asset]));
    const nextManifest = Object.fromEntries([
      ...entries.map(([filePath, content]) => [filePath, createHash("sha256").update(content).digest("hex")] as const),
      ...binaryAssets.map((asset) => [asset.filePath, asset.sha256 || createHash("sha256").update(asset.buffer).digest("hex")] as const),
    ]);
    const removed = Object.keys(oldManifest).filter((filePath) => !(filePath in nextManifest));
    if (removed.length) await command(sandbox, "rm -rf -- " + removed.map((filePath) => shellQuote(path.join(workdir, filePath))).join(" "), workdir, undefined, 45);
    const changedText = entries.filter(([filePath]) => oldManifest[filePath] !== nextManifest[filePath]);
    const changedBinary = binaryAssets.filter((asset) => oldManifest[asset.filePath] !== nextManifest[asset.filePath]);
    const changedPaths = [...changedText.map(([filePath]) => filePath), ...changedBinary.map((asset) => asset.filePath)];
    if (changedPaths.length) {
      const dirs = [...new Set(changedPaths.map((filePath) => path.dirname(path.join(workdir, filePath))))];
      await command(sandbox, "mkdir -p " + dirs.map(shellQuote).join(" "), workdir, undefined, 30);
      await uploadFiles(sandbox, [
        ...changedText.map(([filePath, content]) => ({ destination: path.join(workdir, filePath), source: Buffer.from(content, "utf8") })),
        ...changedBinary.map((asset) => ({ destination: path.join(workdir, asset.filePath), source: asset.buffer })),
      ]);
    }
    await sandbox.fs.uploadFile(Buffer.from(JSON.stringify(nextManifest), "utf8"), path.join(workdir, PREVIEW_META_FILE));

    let pkg: Record<string, unknown> = {};
    try { pkg = JSON.parse(sourceFiles["package.json"] ?? "{}") as Record<string, unknown>; }
    catch { throw new Error("package.json contains invalid JSON. Fix it before publishing."); }
    const scripts = pkg.scripts && typeof pkg.scripts === "object" ? pkg.scripts as Record<string, string> : {};
    const buildScript = typeof scripts.build === "string" ? scripts.build : "";
    let outputDirectory = "";
    let outputPaths: string[] = [];

    if (buildScript) {
      stage = "installing production dependencies";
      await installDaytonaDependencies(sandbox, sourceFiles, workdir);
      await removePackageManagerCredentialFiles(sandbox, sourceFiles, workdir);
      stage = "building the production app";
      const baseArgs = /vite/i.test(buildScript) ? " --base ./" : "";
      const buildCommand = sourceFiles["pnpm-lock.yaml"] ? "pnpm run build" + (baseArgs ? " --" + baseArgs : "")
        : sourceFiles["yarn.lock"] ? "corepack yarn build" + baseArgs
        : sourceFiles["bun.lock"] || sourceFiles["bun.lockb"] ? "bun run build" + (baseArgs ? " --" + baseArgs : "")
        : "npm run build" + (baseArgs ? " --" + baseArgs : "");
      await command(sandbox, buildCommand, workdir, projectEnvironment, 600);

      stage = "collecting build output";
      const candidates = [".output/public", "dist", "build", "out", "dist/client", "build/client", ".svelte-kit/output/client", "public", "www"];
      for (const candidate of candidates) {
        const found = await command(sandbox, "test -f " + shellQuote(path.join(workdir, candidate, "index.html")) + " && echo yes || true", workdir, undefined, 10);
        if (found.trim() === "yes") { outputDirectory = candidate; break; }
      }
      if (!outputDirectory) {
        const nested = await command(sandbox, "find dist -type f -name index.html -print -quit 2>/dev/null || true", workdir, undefined, 15);
        if (nested.trim()) outputDirectory = path.dirname(nested.trim().replace(/^\.\//, ""));
      }
      if (!outputDirectory) {
        throw new Error("The build finished, but no static index.html was found. Configure a static/export build adapter before publishing. Server-rendered apps need a server-hosting target.");
      }
      const listing = await command(sandbox, "find " + shellQuote(path.join(workdir, outputDirectory)) + " -type f -print", workdir, undefined, 30);
      outputPaths = listing.split("\n").map((value) => value.trim())
        .filter((value) => value.startsWith(path.join(workdir, outputDirectory) + "/"))
        .map((value) => value.slice(path.join(workdir, outputDirectory).length + 1))
        .filter(publishableFile);
    } else {
      if (!sourceFiles["index.html"]) throw new Error("Add an index.html file or a package.json build script before publishing.");
      outputPaths = [...entries.map(([filePath]) => filePath), ...binaryAssets.map((asset) => asset.filePath)].filter(publishableFile);
    }

    if (!outputPaths.length || !outputPaths.includes("index.html")) {
      throw new Error("The production output must contain a publishable index.html entry point.");
    }

    stage = "uploading the published app to Supabase";
    const releaseId = randomUUID();
    const prefix = userId + "/" + slug + "/" + releaseId;
    const uploadedPaths: string[] = [];
    const maxFileBytes = 50 * 1024 * 1024;

    try {
      for (const relativePath of outputPaths) {
        const binaryAsset = binaryByPath.get(relativePath);
        let buffer = buildScript
          ? await sandbox.fs.downloadFile(path.join(workdir, outputDirectory, relativePath))
          : binaryAsset?.buffer ?? Buffer.from(sourceFiles[relativePath] ?? "", "utf8");

        if (buffer.byteLength > maxFileBytes) {
          throw new Error(relativePath + " exceeds the published-app storage limit of 50 MiB per file.");
        }

        if (relativePath === "index.html") {
          let html = buffer.toString("utf8");
          if (!/<link\b[^>]*rel=["'][^"']*icon/i.test(html)) {
            const icon = `<link rel="icon" type="image/svg+xml" href="${appUrl("/logo.svg?v=20261228-1")}">`;
            html = /<\/head>/i.test(html) ? html.replace(/<\/head>/i, icon + "</head>") : html;
          }
          if (!/<meta\b[^>]*name=["']application-name["']/i.test(html)) {
            html = html.replace(/<\/head>/i, '<meta name="application-name" content="ExpertsTeam Technologies"></head>');
          }
          buffer = Buffer.from(html, "utf8");
        }

        const objectPath = prefix + "/" + relativePath;
        const { error } = await storageClient.storage.from("published-apps").upload(
          objectPath,
          buffer,
          { contentType: publishMime(relativePath), cacheControl: "31536000", upsert: false },
        );
        if (error) throw new Error("Could not publish " + relativePath + ": " + error.message);
        uploadedPaths.push(objectPath);
      }

      const { data } = storageClient.storage.from("published-apps").getPublicUrl(prefix + "/index.html");
      const publicUrl = data.publicUrl;
      if (!publicUrl) throw new Error("The publishing service did not return a public app URL.");
      stage = "verifying the published entry page";
      let html = "";
      let lastError = "No response from Supabase Storage.";
      for (let attempt = 0; attempt < 5; attempt++) {
        try {
          const response = await fetch(publicUrl, { cache: "no-store", signal: AbortSignal.timeout(8000) });
          if (response.ok) {
            const contentType = response.headers.get("content-type") ?? "";
            if (!/^(?:text\/html|text\/plain)(?:;|$)/i.test(contentType)) lastError = "The entry point did not return an HTML-compatible content type.";
            else {
              const body = await response.text();
              const normalized = body.replace(/^\uFEFF/, "").trimStart().toLowerCase();
              if (normalized.startsWith("<!doctype html") || normalized.startsWith("<html")) { html = body; break; }
              lastError = "The published entry point is not a valid HTML document.";
            }
          } else lastError = "Supabase returned HTTP " + response.status + ".";
        } catch (error) { lastError = error instanceof Error ? error.message : lastError; }
        if (attempt < 4) await new Promise((resolve) => setTimeout(resolve, (attempt + 1) * 1000));
      }
      if (!html) throw new Error("The files uploaded, but the public entry point failed verification: " + lastError);
    } catch (error) {
      if (uploadedPaths.length) {
        await storageClient.storage.from("published-apps").remove(uploadedPaths).catch(() => undefined);
      }
      throw error;
    }

    return { url: storageClient.storage.from("published-apps").getPublicUrl(prefix + "/index.html").data.publicUrl, slug, releaseId, fileCount: outputPaths.length };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error("Daytona publishing failed while " + stage + ": " + detail);
  }
}

export type AgentProjectBinaryAsset = { filePath: string; buffer: Buffer; mimeType: string; sha256: string };
const EXPERT_AGENT_RELEASE_API = "https://api.github.com/repos/expertsteam802/Expert-Agent/releases/latest";

export async function fetchExpertAgentBinary(engine: "opencode" | "kilo"): Promise<Buffer> {
  const releaseResponse = await fetch(EXPERT_AGENT_RELEASE_API, {
    headers: { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" },
    signal: AbortSignal.timeout(20_000),
  });
  if (!releaseResponse.ok) throw new Error("Could not read the latest Expert Agent release (HTTP " + releaseResponse.status + ").");
  const release = await releaseResponse.json() as {
    tag_name?: string;
    assets?: Array<{ name?: string; browser_download_url?: string; digest?: string; size?: number }>;
  };
  const assetName = "expert-agent-" + engine + "-linux-x64.tar.gz";
  const asset = release.assets?.find((item) => item.name === assetName);
  if (!asset?.browser_download_url || !/^sha256:[a-f0-9]{64}$/i.test(asset.digest ?? "") ||
      !Number.isSafeInteger(asset.size) || Number(asset.size) <= 0 || Number(asset.size) > 200 * 1024 * 1024) {
    throw new Error("The latest Expert Agent release is missing a valid Linux x64 binary or SHA-256 digest.");
  }
  const downloadUrl = new URL(asset.browser_download_url);
  if (downloadUrl.protocol !== "https:" || downloadUrl.hostname !== "github.com" ||
      !downloadUrl.pathname.startsWith("/expertsteam802/Expert-Agent/releases/download/")) {
    throw new Error("The Expert Agent release asset URL is not trusted.");
  }
  const binaryResponse = await fetch(downloadUrl, {
    headers: { Accept: "application/octet-stream" },
    redirect: "follow",
    signal: AbortSignal.timeout(180_000),
  });
  if (!binaryResponse.ok) throw new Error("Could not download the Expert Agent binary (HTTP " + binaryResponse.status + ").");
  const bytes = Buffer.from(await binaryResponse.arrayBuffer());
  if (bytes.byteLength !== Number(asset.size)) throw new Error("The downloaded Expert Agent binary has an unexpected size.");
  const actualDigest = createHash("sha256").update(bytes).digest("hex");
  if (actualDigest !== asset.digest!.slice("sha256:".length).toLowerCase()) {
    throw new Error("Expert Agent binary checksum verification failed; refusing to install it.");
  }
  return bytes;
}


function buildProjectFileInventory(sourceFiles: AgentProjectFiles): string {
  const paths = Object.keys(sourceFiles)
    .filter((filePath) => !isSensitiveProjectPath(filePath) && !isInternalRuntimeProjectPath(filePath))
    .filter((filePath) => filePath && !filePath.startsWith("/") && !filePath.split("/").some((part) => !part || part === "." || part === ".."))
    .sort((left, right) => left.localeCompare(right));
  const visible = paths.slice(0, 500);
  const lines = visible.map((filePath) => "- " + filePath);
  if (paths.length > visible.length) lines.push("- … " + (paths.length - visible.length) + " more files omitted from the index");
  return lines.length ? lines.join("\n") : "- (no project files indexed)";
}

export function buildExpertsCliInstructions(sourceFiles: AgentProjectFiles): string {
  let manifest: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(sourceFiles["package.json"] ?? "{}");
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) manifest = parsed as Record<string, unknown>;
  } catch { /* The CLI will diagnose an invalid package manifest from the actual project. */ }
  const dependencies = {
    ...(manifest.dependencies && typeof manifest.dependencies === "object" ? manifest.dependencies as Record<string, unknown> : {}),
    ...(manifest.devDependencies && typeof manifest.devDependencies === "object" ? manifest.devDependencies as Record<string, unknown> : {}),
  };
  // TanStack Start is built on Vite, but Vite is its bundler—not its framework.
  // Prefer the framework identity and suppress the underlying Vite implementation
  // from the managed CLI summary so agents choose TanStack-aware commands/docs.
  const hasTanStackStart = Boolean(dependencies["@tanstack/react-start"] || dependencies["@tanstack/start"]);
  const framework = hasTanStackStart
    ? "TanStack Start"
    : ["next", "vue", "@sveltejs/kit", "express", "vite"]
      .filter((name) => dependencies[name] || (name === "vite" && typeof manifest.scripts === "object" && String((manifest.scripts as Record<string, unknown>).dev ?? "").includes("vite")))
      .join(", ") || "Not confidently detected; inspect source files.";
  const scripts = manifest.scripts && typeof manifest.scripts === "object"
    ? Object.entries(manifest.scripts as Record<string, unknown>).map(([name, value]) => "  - " + name + ": " + String(value)).join("\n")
    : "  - Unknown: inspect package.json before running commands.";
  const envNames = Object.keys(sourceFiles)
    .filter((file) => /^\.env\.(?:example|sample|template)$/i.test(file))
    .flatMap((file) => (sourceFiles[file] ?? "").split("\n").map((line) => /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line)?.[1]).filter((name): name is string => Boolean(name)));
  const uniqueEnvNames = [...new Set(envNames)];
  const projectFileInventory = buildProjectFileInventory(sourceFiles);
  const block = [
    "<!-- EXPERTSTEAM MANAGED CLI RULES: START -->",
    "## ExpertsTeam DevStudio environment (managed; keep this section current)",
    "- Product builder: ExpertsTeam DevStudio. Public creator credit: Created by ExpertsTeam, ChrisExpert.",
    "- Detected framework/dependencies: " + framework + ". Verify package.json and source files before assuming.",
    "- Actual package scripts:",
    scripts,
    "- Project inventory (folder paths and filenames only; do not paste or summarize every file into the conversation):",
    projectFileInventory,
    "- File inspection discipline: start from this inventory, identify only the relevant files, then open/read those files selectively. Do not bulk-dump source contents into prompts or repeatedly reread the whole project. The full project remains available locally in this workspace.",
    "- Preview: supported front-end apps use the embedded browser-based WebContainer preview. Do not direct the customer to internal localhost ports.",
    "- Terminal: this CLI runs in a separate project workspace. Terminal connection does not imply preview readiness.",
    "- Persistence: ExpertsTeam synchronizes project source files. Confirm sync/readback before claiming a change is saved. In GitHub Codespaces, commit intended project changes and push only the current linked branch with `git push origin HEAD`; never push main or force-push. Customer application data needs a customer-authorized backend.",
    "- Session continuity: read .experts-terminal-session.md before acting. When resuming an interrupted OpenCode task, preserve and continue the previous conversation instead of starting over.",
    "- Web research: use Expert Agent's configured web search and fetch tools for current documentation, technical issues, APIs, and facts when those tools are available. No separate Exa or Parallel API key is provided. If native search is unavailable, use free public sources and state the limitation; never invent citations.",
    "- Public repository research: Expert Agent public-repository tools may be used to inspect public source repositories. Inspect public competitor and dependency source when useful; private repositories require an explicitly authorized GitHub connection.",
    "- ExpertsTeam site access: you may browse and read public pages on " + appUrl("/") + ", including public Community pages, posts, discussions, guides, and project showcases. Search the site and follow public links when relevant to platform tasks.",
    "- Community/site boundary: public pages are readable; private messages, private accounts, moderation/admin controls, and other users' non-public data require an explicitly connected and authorized integration. Never claim access you do not have.",
    "- Integrations: Supabase, GitHub, Vercel and Netlify are not assumed connected. Inspect project files and connection state; never invent credentials or connection status. A Supabase connection authorized in DevStudio is server-side and is not expected to appear as shell environment variables. Never ask the customer to provide SUPABASE_URL, service-role keys, database URLs, or paste SQL into the dashboard when a DevStudio connection is attached.",
    "- Supabase execution: when the customer asks to create, update, or apply database schema/data, do not stop after writing supabase/schema.sql or a migration file. First run `devstudio doctor` and verify the exact attached, authorized Supabase project; inspect the current schema and security state before changing it. For every schema change, use the Bolt-style migration-first workflow: create one complete, reviewable SQL migration file under `supabase/migrations/`, then execute that file once with `devstudio supabase migrate --file <path>`. Do not send each statement separately through ad-hoc `plugin_action` calls when this migration command is available. Do not build a custom dispatcher, manually split SQL, or split `DO`/function bodies into fragments; the existing migration runner safely splits statements, executes them sequentially, stops on the first error, and performs schema readback. Preserve existing data. If a migration partially fails, inspect the database to identify which statements already succeeded and create a continuation migration containing only the unapplied/corrected statements; never blindly rerun the original file because earlier statements remain applied. Require explicit approval for destructive operations. If the authenticated integration is not exposed to this CLI session, state that precise platform limitation; do not claim the database is unconnected merely because shell env vars are absent, and do not send the customer to SQL Editor as the default workaround.",
    "- DevStudio action bridge: this terminal is provisioned with the `devstudio` command in PATH. Before any connected-provider action, run `devstudio doctor`; it must return authenticated:true and confirm the attached Supabase connection plus authorized actions. If the command is missing, do not search for MCP servers or credentials: report a terminal provisioning failure and ask the user to reconnect after DevStudio repairs the session. The authenticated `devstudio` command wraps the action bridge; do not invoke its internal action.cjs file directly. Use `devstudio supabase schemas` to inspect the attached schema; `devstudio supabase sql read --file <path>` for read-only SQL; and `devstudio supabase sql write --file <path>` for individual data changes only. Never use `sql write` or `tables create|alter|drop` for schema changes. Bundle all schema changes into one migration file and run `devstudio supabase migrate --file <path>`; the complete file is sent in one transactional request. The bridge authenticates to DevStudio using a project-scoped terminal session token; provider credentials remain server-side. For database work, first inspect the attached project, current schema, migration ledger (if available), existing RLS and policies. Never blindly replay the repository migration folder: `supabase/migrations/` is the active sequence, `drizzle/migrations/` is legacy and must not be applied to the same database, and this platform may have a pre-existing baseline not fully represented in the ledger. Generate only the minimal new migration for the requested feature. Order statements by dependency: extensions/types and referenced base tables first; dependent tables and foreign keys next; indexes next; enable RLS before adding policies; functions before triggers; seed/config rows last. Apply each statement sequentially in file order; stop on the first error and report which statement failed without retrying the whole file. After successful execution, re-read the relevant schema, columns, indexes, policies and migration state to verify. Do not claim atomic rollback: successful earlier statements remain applied if a later statement fails. Destructive operations (DROP, TRUNCATE, broad DELETE, or security-weakening policy changes) require explicit user approval and must not be bypassed. Use `devstudio vercel deploy` only after the user explicitly asks to deploy/publish/go live; it deploys the latest terminal workspace snapshot, excludes internal runtime files/secrets, and returns the provider result. The bridge returns structured JSON. Never claim a local file write is a database write or deployment.",
    "- Deployment: preview, saved files and production deployment are separate. Claim deployment only after provider confirmation and a public URL.",
    "- Environment variable names documented in example templates: " + (uniqueEnvNames.join(", ") || "Unknown; inspect safe example templates. Never read or expose .env values."),
    "- Never expose secrets, service-role keys, tokens, or private credentials. Never commit .env files.",
    "- Preserve the existing application architecture, customer branding, routes, source files, and working features. Never replace a working app with a starter template.",
    "- Default to production-quality implementation: real business logic, durable persistence when required, server-side authorization, validation, robust errors, accessible and responsive UI, SEO, performance, and deployment readiness.",
    "- Default visual quality: distinctive premium art direction, excellent typography, disciplined spacing, coherent design tokens, high-quality imagery, purposeful motion, and useful information density. Avoid generic templates and repetitive card grids.",
    "- Every visible control must work. No fake data, fake auth, fake realtime, dead buttons, or TODO placeholders presented as complete.",
    "- Implement realtime only with a verified configured transport and authorization. Handle reconnects, cleanup, and stale state; otherwise show a truthful setup state.",
    "- Before finishing, inspect changed files, verify imports/routes/scripts, and run available checks. Report checks honestly.",
    "<!-- EXPERTSTEAM MANAGED CLI RULES: END -->"
  ].join("\n");
  const existing = sourceFiles["AGENTS.md"] ?? "";
  const start = existing.indexOf("<!-- EXPERTSTEAM MANAGED CLI RULES: START -->");
  const end = existing.indexOf("<!-- EXPERTSTEAM MANAGED CLI RULES: END -->");
  const preserved = start >= 0 && end > start
    ? (existing.slice(0, start).trimEnd() + "\n\n" + existing.slice(end + 43)).trim()
    : existing.trim();
  return [preserved, block].filter(Boolean).join("\n\n") + "\n";
}

export async function startDaytonaProjectTerminal(
  name: string,
  sourceFiles: AgentProjectFiles,
  username = "ExpertsTeam",
  cli: CliName = "kilo",
  binaryAssets: AgentProjectBinaryAsset[] = [],
  _projectEnvironment: Record<string, string> = {},
  accountId: DaytonaAccountId = "daytona1",
  idleTimeoutMinutes = WORKSPACE_IDLE_MINUTES,
  apiKeyOverride?: string,
  lifetimeMinutes?: number,
) {
  const cliFiles = Object.fromEntries(
    Object.entries(sourceFiles).filter(([filePath]) => !isSensitiveProjectPath(filePath)),
  );
  binaryAssets = binaryAssets.filter((asset) => !isSensitiveProjectPath(asset.filePath));
  if (Object.keys(cliFiles).length === 0) {
    throw new Error("Cannot start the CLI with an empty workspace. Reload the saved project files and reconnect.");
  }

  // Project .env files, registry credentials, private keys and service-account
  // files stay in the owner's private project storage; never upload them into
  // the agent-readable sandbox or include them in its prompt context.
  sourceFiles = {
    ...cliFiles,
    ".experts-terminal-session.md": [
      "# DevStudio terminal session continuity",
      "",
      "- Read AGENTS.md and inspect the current project files before changing anything.",
      "- If this is a reconnect, resume the latest OpenCode conversation for this exact project directory with opencode --continue; do not start a fresh session unless no prior session exists.",
      "- Continue the user's unfinished task. Briefly identify the last completed step and next pending step.",
      "- Never delete or reset OpenCode's conversation database.",
      "- Verify project-file saves before claiming completion.",
      "",
    ].join("\n"),
    "AGENTS.md": buildExpertsCliInstructions(cliFiles),
  };

  let { api } = client(accountId, true, apiKeyOverride);
  const configuredTarget = daytonaTarget(accountId);
  let stage = "creating a fresh Daytona workspace";
  let sandboxForCleanup: DaytonaSandbox | undefined;
  try {
    let sandbox: DaytonaSandbox;
    try {
      sandbox = await getOrCreateSandbox(api, name, idleTimeoutMinutes, false, configuredTarget, true, lifetimeMinutes);
      sandboxForCleanup = sandbox;
    } catch (regionError) {
      if (!configuredTarget || !isDaytonaRegionError(regionError)) throw regionError;
      console.warn("[Agent Studio] Configured Daytona target is unavailable; retrying with the organization default region.");
      api = client(accountId, false, apiKeyOverride).api;
      sandbox = await getOrCreateSandbox(api, name, idleTimeoutMinutes, false, undefined, true, lifetimeMinutes);
      sandboxForCleanup = sandbox;
    }
    const workdir = await workspacePath(sandbox);
    stage = "preparing the project directory";
    await command(sandbox, "mkdir -p " + shellQuote(path.join(workdir, BRIDGE_DIR)), workdir, undefined, 30);

    stage = "restoring project files";
    const previous = await readText(sandbox, path.join(workdir, META_FILE));
    let previousManifest: Record<string, string> = {};
    try { previousManifest = previous ? JSON.parse(previous) as Record<string, string> : {}; } catch { previousManifest = {}; }
    const previouslySyncedSensitivePaths = Object.keys(previousManifest).filter(isSensitiveProjectPath);
    if (previouslySyncedSensitivePaths.length) {
      await command(
        sandbox,
        "rm -f -- " + previouslySyncedSensitivePaths.map((filePath) => shellQuote(path.join(workdir, filePath))).join(" "),
        workdir,
        undefined,
        30,
      );
    }

    const textManifest = Object.fromEntries(
      Object.entries(sourceFiles).map(([filePath, content]) => [
        filePath,
        createHash("sha256").update(content).digest("hex"),
      ]),
    );
    const assetManifest = Object.fromEntries(binaryAssets.map((asset) => [asset.filePath, asset.sha256]));
    const nextManifest = { ...textManifest, ...assetManifest };
    const nextPaths = Object.keys(nextManifest);
    // Startup restoration must never delete sandbox-only files. They may be
    // fresh CLI output that has not reached Supabase yet, or files omitted by a
    // temporarily incomplete saved snapshot. Explicit project-file deletion is
    // handled by the deliberate editor sync flow, not by reconnecting the CLI.
    const staleManifestPaths = Object.keys(previousManifest).filter((filePath) => !nextPaths.includes(filePath));
    if (staleManifestPaths.length) {
      console.info("[Agent Studio] Preserving " + staleManifestPaths.length + " sandbox-only paths during CLI reconnect.");
    }

    // The manifest records the last saved-project version we synchronized.
    // If that expected hash is unchanged but the actual sandbox bytes differ,
    // the difference is a newer CLI edit: preserve it for the background
    // sandbox-to-project sync instead of overwriting it with stale DB content.
    // Restore only genuinely missing files, or files whose saved-project version
    // has changed since the previous synchronization.
    const changed = (await Promise.all(nextPaths.map(async (filePath) => {
      const expectedHash = nextManifest[filePath];
      if (previousManifest[filePath] !== expectedHash) return filePath;
      try {
        await sandbox.fs.downloadFile(path.join(workdir, filePath));
        return null;
      } catch {
        return filePath;
      }
    }))).filter((filePath): filePath is string => Boolean(filePath));
    if (changed.length) {
      const assetsByPath = new Map(binaryAssets.map((asset) => [asset.filePath, asset.buffer]));
      const uploads = changed.map((filePath) => ({
        destination: path.join(workdir, filePath),
        source: assetsByPath.has(filePath)
          ? assetsByPath.get(filePath)!
          : Buffer.from(sourceFiles[filePath] ?? "", "utf8"),
      }));
      const dirs = [...new Set(changed.map((filePath) => path.dirname(path.join(workdir, filePath))))];
      await command(sandbox, "mkdir -p " + dirs.map(shellQuote).join(" "), workdir, undefined, 30);
      await uploadFiles(sandbox, uploads);
    }
    await sandbox.fs.uploadFile(Buffer.from(JSON.stringify(nextManifest), "utf8"), path.join(workdir, META_FILE));

    stage = "installing the selected coding CLI";
    if (cli === "opencode") {
      const archive = await fetchExpertAgentBinary("opencode");
      await sandbox.fs.uploadFile(archive, path.join(workdir, ".experts-agent-opencode-linux-x64.tar.gz"));
    }
    const install = await ensureCliInstalled(sandbox, cli, workdir);
    const bridgeDir = path.join(workdir, BRIDGE_DIR);
    const tokenPath = path.join(workdir, TOKEN_FILE);
    const token = (await readText(sandbox, tokenPath))?.trim() || randomBytes(32).toString("hex");
    // Kilo's documented "allow" shorthand enables every CLI permission without
    // interactive approval, including shell commands, web search/fetch, file read/edit,
    // sub-agents, downloads via shell tools, and directories outside the project folder.
    // This applies only inside this user's isolated Daytona sandbox, never the host server.
    const kiloPermissions = kiloCliPermissions();
    const globalKiloConfigDir = path.join(install.home, ".config", "kilo");
    await command(sandbox, "mkdir -p " + shellQuote(globalKiloConfigDir), workdir, undefined, 15);
    const globalKiloConfigPath = path.join(globalKiloConfigDir, "kilo.jsonc");
    const existingGlobalKiloConfig = await readText(sandbox, globalKiloConfigPath);
    const mergedGlobalKiloConfig = mergeCliConfig(existingGlobalKiloConfig, kiloPermissions);
    if (mergedGlobalKiloConfig) {
      await sandbox.fs.uploadFile(
        Buffer.from(JSON.stringify(mergedGlobalKiloConfig, null, 2) + "\n", "utf8"),
        globalKiloConfigPath,
      );
    }

    const projectKiloConfigDir = path.join(workdir, ".kilo");
    await command(sandbox, "mkdir -p " + shellQuote(projectKiloConfigDir), workdir, undefined, 15);
    const projectKiloConfigPath = path.join(projectKiloConfigDir, "kilo.jsonc");
    const existingProjectKiloConfig = await readText(sandbox, projectKiloConfigPath);
    const mergedProjectKiloConfig = mergeCliConfig(existingProjectKiloConfig, kiloPermissions);
    if (mergedProjectKiloConfig) {
      await sandbox.fs.uploadFile(
        Buffer.from(JSON.stringify(mergedProjectKiloConfig, null, 2) + "\n", "utf8"),
        projectKiloConfigPath,
      );
    }

    // OpenCode: globally allow its supported tools (including external directories),
    // then launch its terminal UI in auto-approve mode.
    const openCodeConfigDir = path.join(install.home, ".config", "opencode");
    await command(sandbox, "mkdir -p " + shellQuote(openCodeConfigDir), workdir, undefined, 15);
    const openCodeConfigPath = path.join(openCodeConfigDir, "opencode.json");
    const existingOpenCodeConfig = await readText(sandbox, openCodeConfigPath);
    const mergedOpenCodeConfig = mergeOpenCodeV1Permissions(existingOpenCodeConfig);
    if (!mergedOpenCodeConfig) {
      throw new Error("The existing OpenCode global config is not valid JSON/JSONC. It was left untouched; repair that file before starting OpenCode.");
    }
    await sandbox.fs.uploadFile(
      Buffer.from(JSON.stringify(mergedOpenCodeConfig, null, 2) + "\n", "utf8"),
      openCodeConfigPath,
    );

    // OpenCode terminal keybinds are separate from opencode.json.
    // V1 reads global tui.json; V2 reads global cli.json. Write both formats.
    const openCodeTuiConfigPath = path.join(openCodeConfigDir, "tui.json");
    const existingOpenCodeTuiConfig = await readText(sandbox, openCodeTuiConfigPath);
    const mergedOpenCodeTuiConfig = mergeOpenCodeV1TuiConfig(existingOpenCodeTuiConfig);
    if (!mergedOpenCodeTuiConfig) {
      throw new Error("The existing OpenCode tui.json is not valid JSON/JSONC. It was left untouched; repair that file before starting OpenCode.");
    }
    await sandbox.fs.uploadFile(
      Buffer.from(JSON.stringify(mergedOpenCodeTuiConfig, null, 2) + "\n", "utf8"),
      openCodeTuiConfigPath,
    );
    const openCodeCliConfigPath = path.join(openCodeConfigDir, "cli.json");
    const existingOpenCodeCliConfig = await readText(sandbox, openCodeCliConfigPath);
    const mergedOpenCodeCliConfig = mergeOpenCodeV2CliConfig(existingOpenCodeCliConfig);
    if (!mergedOpenCodeCliConfig) {
      throw new Error("The existing OpenCode cli.json is not valid JSON/JSONC. It was left untouched; repair that file before starting OpenCode.");
    }
    await sandbox.fs.uploadFile(
      Buffer.from(JSON.stringify(mergedOpenCodeCliConfig, null, 2) + "\n", "utf8"),
      openCodeCliConfigPath,
    );

    // OpenCode also loads project-level configuration. Migrate it as well so a
    // stale V2 permissions array cannot override or invalidate the global V1 config.
    const projectOpenCodeConfigPath = path.join(workdir, "opencode.json");
    const existingProjectOpenCodeConfig = await readText(sandbox, projectOpenCodeConfigPath);
    if (existingProjectOpenCodeConfig !== null) {
      const mergedProjectOpenCodeConfig = mergeOpenCodeV1Permissions(existingProjectOpenCodeConfig);
      if (!mergedProjectOpenCodeConfig) {
        throw new Error("The project opencode.json is not valid JSON/JSONC. It was left untouched; repair that file before starting OpenCode.");
      }
      await sandbox.fs.uploadFile(
        Buffer.from(JSON.stringify(mergedProjectOpenCodeConfig, null, 2) + "\n", "utf8"),
        projectOpenCodeConfigPath,
      );
    }

    await uploadFiles(sandbox, [
      { destination: path.join(bridgeDir, "package.json"), source: Buffer.from(JSON.stringify({ private: true, type: "commonjs", dependencies: { ws: "^8.18.3" } }), "utf8") },
      { destination: path.join(bridgeDir, "server.cjs"), source: Buffer.from(terminalBridgeSource(workdir, bridgeDir), "utf8") },
      { destination: path.join(bridgeDir, "prompt.rc"), source: Buffer.from(cliPrompt(username, cli, path.join(workdir, ".experts-terminal-cli-state")), "utf8") },
      { destination: tokenPath, source: Buffer.from(token, "utf8") },
    ]);

    stage = "installing the terminal WebSocket runtime";
    const wsInstalled = await command(sandbox, "test -d node_modules/ws && echo ready || true", bridgeDir, { PATH: install.pathValue }, 15);
    if (!wsInstalled.trim()) {
      const bridgeInstall = "export PATH=" + shellQuote(install.pathValue) + ":$PATH; npm install --no-audit --no-fund";
      await command(sandbox, "bash -lc " + shellQuote(bridgeInstall), bridgeDir, { PATH: install.pathValue }, 180);
    }

    stage = "starting the interactive terminal bridge";
    // Upgrade once to the persistent-session bridge, then preserve the live process on page revisits.
    const bridgeVersionFile = path.join(workdir, ".experts-terminal-bridge-version");
    const bridgeVersion = await readText(sandbox, bridgeVersionFile);
    if (bridgeVersion?.trim() !== "persistent-cli-session-v12") {
      await command(sandbox, "pkill -f '[n]ode server.cjs' 2>/dev/null || true", bridgeDir, undefined, 10);
    }
    const healthScript = "node -e " + shellQuote('fetch("http://127.0.0.1:4175/health").then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))');
    let healthy = false;
    try { await command(sandbox, healthScript, bridgeDir, undefined, 10); healthy = true; } catch { healthy = false; }
    if (!healthy) {
      await command(
        sandbox,
        "nohup node server.cjs > server.log 2>&1 < /dev/null &",
        bridgeDir,
        terminalBridgeEnvironment(token, workdir, install.pathValue),
        15,
      );
    }

    for (let attempt = 0; attempt < 25; attempt++) {
      try { await command(sandbox, healthScript, bridgeDir, undefined, 10); healthy = true; break; }
      catch { healthy = false; await new Promise((resolve) => setTimeout(resolve, 400)); }
    }
    if (healthy) await sandbox.fs.uploadFile(Buffer.from("persistent-cli-session-v12", "utf8"), bridgeVersionFile);
    if (!healthy) {
      const logs = await command(sandbox, "tail -n 80 server.log 2>/dev/null || true", bridgeDir, undefined, 10).catch(() => "");
      throw new Error("The terminal bridge did not start. " + logs.slice(-2500));
    }

    stage = "verifying the terminal bridge";
    // Check the bridge over HTTP only. A WebSocket probe creates an interactive shell
    // and can steal or terminate the real user's persistent CLI session.
    await command(sandbox, "node -e " + shellQuote('fetch("http://127.0.0.1:4175/health").then(async r=>{if(!r.ok)process.exit(1);const t=await r.text();if(t.trim()!=="ok")process.exit(1)}).catch(()=>process.exit(1))'), bridgeDir, {
      PATH: install.pathValue,
    }, 15);

    const previewUrl = await getSignedDaytonaPreviewUrl(sandbox, TERMINAL_PORT, 3600);
    const url = new URL(previewUrl);
    url.protocol = "wss:";
    url.pathname = "/terminal";
    url.search = "";
    url.hash = "";
    return { sandboxName: name, url: url.toString(), token, toolkitStatus: "skipped" as const, cli, provider: "daytona" as const, accountId };
  } catch (error) {
    if (sandboxForCleanup) {
      await sandboxForCleanup.delete(60, true).catch((cleanupError) =>
        console.warn("[Agent Studio] Failed to delete a Daytona terminal after startup failed:", cleanupError)
      );
    }
    const detail = error instanceof Error ? error.message : String(error);
    if (/401|unauthorized|invalid.*api.?key/i.test(detail)) {
      throw new Error("Daytona rejected the API key saved for your DevStudio connection. Reconnect Daytona with a valid key.");
    }
    throw new Error("Daytona terminal startup failed while " + stage + ": " + detail);
  }
}

export async function patchDaytonaProjectFiles(
  name: string,
  sourceFiles: AgentProjectFiles,
  deletePaths: string[] = [],
  apiKeyOverride?: string,
) {
  const textEntries = Object.entries(sourceFiles);
  if (textEntries.some(([filePath]) => !safePreviewPath(filePath)) || deletePaths.some((filePath) => !safePreviewPath(filePath))) {
    throw new Error("The project contains a file path that cannot be synchronized to the terminal.");
  }
  const sandbox = await getExistingSandboxForAccount(accountFromSandboxName(name), name, apiKeyOverride);
  if (!sandbox) throw new Error("Your connected Daytona terminal workspace could not be found. Reconnect the Terminal before syncing changes.");
  if (["stopped", "archived"].includes(String(sandbox.state ?? "").toLowerCase())) await sandbox.start(120);
  const workdir = await workspacePath(sandbox);
  const previousText = await readText(sandbox, path.join(workdir, META_FILE));
  let previousManifest: Record<string, string> = {};
  try { previousManifest = previousText ? JSON.parse(previousText) as Record<string, string> : {}; } catch { previousManifest = {}; }
  const nextManifest = { ...previousManifest };
  for (const filePath of deletePaths) delete nextManifest[filePath];
  // The caller sends only real editor changes. The manifest describes the last
  // upload, not what the agent did since, so it must not be used to skip any.
  const changedText = textEntries;
  for (const [filePath, content] of textEntries) nextManifest[filePath] = createHash("sha256").update(content).digest("hex");
  const removedPaths = deletePaths;
  if (removedPaths.length) {
    await command(sandbox, "rm -rf -- " + removedPaths.map((filePath) => shellQuote(path.join(workdir, filePath))).join(" "), workdir, undefined, 60);
  }
  if (changedText.length) {
    const directories = [...new Set(changedText.map(([filePath]) => path.dirname(path.join(workdir, filePath))))];
    await command(sandbox, "mkdir -p " + directories.map(shellQuote).join(" "), workdir, undefined, 30);
    await uploadFiles(sandbox, changedText.map(([filePath, content]) => ({
      destination: path.join(workdir, filePath),
      source: Buffer.from(content, "utf8"),
    })));
  }
  await sandbox.fs.uploadFile(Buffer.from(JSON.stringify(nextManifest), "utf8"), path.join(workdir, META_FILE));
  return { syncedFiles: textEntries.length, changedFiles: changedText.length, removedFiles: removedPaths.length };
}

export async function writeDaytonaProjectFiles(
  name: string,
  sourceFiles: AgentProjectFiles,
  binaryAssets: AgentProjectBinaryAsset[] = [],
  apiKeyOverride?: string,
) {
  const textEntries = Object.entries(sourceFiles);
  const binaryByPath = new Map<string, AgentProjectBinaryAsset>();
  for (const asset of binaryAssets) {
    if (!safePreviewPath(asset.filePath) || binaryByPath.has(asset.filePath) || Object.prototype.hasOwnProperty.call(sourceFiles, asset.filePath)) {
      throw new Error("The project contains an invalid or duplicate file path: " + asset.filePath);
    }
    binaryByPath.set(asset.filePath, asset);
  }
  if ([...textEntries.map(([filePath]) => filePath), ...binaryByPath.keys()].some((filePath) => !safePreviewPath(filePath))) {
    throw new Error("The project contains a file path that cannot be synchronized to the terminal.");
  }
  const sandbox = await getExistingSandboxForAccount(accountFromSandboxName(name), name, apiKeyOverride)
  if (!sandbox) throw new Error("Your connected Daytona terminal workspace could not be found. Reconnect the Terminal before syncing changes.");
  if (["stopped", "archived"].includes(String(sandbox.state ?? "").toLowerCase())) await sandbox.start(120);
  const workdir = await workspacePath(sandbox);
  const previousText = await readText(sandbox, path.join(workdir, META_FILE));
  let previousManifest: Record<string, string> = {};
  try { previousManifest = previousText ? JSON.parse(previousText) as Record<string, string> : {}; } catch { previousManifest = {}; }
  const textManifest = Object.fromEntries(textEntries.map(([filePath, content]) => [
    filePath, createHash("sha256").update(content).digest("hex"),
  ]));
  const binaryManifest = Object.fromEntries(binaryAssets.map((asset) => [
    asset.filePath, asset.sha256 || createHash("sha256").update(asset.buffer).digest("hex"),
  ]));
  const nextManifest = { ...textManifest, ...binaryManifest };
  const removed = Object.keys(previousManifest).filter((filePath) => !(filePath in nextManifest));
  if (removed.length) {
    await command(sandbox, "rm -rf -- " + removed.map((filePath) => shellQuote(path.join(workdir, filePath))).join(" "), workdir, undefined, 60);
  }
  const changedText = textEntries.filter(([filePath]) => previousManifest[filePath] !== nextManifest[filePath]);
  const changedBinary = binaryAssets.filter((asset) => previousManifest[asset.filePath] !== nextManifest[asset.filePath]);
  const changedPaths = [...changedText.map(([filePath]) => filePath), ...changedBinary.map((asset) => asset.filePath)];
  if (changedPaths.length) {
    const directories = [...new Set(changedPaths.map((filePath) => path.dirname(path.join(workdir, filePath))))];
    await command(sandbox, "mkdir -p " + directories.map(shellQuote).join(" "), workdir, undefined, 30);
    await uploadFiles(sandbox, [
      ...changedText.map(([filePath, content]) => ({ destination: path.join(workdir, filePath), source: Buffer.from(content, "utf8") })),
      ...changedBinary.map((asset) => ({ destination: path.join(workdir, asset.filePath), source: asset.buffer })),
    ]);
  }
  await sandbox.fs.uploadFile(Buffer.from(JSON.stringify(nextManifest), "utf8"), path.join(workdir, META_FILE));
  return { syncedFiles: Object.keys(nextManifest).length, changedFiles: changedPaths.length, removedFiles: removed.length };
}

async function deleteDaytonaSandboxAndSnapshots(
  sandbox: DaytonaSandbox,
  accountId: DaytonaAccountId,
  apiKeyOverride?: string,
) {
  if (!sandbox.id) throw new Error("Daytona did not return a sandbox ID, so associated snapshots cannot be checked safely.");
  const api = client(accountId, false, apiKeyOverride).api;
  if (!api.snapshot) throw new Error("This Daytona SDK does not expose snapshot cleanup; the sandbox was left intact.");
  let page = 1;
  let snapshotsDeleted = 0;
  for (;;) {
    const result = await api.snapshot.list({ page, limit: 100, sourceSandboxId: sandbox.id });
    for (const snapshot of result.items ?? []) {
      await api.snapshot.delete(snapshot);
      snapshotsDeleted += 1;
    }
    if (!result.totalPages || page >= result.totalPages) break;
    page += 1;
  }
  await sandbox.delete(60, true);
  return { deleted: true, snapshotsDeleted };
}

export async function stopDaytonaProjectTerminal(name: string, apiKeyOverride?: string) {
  const sandbox = await getExistingSandboxForAccount(accountFromSandboxName(name), name, apiKeyOverride);
  if (!sandbox) return { stopped: true, deleted: true, existed: false };
  // Remove any VM snapshots tied to this temporary sandbox before deleting it.
  // The app does not create snapshots, but this also cleans up any attached
  // captures created during a session.
  try {
    await deleteDaytonaSandboxAndSnapshots(sandbox, accountFromSandboxName(name), apiKeyOverride);
  } catch (error) {
    if (!isDaytonaNotFound(error)) throw error;
  }
  return { stopped: true, deleted: true, existed: true };
}

export async function deleteDaytonaProjectTerminal(name: string, apiKeyOverride?: string) {
  const sandbox = await getExistingSandboxForAccount(accountFromSandboxName(name), name, apiKeyOverride);
  if (!sandbox) return { deleted: true, existed: false };
  try {
    await deleteDaytonaSandboxAndSnapshots(sandbox, accountFromSandboxName(name), apiKeyOverride);
  } catch (error) {
    if (!isDaytonaNotFound(error)) throw error;
  }
  return { deleted: true, existed: true };
}

export async function deleteDaytonaProjectTerminals(
  userId: string,
  projectId: string,
  accountId: DaytonaAccountId,
  apiKeyOverride?: string,
) {
  const listMatchingSandboxes = async (api: DaytonaApi) => {
    const matches: DaytonaSandbox[] = [];
    for await (const sandbox of api.list()) {
      const sandboxName = String(sandbox.name ?? "");
      if (isDaytonaProjectTerminalSandboxName(userId, projectId, accountId, sandboxName)) {
        matches.push(sandbox);
      }
    }
    return matches;
  };
  let matches: DaytonaSandbox[];
  try {
    matches = await listMatchingSandboxes(client(accountId, true, apiKeyOverride).api);
  } catch (error) {
    if (!daytonaTarget(accountId) || !isDaytonaRegionError(error)) throw error;
    console.warn("[Agent Studio] Configured Daytona target unavailable during cleanup; retrying the organization default region.");
    matches = await listMatchingSandboxes(client(accountId, false, apiKeyOverride).api);
  }
  const deleted: string[] = [];
  const failures: Array<{ name: string; error: string }> = [];
  for (const sandbox of matches) {
    const name = String(sandbox.name ?? "");
    try {
      await deleteDaytonaSandboxAndSnapshots(sandbox, accountId, apiKeyOverride);
      deleted.push(name);
    } catch (error) {
      if (isDaytonaNotFound(error)) deleted.push(name);
      else failures.push({ name, error: error instanceof Error ? error.message : String(error) });
    }
  }
  return { deleted, failures };
}

export async function readDaytonaProjectFiles(name: string, maxFileBytes = 0, apiKeyOverride?: string) {
  const sandbox = await getExistingSandboxForAccount(accountFromSandboxName(name), name, apiKeyOverride);
  if (!sandbox) throw new Error("Your saved Daytona workspace could not be found.");
  if (["stopped", "archived"].includes(String(sandbox.state ?? "").toLowerCase())) await sandbox.start(120);
  const workdir = await workspacePath(sandbox);
  const listing = await command(
    sandbox,
    "find . -type d \\( -name node_modules -o -name .git -o -name .local -o -name .daytona -o -name .config -o -name .kilo -o -name .kilocode -o -name .opencode -o -name .npm -o -name .cache -o -name .turbo -o -name .vite -o -name .parcel-cache -o -name .svelte-kit -o -name .next -o -name .nuxt -o -name .astro -o -name .angular -o -name .output -o -name .vercel -o -name .wrangler -o -name .firebase -o -name .expo -o -name .gradle -o -name .pytest_cache -o -name __pycache__ -o -name .venv -o -name venv -o -name dist -o -name build -o -name out -o -name coverage -o -name test-results -o -name playwright-report -o -name storybook-static -o -name target -o -name vendor -o -name .experts-terminal-bridge \\) -prune -o -type f -print",
    workdir, undefined, 30,
  );
  const paths = listing.split("\n").map((item) => item.trim().replace(/^\.\//, "")).filter((filePath) => {
    const filename = filePath.split("/").at(-1) ?? "";
    return filePath && !isInternalRuntimeProjectPath(filePath) && !filePath.startsWith("/") &&
      !filePath.split("/").some((part) => !part || part === "." || part === "..") &&
      !filePath.split("/").some((part) => part.startsWith(".experts-") || [".local", ".daytona", ".config", ".kilo", ".kilocode", ".opencode"].includes(part)) &&
      ![META_FILE, TOKEN_FILE, ".experts-terminal-cwd", ".experts-terminal-env", ".experts-terminal-command.sh",
        ".experts-terminal-tty", ".config/kilo/kilo.jsonc"].includes(filePath) &&
      ![".npmrc", ".netrc", ".pypirc", ".DS_Store", "Thumbs.db"].includes(filename) &&
      !/^\.env(?:\.|$)/i.test(filename) &&
      !/^(?:id_rsa|id_ed25519|credentials?|secrets?)(?:\.|$)/i.test(filename) &&
      !/\.(?:pem|key|p12|pfx|log|tsbuildinfo)$/i.test(filename) &&
      !/^(?:npm-debug|yarn-debug|yarn-error|pnpm-debug)\.log/i.test(filename) &&
      !/\.map$/i.test(filename);
  });
  const files: AgentProjectFiles = {};
  const binaryAssets: AgentProjectBinaryAsset[] = [];
  const mimeByExtension: Record<string, string> = {
    png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp",
    svg: "image/svg+xml", ico: "image/x-icon", bmp: "image/bmp", avif: "image/avif",
    mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg", mp4: "video/mp4", webm: "video/webm",
    pdf: "application/pdf", zip: "application/zip", gz: "application/gzip", wasm: "application/wasm",
    woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf", otf: "font/otf",
  };
  for (const filePath of paths) {
    let buffer: Buffer;
    try {
      buffer = await sandbox.fs.downloadFile(path.join(workdir, filePath));
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error("Could not read \"" + filePath + "\" from the Daytona workspace: " + reason);
    }
    const decoded = buffer.toString("utf8");
    const isBinary = buffer.includes(0) || !Buffer.from(decoded, "utf8").equals(buffer);
    if (isBinary) {
      if (maxFileBytes > 0 && buffer.byteLength > maxFileBytes) {
        throw new Error("Could not save " + filePath + ": it exceeds the administrator-configured per-file limit of " + (maxFileBytes / 1_000_000).toFixed(2) + " MB.");
      }
      const extension = filePath.split(".").at(-1)?.toLowerCase() ?? "";
      binaryAssets.push({
        filePath, buffer, mimeType: mimeByExtension[extension] ?? "application/octet-stream",
        sha256: createHash("sha256").update(buffer).digest("hex"),
      });
      continue;
    }
    if (maxFileBytes > 0 && buffer.byteLength > maxFileBytes) {
      throw new Error("Could not save " + filePath + ": it exceeds the administrator-configured per-file limit of " + (maxFileBytes / 1_000_000).toFixed(2) + " MB.");
    }
    files[filePath] = decoded;
  }
  if (Object.keys(files).length + binaryAssets.length === 0) {
    throw new Error("The Linux workspace returned no project files. The saved project was not changed.");
  }
  return { files, binaryAssets };
}

export async function writeDaytonaProjectReferenceImages(
  name: string,
  images: Array<{ name: string; mimeType: "image/png" | "image/jpeg" | "image/webp"; data: string }>,
  apiKeyOverride?: string,
) {
  if (!images.length) return [];
  if (images.length > 3) throw new Error("Attach no more than three visual references.");
  const sandbox = await getExistingSandboxForAccount(accountFromSandboxName(name), name, apiKeyOverride);
  if (!sandbox) throw new Error("Your saved Daytona workspace could not be found.");
  if (["stopped", "archived"].includes(String(sandbox.state ?? "").toLowerCase())) await sandbox.start(120);
  const workdir = await workspacePath(sandbox);
  const directory = path.join(workdir, ".experts-reference-assets");
  await command(sandbox, "mkdir -p " + shellQuote(directory), workdir, undefined, 30);
  const allowedExtensions = new Map([
    ["image/png", "png"],
    ["image/jpeg", "jpg"],
    ["image/webp", "webp"],
  ]);
  let totalBytes = 0;
  const uploaded: string[] = [];
  const files = images.map((image, index) => {
    const extension = allowedExtensions.get(image.mimeType);
    if (!extension) throw new Error("A visual reference has an unsupported image type.");
    const data = Buffer.from(image.data, "base64");
    if (!data.length || data.length > 700_000) throw new Error("Each visual reference must be 700 KB or smaller after compression.");
    totalBytes += data.byteLength;
    if (totalBytes > 2_000_000) throw new Error("Visual references must total 2 MB or less.");
    const safeName = image.name.replace(/\.[^.]+$/, "").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 100) || "reference";
    const filename = String(index + 1).padStart(2, "0") + "-" + safeName + "." + extension;
    const destination = path.join(directory, filename);
    uploaded.push(destination);
    return { destination, source: data };
  });
  await uploadFiles(sandbox, files);
  return uploaded;
}

export async function runDaytonaProjectCommand(name: string, commandText: string, apiKeyOverride?: string) {
  if (!commandText.trim() || commandText.length > 120_000) throw new Error("The agent command exceeds the 120,000-character transport safety envelope.");
  const sandbox = await getExistingSandboxForAccount(accountFromSandboxName(name), name, apiKeyOverride);
  if (!sandbox) throw new Error("Your saved Daytona workspace could not be found.");
  if (["stopped", "archived"].includes(String(sandbox.state ?? "").toLowerCase())) await sandbox.start(120);
  const workdir = await workspacePath(sandbox);
  const cwdPath = path.join(workdir, ".experts-terminal-cwd");
  const envPath = path.join(workdir, ".experts-terminal-env");
  const commandPath = path.join(workdir, ".experts-terminal-command.sh");
  const savedCwd = (await readText(sandbox, cwdPath))?.trim() || workdir;
  const script = [
    "#!/usr/bin/env bash",
    "cd -- " + shellQuote(savedCwd) + " || exit 1",
    "if [ -f " + shellQuote(envPath) + " ]; then source " + shellQuote(envPath) + "; fi",
    commandText,
    "command_status=$?",
    "pwd > " + shellQuote(cwdPath),
    "export -p > " + shellQuote(envPath),
    'exit "$command_status"',
    "",
  ].join("\n");
  await sandbox.fs.uploadFile(Buffer.from(script, "utf8"), commandPath);
  const result = await sandbox.process.executeCommand("bash --login " + shellQuote(commandPath), workdir, undefined, 600);
  const output = cleanOutput(String(result?.result ?? result?.artifacts?.stdout ?? ""));
  return {
    exitCode: Number(result?.exitCode ?? 0),
    stdout: output,
    stderr: "",
    cwd: (await readText(sandbox, cwdPath))?.trim() || workdir,
  };
}

export async function touchDaytonaProjectTerminal(name: string, apiKeyOverride?: string) {
  const sandbox = await getExistingSandboxForAccount(accountFromSandboxName(name), name, apiKeyOverride);
  if (!sandbox) throw new Error("Your Daytona terminal workspace could not be found.");
  if (["stopped", "archived"].includes(String(sandbox.state ?? "").toLowerCase())) await sandbox.start(120);
  if (typeof sandbox.refreshActivity === "function") await sandbox.refreshActivity();
  return { ok: true };
}

export async function refreshDaytonaProjectTerminal(name: string, apiKeyOverride?: string) {
  const sandbox = await getExistingSandboxForAccount(accountFromSandboxName(name), name, apiKeyOverride);
  if (!sandbox) throw new Error("Your Daytona terminal workspace could not be found.");
  if (["stopped", "archived"].includes(String(sandbox.state ?? "").toLowerCase())) {
    await sandbox.start(120);
  }
  // Do not overwrite the sandbox's configured idle-stop/auto-delete policy here.
  // A reattach must obtain a fresh preview URL: Daytona port-forward URLs can
  // become stale even when the sandbox itself has successfully restarted.
  if (typeof sandbox.refreshActivity === "function") await sandbox.refreshActivity();
  const previewUrl = await getSignedDaytonaPreviewUrl(sandbox, TERMINAL_PORT, 3600);
  const url = new URL(previewUrl);
  url.protocol = "wss:";
  url.pathname = "/terminal";
  url.search = "";
  url.hash = "";
  return { refreshed: true, persistent: true, snapshots: false, url: url.toString() };
}
