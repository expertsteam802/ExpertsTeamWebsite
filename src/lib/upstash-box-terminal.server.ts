/* eslint-disable @typescript-eslint/no-explicit-any */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { posix as path } from "node:path";
import { Box } from "@upstash/box";
import { APP_URL } from "@/lib/app-url";
import { isInternalRuntimeProjectPath, isSensitiveProjectPath } from "@/lib/agent-project-paths";
import {
  buildExpertsCliInstructions,
  cliPrompt,
  fetchExpertAgentBinary,
  kiloCliPermissions,
  mergeOpenCodeV1Permissions,
  mergeOpenCodeV1TuiConfig,
  mergeOpenCodeV2CliConfig,
  terminalActionClientSource,
  terminalBridgeSource,
  type AgentProjectBinaryAsset,
} from "@/lib/daytona-terminal.server";
import { getUserDevStudioProviderCredential } from "@/lib/devstudio-provider-credentials.server";

const WORKDIR = "/workspace/home";
const BRIDGE_DIR = path.join(WORKDIR, ".experts-terminal-bridge");
const BRIDGE_PORT = 4175;
const TOKEN_FILE = path.join(WORKDIR, ".experts-terminal-token");
const META_FILE = path.join(WORKDIR, ".experts-agent-files.json");
type CliName = "kilo" | "opencode" | "aider";

function quote(value: string) {
  return "'" + value.replace(/'/g, "'\\''") + "'";
}

function safeRelativePath(value: string) {
  return Boolean(value && !value.startsWith("/") && !value.includes("\\") &&
    !value.split("/").some((part) => !part || part === "." || part === "..") &&
    !isSensitiveProjectPath(value) && !isInternalRuntimeProjectPath(value));
}

function projectIdentity(userId: string, projectId: string) {
  const hash = createHash("sha256").update(userId + ":" + projectId).digest("hex").slice(0, 32);
  return { hash, name: "et-devstudio-" + hash.slice(0, 24), label: "expertsteam-devstudio-" + hash };
}

async function apiKeyFor(userId: string) {
  const credential = await getUserDevStudioProviderCredential(userId, "upstash");
  if (!credential?.boxApiKey) throw new Error("Connect your Upstash Box API key in DevStudio Connections before launching Agent.");
  return credential.boxApiKey;
}

function asBoxes(value: any): any[] {
  if (Array.isArray(value)) return value;
  if (Array.isArray(value?.boxes)) return value.boxes;
  if (Array.isArray(value?.items)) return value.items;
  if (Array.isArray(value?.data)) return value.data;
  return [];
}

async function findProjectBox(apiKey: string, userId: string, projectId: string) {
  const identity = projectIdentity(userId, projectId);
  const listed = await (Box as any).list({ apiKey, label: identity.label });
  const match = asBoxes(listed).find((item) =>
    String(item?.name ?? "") === identity.name ||
    (Array.isArray(item?.labels) && item.labels.includes(identity.label)),
  );
  if (!match?.id) return null;
  return await (Box as any).get(String(match.id), { apiKey });
}

async function getOrCreateProjectBox(apiKey: string, userId: string, projectId: string) {
  const identity = projectIdentity(userId, projectId);
  const existing = await findProjectBox(apiKey, userId, projectId);
  if (existing) {
    await resumeBox(existing);
    await existing.cd(WORKDIR);
    return { box: existing, created: false, identity };
  }
  try {
    const created = await (Box as any).create({
      apiKey,
      runtime: "node",
      name: identity.name,
      labels: [identity.label, "expertsteam-devstudio"],
      size: "small",
      keepAlive: false,
    });
    await created.cd(WORKDIR);
    return { box: created, created: true, identity };
  } catch (createError) {
    // A concurrent launch can win the deterministic-name race. Reconnect only
    // after a fresh exact-label lookup; never create an unrelated replacement.
    const raced = await findProjectBox(apiKey, userId, projectId).catch(() => null);
    if (raced) {
      await resumeBox(raced);
      return { box: raced, created: false, identity };
    }
    throw createError;
  }
}

async function resumeBox(box: any) {
  let status: any = null;
  try { status = await box.getStatus(); } catch { /* fall back to the provider's idempotent resume response */ }
  const state = String(status?.status ?? status?.state ?? box?.status ?? "").toLowerCase();
  if (state && !["paused", "stopped", "sleeping"].includes(state)) return;
  try { await box.resume(); }
  catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!/already.*(running|resumed)|not paused|cannot resume.*running|already active/i.test(message)) throw error;
  }
}

