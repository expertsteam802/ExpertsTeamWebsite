import { cliPrompt, terminalActionClientSource, terminalBridgeSource } from "@/lib/daytona-terminal.server";

export const DEVSTUDIO_EXPERT_AGENT_SERVER_PORT = 4096;
/** @deprecated Retained for legacy Kilo Codespaces routes while existing sessions are upgraded. */
export const DEVSTUDIO_KILO_SERVER_PORT = DEVSTUDIO_EXPERT_AGENT_SERVER_PORT;
export const DEVSTUDIO_CODESPACES_TERMINAL_PORT = 4175;

export function createDevStudioCodespaceDevcontainerConfig(
  projectId: string,
  startupScriptPath: string,
) {
  return {
    name: "DevStudio Headless Expert Agent Runtime",
    image: "mcr.microsoft.com/devcontainers/universal:2",
    remoteUser: "vscode",
    features: { "ghcr.io/devcontainers/features/node:1": { version: "22" } },
    containerEnv: {
      DEVSTUDIO_PROJECT_ID: projectId,
      DEVSTUDIO_BOOTSTRAP_URL: "https://expertsteam.us.ci",
    },
    forwardPorts: [DEVSTUDIO_EXPERT_AGENT_SERVER_PORT, DEVSTUDIO_CODESPACES_TERMINAL_PORT],
    portsAttributes: {
      [String(DEVSTUDIO_EXPERT_AGENT_SERVER_PORT)]: {
        label: "DevStudio private Expert Agent API",
        visibility: "private",
        onAutoForward: "silent",
      },
      [String(DEVSTUDIO_CODESPACES_TERMINAL_PORT)]: {
        label: "Authenticated DevStudio terminal",
        visibility: "public",
        onAutoForward: "silent",
      },
    },
    postCreateCommand: "command -v curl && command -v tar && command -v script && command -v stty",
    postStartCommand: "bash " + startupScriptPath,
  };
}

