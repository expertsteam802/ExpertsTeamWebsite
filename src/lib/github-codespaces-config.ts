export const DEVSTUDIO_KILO_VSCODE_EXTENSION = "kilocode.Kilo-Code";
export const DEVSTUDIO_KILO_CLI_PACKAGE = "@kilocode/cli";
export const DEVSTUDIO_KILO_SERVER_PORT = 4096;

export function createDevStudioCodespaceDevcontainerConfig(projectId: string, startupScriptPath: string) {
  const bootstrapUrl = "https://expertsteam.us.ci";
  return {
    name: "DevStudio Kilo Runtime",
    image: "mcr.microsoft.com/devcontainers/universal:2",
    features: { "ghcr.io/devcontainers/features/node:1": { version: "22" } },
    containerEnv: {
      DEVSTUDIO_PROJECT_ID: projectId,
      DEVSTUDIO_BOOTSTRAP_URL: bootstrapUrl,
    },
    forwardPorts: [DEVSTUDIO_KILO_SERVER_PORT],
    portsAttributes: {
      [String(DEVSTUDIO_KILO_SERVER_PORT)]: {
        label: "DevStudio Kilo runtime",
        visibility: "private",
        onAutoForward: "silent",
      },
    },
    postCreateCommand: "npm install --global @kilocode/cli && kilo --version",
    postStartCommand: "bash " + startupScriptPath,
    customizations: {
      vscode: { extensions: [DEVSTUDIO_KILO_VSCODE_EXTENSION] },
    },
  };
}

export function createDevStudioCodespaceKiloStartupScript(): string {
  return [
    "#!/usr/bin/env bash",
    "set -euo pipefail",
    'mkdir -p "$HOME/.config/kilo"',
    'if [[ ! -f "$HOME/.config/kilo/kilo.jsonc" ]]; then',
    '  cat > "$HOME/.config/kilo/kilo.jsonc" <<\'KILO_CONFIG\'',
    '{',
    '  "$schema": "https://app.kilo.ai/config.json",',
    '  "model": "kilo-auto/free",',
    '  "small_model": "kilo-auto/free",',
    '  "permission": {',
    '    "read": { "*": "allow", "*.env": "ask", "*.env.*": "ask", "**/.env": "ask", "**/.env.*": "ask" },',
    '    "edit": "allow",',
    '    "grep": { "*": "allow", "*.env": "ask", "*.env.*": "ask", "**/.env": "ask", "**/.env.*": "ask" },',
    '    "bash": {',
    '      "*": "ask",',
    '      "git status *": "allow",',
    '      "git diff *": "allow",',
    '      "git add *": "allow",',
    '      "git commit *": "allow",',
    '      "git push *": "allow",',
    '      "git branch *": "allow",',
    '      "npm run *": "allow",',
    '      "npm install *": "allow",',
    '      "pnpm *": "allow",',
    '      "bun *": "allow",',
    '      "node *": "allow",',
    '      "rm -rf *": "deny"',
    '    },',
    '    "webfetch": "allow",',
    '    "websearch": "allow"',
    '  }',
    '}',
    "KILO_CONFIG",
    "fi",
    'if [[ -z "${GITHUB_TOKEN:-}" || -z "${CODESPACE_NAME:-}" || -z "${DEVSTUDIO_PROJECT_ID:-}" || -z "${DEVSTUDIO_BOOTSTRAP_URL:-}" ]]; then echo "DevStudio Kilo bootstrap environment is incomplete." >&2; exit 1; fi',
    'bootstrap_json="$(curl --silent --show-error --fail --retry 5 --retry-all-errors --retry-delay 2 --retry-max-time 30 --max-time 30 -H "Authorization: Bearer ${GITHUB_TOKEN}" "${DEVSTUDIO_BOOTSTRAP_URL}/api/devstudio/kilo/bootstrap?projectId=${DEVSTUDIO_PROJECT_ID}&codespaceName=${CODESPACE_NAME}")"',
    'export KILO_ENABLE_QUESTION_TOOL=1',
    'export KILO_TELEMETRY_LEVEL=off',
    'export KILO_SERVER_PASSWORD="$(node -e \'let data="";process.stdin.on("data",c=>data+=c).on("end",()=>process.stdout.write(JSON.parse(data).password))\' <<< "$bootstrap_json")"',
    'if [[ -z "$KILO_SERVER_PASSWORD" ]]; then echo "DevStudio did not issue a Kilo runtime credential." >&2; exit 1; fi',
    'if ! curl --silent --fail --user "kilo:${KILO_SERVER_PASSWORD}" http://127.0.0.1:4096/global/health >/dev/null 2>&1; then',
    '  nohup kilo serve --hostname 0.0.0.0 --port 4096 >/tmp/devstudio-kilo-serve.log 2>&1 </dev/null &',
    '  for attempt in $(seq 1 30); do',
    '    if curl --silent --fail --user "kilo:${KILO_SERVER_PASSWORD}" http://127.0.0.1:4096/global/health >/dev/null 2>&1; then exit 0; fi',
    '    sleep 1',
    "  done",
    '  echo "Kilo did not become ready. Check /tmp/devstudio-kilo-serve.log inside the Codespace." >&2',
    "  exit 1",
    "fi",
  ].join("\n") + "\n";
}