async function pauseBox(box: any) {
  let status: any = null;
  try { status = await box.getStatus(); } catch { /* pause is still safe to attempt */ }
  const state = String(status?.status ?? status?.state ?? box?.status ?? "").toLowerCase();
  if (state === "paused") return;
  await box.pause();
}

async function command(box: any, script: string, _timeoutMs = 120_000): Promise<string> {
  const result = await box.exec.command(script);
  const exitCode = Number(result?.exitCode ?? result?.exit_code ?? (result?.status === "failed" ? 1 : 0));
  const output = String(result?.result ?? result?.stdout ?? "") +
    (result?.stderr ? "\n" + String(result.stderr) : "");
  if (exitCode !== 0) throw new Error(output.slice(-6000) || "Upstash Box command failed with exit code " + exitCode + ".");
  return output;
}

async function writeText(box: any, relativePath: string, content: string) {
  if (!safeRelativePath(relativePath) && !relativePath.startsWith(".experts-") && !relativePath.startsWith(".config/") && !relativePath.startsWith(".local/") && !relativePath.startsWith(".kilo/")) {
    throw new Error("Refusing to write an unsafe project path.");
  }
  const destination = path.join(WORKDIR, relativePath);
  await command(box, "mkdir -p -- " + quote(path.dirname(destination)));
  await box.files.write({ path: destination, content });
}

async function writeBinary(box: any, relativePath: string, bytes: Buffer) {
  if (!safeRelativePath(relativePath)) throw new Error("Refusing to write an unsafe binary project path.");
  const destination = path.join(WORKDIR, relativePath);
  const temporary = destination + ".experts-upload-base64";
  await command(box, "mkdir -p -- " + quote(path.dirname(destination)));
  await box.files.write({ path: temporary, content: bytes.toString("base64") });
  await command(box, "base64 -d " + quote(temporary) + " > " + quote(destination) + " && rm -f -- " + quote(temporary));
}

async function readText(box: any, absolutePath: string): Promise<string | null> {
  try {
    const value = await box.files.read(absolutePath);
    return typeof value === "string" ? value : value?.content ?? null;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/404|not found|no such file/i.test(message)) return null;
    throw error;
  }
}

async function installCli(box: any, cli: CliName) {
  const binPath = "$HOME/.local/bin:$HOME/.npm-global/bin:$PATH";
  await command(box, "mkdir -p \"$HOME/.local/bin\" \"$HOME/.npm-global\" \"$HOME/.config/kilo\" \"$HOME/.config/opencode\" \"$HOME/.kilo\"");
  if (cli === "kilo") {
    const found = await command(box, "export PATH=" + quote(binPath) + "; command -v kilo >/dev/null 2>&1 && kilo --version >/dev/null 2>&1 && echo ready || true");
    if (!found.trim()) {
      await command(box, "npm install --global --prefix \"$HOME/.npm-global\" @kilocode/cli", 600_000);
    }
    await command(box, "export PATH=" + quote(binPath) + "; command -v kilo && kilo --version", 60_000);
    return;
  }
  if (cli === "aider") {
    const found = await command(box, "export PATH=" + quote(binPath) + "; command -v aider >/dev/null 2>&1 && echo ready || true");
    if (!found.trim()) {
      await command(box, "if ! command -v uv >/dev/null 2>&1; then curl -LsSf https://aider.chat/install.sh | sh; fi; export PATH=\"$HOME/.local/bin:$HOME/.npm-global/bin:$PATH\"; uv tool install --python 3.12 aider-chat@latest", 600_000);
    }
    await command(box, "export PATH=" + quote(binPath) + "; command -v aider && aider --version", 60_000);
    return;
  }
  const found = await command(box, "export PATH=" + quote(binPath) + "; command -v opencode >/dev/null 2>&1 && command -v expert-agent >/dev/null 2>&1 && echo ready || true");
  if (!found.trim()) {
    const archive = await fetchExpertAgentBinary("opencode");
    const archivePath = path.join(WORKDIR, ".experts-agent-opencode-linux-x64.tar.gz");
    const archiveBase64Path = archivePath + ".base64";
    await box.files.write({ path: archiveBase64Path, content: archive.toString("base64") });
    await command(box, "base64 -d " + quote(archiveBase64Path) + " > " + quote(archivePath) + " && rm -f -- " + quote(archiveBase64Path));
    const installDir = path.join(WORKDIR, ".local/share/expert-agent/opencode");
    await command(box, "mkdir -p " + quote(installDir) + " \"$HOME/.local/bin\" && tar -xzf " +
      quote(path.join(WORKDIR, ".experts-agent-opencode-linux-x64.tar.gz")) + " -C " + quote(installDir) +
      " && executable=$(find " + quote(installDir) + " -type f -name opencode -perm /111 -print -quit) && " +
      "test -n \"$executable\" && ln -sfn \"$executable\" \"$HOME/.local/bin/opencode\" && ln -sfn \"$executable\" \"$HOME/.local/bin/expert-agent\"", 180_000);
  }
  await command(box, "export PATH=" + quote(binPath) + "; opencode --version && expert-agent --help >/dev/null", 60_000);
}