export function createDevStudioCodespaceExpertAgentStartupScript(
  repositoryName: string,
  startupScriptPath: string,
): string {
  if (!/^[a-zA-Z0-9._-]{1,100}$/.test(repositoryName)) {
    throw new Error("The linked GitHub repository name is invalid.");
  }
  const workdir = "/workspaces/" + repositoryName;
  const bridgeDir = "/tmp/devstudio-terminal-bridge";
  const prompt = cliPrompt("ExpertsTeam", "opencode", workdir + "/.experts-terminal-cli-state");
  const actionBridge = terminalActionClientSource();
  const bridge = terminalBridgeSource(workdir, bridgeDir).replace(
    '  if (new URL(request.url, "http://localhost").pathname !== "/terminal") { socket.destroy(); return; }',
    '  if (request.headers.origin !== "https://expertsteam.us.ci" || new URL(request.url, "http://localhost").pathname !== "/terminal") { socket.destroy(); return; }',
  );
  return [
    "#!/usr/bin/env bash",
    "set -euo pipefail",
    'WORKDIR="' + workdir + '"',
    'BRIDGE_DIR="' + bridgeDir + '"',
    'INSTALL_DIR="$HOME/.local/share/expert-agent/opencode"',
    'LOCAL_BIN="$HOME/.local/bin"',
    'mkdir -p "$INSTALL_DIR" "$LOCAL_BIN" "$BRIDGE_DIR"',
    '# Prefer the Codespaces-provided GitHub CLI session when GITHUB_TOKEN is not exported.',
    'if [[ -z "${GITHUB_TOKEN:-}" ]] && command -v gh >/dev/null 2>&1; then GITHUB_TOKEN="$(gh auth token 2>/dev/null || true)"; fi',
    'export GITHUB_TOKEN',
    'if [[ -z "${GITHUB_TOKEN:-}" || -z "${CODESPACE_NAME:-}" || -z "${DEVSTUDIO_PROJECT_ID:-}" || -z "${DEVSTUDIO_BOOTSTRAP_URL:-}" ]]; then echo "DevStudio Expert Agent bootstrap environment is incomplete." >&2; exit 1; fi',
    'bootstrap_json="$(curl --silent --show-error --fail --retry 5 --retry-all-errors --retry-delay 2 --retry-max-time 30 --max-time 30 -H "Authorization: Bearer ${GITHUB_TOKEN}" "${DEVSTUDIO_BOOTSTRAP_URL}/api/devstudio/codespaces/bootstrap?projectId=${DEVSTUDIO_PROJECT_ID}&codespaceName=${CODESPACE_NAME}")"',
    'export OPENCODE_SERVER_PASSWORD="$(node -e \'let data="";process.stdin.on("data",c=>data+=c).on("end",()=>process.stdout.write(JSON.parse(data).password))\' <<< "$bootstrap_json")"',
    'export TERMINAL_TOKEN="$(node -e \'let data="";process.stdin.on("data",c=>data+=c).on("end",()=>process.stdout.write(JSON.parse(data).terminalToken))\' <<< "$bootstrap_json")"',
    'export EXPERT_AGENT_ACTION_TOKEN="$(node -e \'let data="";process.stdin.on("data",c=>data+=c).on("end",()=>process.stdout.write(JSON.parse(data).actionToken))\' <<< "$bootstrap_json")"',
    'if [[ -z "$OPENCODE_SERVER_PASSWORD" || -z "$TERMINAL_TOKEN" || -z "$EXPERT_AGENT_ACTION_TOKEN" ]]; then echo "DevStudio did not issue complete private runtime credentials." >&2; exit 1; fi',
    'if [[ ! -f "$INSTALL_DIR/.release-installed" ]]; then',
    '  release_json="$(curl --silent --show-error --fail --retry 4 --retry-all-errors --retry-delay 2 --max-time 30 -H "Accept: application/vnd.github+json" -H "X-GitHub-Api-Version: 2022-11-28" https://api.github.com/repos/expertsteam802/Expert-Agent/releases/latest)"',
    '  mapfile -t asset_meta < <(RELEASE_JSON="$release_json" node -e \'const r=JSON.parse(process.env.RELEASE_JSON||"{}");const a=(r.assets||[]).find(x=>x.name==="expert-agent-opencode-linux-x64.tar.gz");if(!a||!/^sha256:[a-f0-9]{64}$/i.test(a.digest||"")||!Number.isSafeInteger(a.size)||a.size<1||a.size>200*1024*1024||!/^https:\\/\\/github\\.com\\/expertsteam802\\/Expert-Agent\\/releases\\/download\\//.test(a.browser_download_url||""))process.exit(2);console.log(a.browser_download_url);console.log(a.digest.slice(7).toLowerCase());console.log(a.size)\')',
    '  if [[ "${#asset_meta[@]}" -ne 3 ]]; then echo "The latest Expert Agent release is missing a trusted Linux x64 binary and SHA-256 digest." >&2; exit 1; fi',
    '  archive="$HOME/.cache/expert-agent-opencode-linux-x64.tar.gz"',
    '  mkdir -p "$(dirname "$archive")"',
    '  curl --silent --show-error --fail --location --retry 5 --retry-all-errors --retry-delay 2 --max-time 180 "${asset_meta[0]}" -o "$archive"',
    '  [[ "$(stat -c %s "$archive")" == "${asset_meta[2]}" ]] || { echo "Expert Agent release size verification failed." >&2; exit 1; }',
    '  echo "${asset_meta[1]}  $archive" | sha256sum --check --status || { echo "Expert Agent release checksum verification failed." >&2; exit 1; }',
    '  tar -xzf "$archive" -C "$INSTALL_DIR"',
    '  touch "$INSTALL_DIR/.release-installed"',
    'fi',
    'OPENCODE_BIN="$(find "$INSTALL_DIR" -type f -name opencode -perm /111 -print -quit)"',
    'if [[ -z "$OPENCODE_BIN" ]]; then echo "The Expert Agent release does not contain its Linux executable." >&2; exit 1; fi',
    '"$OPENCODE_BIN" --version | grep -qi expert-agent || { echo "The downloaded executable is not the branded Expert Agent build." >&2; exit 1; }',
    'cat > "$LOCAL_BIN/opencode" <<EOF',
    '#!/usr/bin/env bash',
    'if [[ -d "' + workdir + '/.git" ]] && [[ -z "\\$(git -C "' + workdir + '" status --porcelain --untracked-files=all -- . ":!.experts-terminal-cli-state" ":!.experts-terminal-tty*" ":!.experts-terminal-session.md" ":!.experts-terminal-bridge/**" ":!.expert-agent/**" ":!.kilo/**" ":!.opencode/**")" ]]; then git -C "' + workdir + '" pull --ff-only --quiet >/dev/null 2>&1 || true; fi',
    'exec env OPENCODE_PASSWORD="\\$(cat "$HOME/.config/expert-agent/server-password")" "$OPENCODE_BIN" --server http://127.0.0.1:4096 "\\$@"',
    'EOF',
    'chmod 700 "$LOCAL_BIN/opencode"',
    'ln -sfn "$OPENCODE_BIN" "$LOCAL_BIN/expert-agent"',
    'export PATH="$LOCAL_BIN:$PATH"',
    'if ! curl --silent --fail --user "opencode:${OPENCODE_SERVER_PASSWORD}" http://127.0.0.1:4096/api/info >/dev/null 2>&1; then',
    '  OPENCODE_SERVER_PASSWORD="$OPENCODE_SERVER_PASSWORD" nohup "$OPENCODE_BIN" serve --hostname 0.0.0.0 --port 4096 --cors https://expertsteam.us.ci >"$HOME/.expert-agent-server.log" 2>&1 </dev/null &',
    '  ready=0',
    '  for attempt in $(seq 1 60); do',
    '    if curl --silent --fail --user "opencode:${OPENCODE_SERVER_PASSWORD}" http://127.0.0.1:4096/api/info >/dev/null 2>&1; then ready=1; break; fi',
    '    sleep 1',
    '  done',
    '  if [[ "$ready" != "1" ]]; then echo "Expert Agent server did not become ready. Check ~/.expert-agent-server.log in this Codespace." >&2; exit 1; fi',
    'fi',
    '  mkdir -p "$HOME/.config/expert-agent"',
    '  printf "%s" "$OPENCODE_SERVER_PASSWORD" > "$HOME/.config/expert-agent/server-password"',
    '  chmod 600 "$HOME/.config/expert-agent/server-password"',
    '  printf "%s" "$EXPERT_AGENT_ACTION_TOKEN" > "$HOME/.config/expert-agent/action-token"',
    '  chmod 600 "$HOME/.config/expert-agent/action-token"',
    'unset OPENCODE_SERVER_PASSWORD EXPERT_AGENT_ACTION_TOKEN',
    'cat > "$BRIDGE_DIR/server.cjs" <<\'DEVSTUDIO_TERMINAL_BRIDGE\'',
    bridge.trimEnd(),
    "DEVSTUDIO_TERMINAL_BRIDGE",
    'cat > "$BRIDGE_DIR/prompt.rc" <<\'DEVSTUDIO_TERMINAL_PROMPT\'',
    prompt.trimEnd(),
    "DEVSTUDIO_TERMINAL_PROMPT",
    'mkdir -p "$HOME/.experts-terminal-bridge"',
    'cat > "$HOME/.experts-terminal-bridge/action.cjs" <<\'DEVSTUDIO_ACTION_BRIDGE\'',
    actionBridge.trimEnd(),
    'DEVSTUDIO_ACTION_BRIDGE',
    'cat > "$LOCAL_BIN/devstudio" <<\'DEVSTUDIO_ACTION_WRAPPER\'',
    '#!/usr/bin/env bash',
    'set -euo pipefail',
    'export EXPERT_AGENT_PROJECT_ID="${DEVSTUDIO_PROJECT_ID:?}"',
    'export EXPERT_AGENT_ACCESS_TOKEN="$(cat "$HOME/.config/expert-agent/action-token")"',
    'export EXPERT_AGENT_USAGE_API_BASE_URL="https://expertsteam.us.ci"',
    'export EXPERT_AGENT_SESSION_ID="${CODESPACE_NAME:?}"',
    'export EXPERT_AGENT_PROJECT_DIR="${TERMINAL_CWD:-$PWD}"',
    'export EXPERT_AGENT_LEDGER_DIR="$EXPERT_AGENT_PROJECT_DIR/.expert-agent/usage"',
    'if [[ "${1:-}" == "vercel" && "${2:-}" == "deploy" ]]; then',
    '  git -C "$EXPERT_AGENT_PROJECT_DIR" add -A -- . ":!.env" ":!.env.*" ":!**/.env" ":!**/.env.*" ":!**/.expert-agent/usage/**" ":!.experts-terminal-cli-state" ":!.experts-terminal-tty*" ":!.experts-terminal-session.md" ":!.experts-terminal-bridge/**" ":!**/.kilo/**" ":!**/.opencode/**"',
    '  if ! git -C "$EXPERT_AGENT_PROJECT_DIR" diff --cached --quiet; then git -C "$EXPERT_AGENT_PROJECT_DIR" commit -m "Deploy from DevStudio"; fi',
    '  git -C "$EXPERT_AGENT_PROJECT_DIR" push origin HEAD',
    'fi',
    'exec node "$HOME/.experts-terminal-bridge/action.cjs" "$@"',
    'DEVSTUDIO_ACTION_WRAPPER',
    'chmod 700 "$HOME/.experts-terminal-bridge/action.cjs" "$LOCAL_BIN/devstudio"',
    'if [[ ! -d "$BRIDGE_DIR/node_modules/ws" ]]; then npm install --prefix "$BRIDGE_DIR" --no-audit --no-fund ws; fi',
    'if ! curl --silent --fail http://127.0.0.1:4175/health >/dev/null 2>&1; then',
    '  NODE_PATH="$BRIDGE_DIR/node_modules" TERMINAL_TOKEN="$TERMINAL_TOKEN" TERMINAL_PORT=4175 TERMINAL_CWD="$WORKDIR" TERMINAL_CLI_RELAUNCH_ENABLED=1 TERMINAL_GIT_SYNC_ENABLED=1 nohup node "$BRIDGE_DIR/server.cjs" >"$BRIDGE_DIR/server.log" 2>&1 </dev/null &',
    '  ready=0',
    '  for attempt in $(seq 1 40); do if curl --silent --fail http://127.0.0.1:4175/health >/dev/null 2>&1; then ready=1; break; fi; sleep 1; done',
    '  if [[ "$ready" != "1" ]]; then echo "The DevStudio terminal bridge did not become ready. Check $BRIDGE_DIR/server.log." >&2; exit 1; fi',
    'fi',
    'curl --silent --show-error --fail --retry 5 --retry-all-errors --retry-delay 2 --retry-max-time 30 --max-time 30 -H "Authorization: Bearer ${GITHUB_TOKEN}" "${DEVSTUDIO_BOOTSTRAP_URL}/api/devstudio/codespaces/bootstrap?projectId=${DEVSTUDIO_PROJECT_ID}&codespaceName=${CODESPACE_NAME}&ready=1" >/dev/null',
    'echo "DevStudio headless Expert Agent runtime is ready."',
  ].join("\n") + "\n";
}