async function syncInitialFiles(box: any, sourceFiles: Record<string, string>, binaryAssets: AgentProjectBinaryAsset[]) {
  const safeFiles = Object.fromEntries(Object.entries(sourceFiles)
    .filter(([filePath]) => safeRelativePath(filePath)));
  if (!Object.keys(safeFiles).length) throw new Error("This project has no safe source files to open in the Upstash runtime.");

  const previousText = await readText(box, META_FILE);
  let previous: Record<string, string> = {};
  try { previous = previousText ? JSON.parse(previousText) as Record<string, string> : {}; } catch { previous = {}; }
  const nextHashes = Object.fromEntries(Object.entries(safeFiles).map(([filePath, content]) => [
    filePath, createHash("sha256").update(content).digest("hex"),
  ]));
  const assets = binaryAssets.filter((asset) => safeRelativePath(asset.filePath));
  for (const [filePath, content] of Object.entries(safeFiles)) {
    const nextHash = nextHashes[filePath];
    // On a reconnect, don't overwrite an Agent edit when the saved-project
    // hash has not changed since the last editor upload.
    if (previous[filePath] === nextHash) continue;
    await writeText(box, filePath, content);
  }
  for (const asset of assets) {
    const currentHash = previous[asset.filePath];
    if (currentHash === asset.sha256) continue;
    await writeBinary(box, asset.filePath, asset.buffer);
    nextHashes[asset.filePath] = asset.sha256;
  }
  await box.files.write({ path: path.join(WORKDIR, META_FILE), content: JSON.stringify({ ...previous, ...nextHashes }, null, 2) });
  await writeText(box, ".experts-terminal-session.md",
    "# DevStudio terminal session continuity\n\n- Read AGENTS.md and inspect the current project before editing.\n- Resume the existing project workspace; do not replace it with a starter template.\n- Preserve the real framework entry point and existing application architecture.\n- Confirm project-file sync before claiming changes are saved.\n");
  await writeText(box, "AGENTS.md", buildExpertsCliInstructions(safeFiles));
}

async function provisionCliConfig(box: any, workdir: string) {
  const kilo = JSON.stringify(kiloCliPermissions(), null, 2) + "\n";
  const opencode = JSON.stringify(mergeOpenCodeV1Permissions(null), null, 2) + "\n";
  const tui = JSON.stringify(mergeOpenCodeV1TuiConfig(null), null, 2) + "\n";
  const cli = JSON.stringify(mergeOpenCodeV2CliConfig(null), null, 2) + "\n";
  await Promise.all([
    writeText(box, ".config/kilo/kilo.jsonc", kilo),
    writeText(box, ".kilo/kilo.jsonc", kilo),
    writeText(box, ".config/opencode/opencode.json", opencode),
    writeText(box, ".config/opencode/tui.json", tui),
    writeText(box, ".config/opencode/cli.json", cli),
  ]);
  const theme = {
    $schema: "https://opencode.ai/theme.json", defs: {},
    theme: {
      primary: { dark: "#3B82F6", light: "#3B82F6" },
      secondary: { dark: "#60A5FA", light: "#60A5FA" },
      accent: { dark: "#38BDF8", light: "#38BDF8" },
      error: { dark: "#F87171", light: "#F87171" },
      warning: { dark: "#F59E0B", light: "#F59E0B" },
      success: { dark: "#10B981", light: "#10B981" },
      info: { dark: "#38BDF8", light: "#38BDF8" },
      text: { dark: "#E5EDF9", light: "#E5EDF9" },
      textMuted: { dark: "#8FA3BF", light: "#8FA3BF" },
      background: { dark: "#0B0F17", light: "#0B0F17" },
      backgroundPanel: { dark: "#111827", light: "#111827" },
      backgroundElement: { dark: "#172235", light: "#172235" },
      border: { dark: "#1E293B", light: "#1E293B" },
    },
  };
  await writeText(box, ".config/opencode/themes/devstudio-blue.json", JSON.stringify(theme, null, 2) + "\n");
  await command(box, "mkdir -p " + quote(path.join(workdir, ".config/opencode/themes")));
}

async function ensureBridge(box: any, _userId: string, projectId: string, cli: CliName, username: string) {
  const token = (await readText(box, TOKEN_FILE))?.trim() || randomBytes(32).toString("hex");
  await command(box, "mkdir -p " + quote(BRIDGE_DIR) + " " + quote(path.join(WORKDIR, ".local/bin")));
  await box.files.write({ path: path.join(BRIDGE_DIR, "package.json"), content: JSON.stringify({
    private: true, type: "commonjs", dependencies: { ws: "^8.18.3" },
  }) });
  await box.files.write({ path: path.join(BRIDGE_DIR, "server.cjs"), content: terminalBridgeSource(WORKDIR, BRIDGE_DIR) });
  await box.files.write({ path: path.join(BRIDGE_DIR, "action.cjs"), content: terminalActionClientSource() });
  await box.files.write({ path: path.join(BRIDGE_DIR, "prompt.rc"), content: cliPrompt(
    username, cli, path.join(WORKDIR, ".experts-terminal-cli-state"),
  ).replaceAll("/data/home", WORKDIR) });
  await box.files.write({ path: path.join(WORKDIR, ".local/bin/devstudio"), content:
    "#!/usr/bin/env bash\nexec node " + quote(path.join(BRIDGE_DIR, "action.cjs")) + " \"$@\"\n" });
  await box.files.write({ path: TOKEN_FILE, content: token });
  const env = {
    TERMINAL_TOKEN: token,
    TERMINAL_CWD: WORKDIR,
    TERMINAL_PORT: String(BRIDGE_PORT),
    TERMINAL_CLI_RELAUNCH_ENABLED: "1",
    EXPERT_AGENT_PROJECT_ID: projectId,
    EXPERT_AGENT_ACCESS_TOKEN: token,
    EXPERT_AGENT_USAGE_API_BASE_URL: APP_URL,
    EXPERT_AGENT_PROJECT_DIR: WORKDIR,
    EXPERT_AGENT_LEDGER_DIR: path.join(WORKDIR, ".expert-agent/usage"),
    KILO_ENABLE_EXA: "1",
    KILO_WEBSEARCH_PROVIDER: "kilo-exa",
    KILO_EXPERIMENTAL_SCOUT: "1",
    PATH: WORKDIR + "/.local/bin:" + WORKDIR + "/.npm-global/bin:/usr/local/bin:/usr/bin:/bin",
  };
  const envFile = Object.entries(env).map(([key, value]) => "export " + key + "=" + quote(value)).join("\n") + "\n";
  await box.files.write({ path: path.join(BRIDGE_DIR, "bridge.env"), content: envFile });
  await command(box, "chmod 700 " + quote(TOKEN_FILE) + " " + quote(path.join(BRIDGE_DIR, "bridge.env")) +
    " " + quote(path.join(BRIDGE_DIR, "action.cjs")) + " " + quote(path.join(BRIDGE_DIR, "prompt.rc")) +
    " && chmod 755 " + quote(path.join(WORKDIR, ".local/bin/devstudio")));
  const ptyTools = await command(box, "command -v script >/dev/null 2>&1 && command -v stty >/dev/null 2>&1 && echo ready || true");
  if (!ptyTools.trim()) await command(box, "apt-get update -qq && apt-get install -y -qq util-linux", 300_000);
  await command(box, "cd " + quote(BRIDGE_DIR) + " && (node -e 'require(\"ws\")' >/dev/null 2>&1 || npm install --omit=optional --prefer-offline --no-audit --no-fund)", 240_000);
  const health = "node -e " + quote("fetch('http://127.0.0.1:" + BRIDGE_PORT + "/health').then(async r=>{if(!r.ok||(await r.text()).trim()!=='ok')process.exit(1)}).catch(()=>process.exit(1))");
  try { await command(box, health, 10_000); }
  catch {
    await command(box, "cd " + quote(BRIDGE_DIR) + " && (set -a; . ./bridge.env; set +a; nohup node server.cjs > server.log 2>&1 < /dev/null &)", 15_000);
  }
  let healthy = false;
  for (let attempt = 0; attempt < 30; attempt += 1) {
    try { await command(box, health, 10_000); healthy = true; break; }
    catch { await new Promise((resolve) => setTimeout(resolve, 400)); }
  }
  if (!healthy) {
    const logs = await command(box, "tail -n 80 " + quote(path.join(BRIDGE_DIR, "server.log")) + " 2>/dev/null || true", 10_000).catch(() => "");
    throw new Error("Upstash Box terminal bridge failed to start. " + logs.slice(-3000));
  }
  const publicUrl = await box.getPublicURL(BRIDGE_PORT);
  const url = new URL(String(publicUrl?.url ?? publicUrl));
  if (url.protocol !== "https:" || !url.hostname) throw new Error("Upstash returned an invalid public terminal URL.");
  url.protocol = "wss:";
  url.pathname = "/terminal";
  url.search = "";
  url.hash = "";
  return { token, url: url.toString() };
}

async function getOwnedBox(userId: string, projectId: string, boxId?: string) {
  const apiKey = await apiKeyFor(userId);
  const identity = projectIdentity(userId, projectId);
  let box: any = null;
  if (boxId) {
    const listed = await (Box as any).list({ apiKey, label: identity.label });
    const match = asBoxes(listed).find((item) => String(item?.id ?? "") === boxId &&
      (String(item?.name ?? "") === identity.name || (Array.isArray(item?.labels) && item.labels.includes(identity.label))));
    if (!match) throw new Error("This Upstash Box does not belong to the current user and project.");
    box = await (Box as any).get(boxId, { apiKey });
  } else {
    box = await findProjectBox(apiKey, userId, projectId);
  }
  if (!box) throw new Error("The saved Upstash Box for this project could not be found. Launch Agent to create it.");
  await box.cd(WORKDIR);
  return { box, apiKey, identity };
}

export async function startUpstashBoxProjectTerminal(
  userId: string,
  projectId: string,
  sourceFiles: Record<string, string>,
  username: string,
  cli: CliName,
  binaryAssets: AgentProjectBinaryAsset[] = [],
) {
  const apiKey = await apiKeyFor(userId);
  const { box, created } = await getOrCreateProjectBox(apiKey, userId, projectId);
  try {
    await command(box, "mkdir -p " + quote(WORKDIR));
    await syncInitialFiles(box, sourceFiles, binaryAssets);
    await provisionCliConfig(box, WORKDIR);
    await installCli(box, cli);
    const session = await ensureBridge(box, userId, projectId, cli, username);
    // Verify the bridge and action client before returning a connectable session.
    await command(box, "PATH=" + quote(WORKDIR + "/.local/bin:" + WORKDIR + "/.npm-global/bin:/usr/local/bin:/usr/bin:/bin") + " devstudio doctor", 30_000)
      .then((output) => {
        if (!output.includes('"authenticated": true')) throw new Error("Upstash terminal action bridge did not authenticate the project session: " + output.slice(-1200));
      });
    return {
      sandboxName: "upstash:" + String(box.id),
      url: session.url,
      token: session.token,
      toolkitStatus: "skipped" as const,
      cli,
      provider: "upstash" as const,
      accountId: "upstash" as const,
      reused: !created,
    };
  } catch (error) {
    // Keep the Box and its workspace on provisioning failures so a retry can
    // repair/reuse it; do not destroy user code or billable storage automatically.
    throw new Error("Upstash Box Agent startup failed: " + (error instanceof Error ? error.message : String(error)));
  }
}

export async function touchUpstashBoxTerminalSession(userId: string, projectId: string, boxId: string) {
  const { box } = await getOwnedBox(userId, projectId, boxId);
  await resumeBox(box);
  await command(box, "true", 15_000);
  return { ok: true, lastActivityAt: new Date().toISOString() };
}

export async function refreshUpstashBoxTerminalSession(userId: string, projectId: string, boxId: string) {
  const { box } = await getOwnedBox(userId, projectId, boxId);
  await resumeBox(box);
  const token = (await readText(box, TOKEN_FILE))?.trim();
  if (!token) throw new Error("The Upstash Box terminal credential is missing. Launch Agent again to repair the bridge.");
  const health = "node -e " + quote("fetch('http://127.0.0.1:" + BRIDGE_PORT + "/health').then(async r=>{if(!r.ok||(await r.text()).trim()!=='ok')process.exit(1)}).catch(()=>process.exit(1))");
  try { await command(box, health, 10_000); }
  catch {
    const envText = await readText(box, path.join(BRIDGE_DIR, "bridge.env"));
    if (!envText) throw new Error("The Upstash terminal bridge environment is missing. Launch Agent again to repair it.");
    await command(box, "cd " + quote(BRIDGE_DIR) + " && (set -a; . ./bridge.env; set +a; nohup node server.cjs > server.log 2>&1 < /dev/null &)", 15_000);
    let healthy = false;
    for (let attempt = 0; attempt < 20; attempt += 1) {
      try { await command(box, health, 10_000); healthy = true; break; }
      catch { await new Promise((resolve) => setTimeout(resolve, 400)); }
    }
    if (!healthy) throw new Error("The Upstash Box is running, but its terminal bridge could not be restarted.");
  }
  const publicUrl = await box.getPublicURL(BRIDGE_PORT);
  const url = new URL(String(publicUrl?.url ?? publicUrl));
  url.protocol = "wss:";
  url.pathname = "/terminal";
  url.search = "";
  url.hash = "";
  return { sandboxName: "upstash:" + box.id, url: url.toString(), token, provider: "upstash" as const, accountId: "upstash" as const, toolkitStatus: "skipped" as const };
}

export async function stopUpstashBoxTerminalSession(userId: string, projectId: string, boxId: string) {
  const { box } = await getOwnedBox(userId, projectId, boxId);
  await pauseBox(box);
  return { stopped: true, paused: true, persistent: true };
}

export async function deleteUpstashBoxProjectTerminal(userId: string, projectId: string) {
  const apiKey = await apiKeyFor(userId);
  const identity = projectIdentity(userId, projectId);
  const listed = await (Box as any).list({ apiKey, label: identity.label });
  const boxes = asBoxes(listed).filter((item) => String(item?.name ?? "") === identity.name ||
    (Array.isArray(item?.labels) && item.labels.includes(identity.label)));
  const results = [];
  for (const item of boxes) {
    if (!item?.id) continue;
    const box = await (Box as any).get(String(item.id), { apiKey });
    await box.delete();
    results.push(String(item.id));
  }
  return { deleted: results.length, boxIds: results };
}

export async function writeUpstashBoxTerminalFiles(
  userId: string, projectId: string, boxId: string, files: Record<string, string>,
  binaryAssets: AgentProjectBinaryAsset[] = [], deletePaths: string[] = [],
) {
  const { box } = await getOwnedBox(userId, projectId, boxId);
  await resumeBox(box);
  const textEntries = Object.entries(files).filter(([filePath]) => safeRelativePath(filePath));
  const safeAssets = binaryAssets.filter((item) => safeRelativePath(item.filePath));
  for (const [filePath, content] of textEntries) await writeText(box, filePath, content);
  for (const asset of safeAssets) await writeBinary(box, asset.filePath, asset.buffer);
  const safeDeletes = deletePaths.filter(safeRelativePath);
  if (safeDeletes.length) {
    await command(box, "rm -f -- " + safeDeletes.map((filePath) => quote(path.join(WORKDIR, filePath))).join(" "));
  }
  const manifestText = await readText(box, path.join(WORKDIR, META_FILE));
  let manifest: Record<string, string> = {};
  try { manifest = manifestText ? JSON.parse(manifestText) as Record<string, string> : {}; } catch { manifest = {}; }
  for (const [filePath, content] of textEntries) manifest[filePath] = createHash("sha256").update(content).digest("hex");
  for (const asset of safeAssets) manifest[asset.filePath] = createHash("sha256").update(asset.buffer).digest("hex");
  for (const filePath of safeDeletes) delete manifest[filePath];
  await box.files.write({ path: path.join(WORKDIR, META_FILE), content: JSON.stringify(manifest, null, 2) });
  await touchUpstashBoxTerminalSession(userId, projectId, boxId);
  return { ok: true };
}

export async function readUpstashBoxTerminalFiles(userId: string, projectId: string, boxId: string) {
  const { box } = await getOwnedBox(userId, projectId, boxId);
  await resumeBox(box);
  const listing = await command(box,
    "find " + quote(WORKDIR) + " -type f -not -path " + quote(BRIDGE_DIR + "/*") +
    " -not -path '*/node_modules/*' -not -path '*/.git/*' -not -path '*/.next/*' -not -path '*/dist/*' -not -path '*/build/*' -not -name '.experts-terminal-token' -not -name '.experts-agent-files.json' -not -name '.experts-terminal-*' -not -name 'bridge.env' -print",
    60_000);
  const files: Record<string, string> = {};
  const binaryAssets: AgentProjectBinaryAsset[] = [];
  const mimeByExtension: Record<string, string> = {
    png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif",
    svg: "image/svg+xml", ico: "image/x-icon", avif: "image/avif", mp4: "video/mp4", webm: "video/webm",
    mp3: "audio/mpeg", wav: "audio/wav", pdf: "application/pdf", zip: "application/zip",
    woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf", otf: "font/otf", wasm: "application/wasm",
  };
  const binaryExtensions = /^(png|jpe?g|webp|gif|avif|ico|mp4|webm|mov|mp3|wav|ogg|pdf|zip|gz|woff2?|ttf|otf|bin|wasm)$/i;
  for (const absolute of listing.split("\n").map((item) => item.trim()).filter(Boolean)) {
    const relative = absolute.startsWith(WORKDIR + "/") ? absolute.slice(WORKDIR.length + 1) : "";
    if (!safeRelativePath(relative)) continue;
    const extension = relative.split(".").pop()?.toLowerCase() ?? "";
    if (binaryExtensions.test(extension)) {
      const encoded = await command(box, "base64 -w0 " + quote(absolute), 60_000);
      const buffer = Buffer.from(encoded.trim(), "base64");
      binaryAssets.push({ filePath: relative, buffer, mimeType: mimeByExtension[extension] ?? "application/octet-stream", sha256: createHash("sha256").update(buffer).digest("hex") });
    } else {
      const value = await readText(box, absolute);
      if (value !== null) files[relative] = value;
    }
  }
  return { files, binaryAssets };
}

export async function authenticateUpstashBoxTerminalSession(projectId: string, token: string) {
  const db = (await import("@/integrations/supabase/client.server")).supabaseAdmin as any;
  const { data: project, error } = await db.from("agent_projects").select("user_id").eq("id", projectId).maybeSingle();
  if (error || !project?.user_id) return null;
  const userId = String(project.user_id);
  const apiKey = await apiKeyFor(userId).catch(() => "");
  if (!apiKey) return null;
  const box = await findProjectBox(apiKey, userId, projectId).catch(() => null);
  if (!box) return null;
  await resumeBox(box);
  const expected = (await readText(box, TOKEN_FILE))?.trim() ?? "";
  const left = Buffer.from(expected);
  const right = Buffer.from(token);
  if (!left.length || left.length !== right.length || !timingSafeEqual(left, right)) return null;
  return { userId, boxId: String(box.id) };
}

export async function getUpstashBoxPortForwardUrl(userId: string, projectId: string, boxId: string, port: number) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Choose a valid TCP port.");
  const { box } = await getOwnedBox(userId, projectId, boxId);
  await resumeBox(box);
  const publicUrl = await box.getPublicURL(port);
  const url = new URL(String(publicUrl?.url ?? publicUrl));
  if (url.protocol !== "https:" || !url.hostname) throw new Error("Upstash returned an invalid forwarded port URL.");
  return { url: url.toString(), port };
}
