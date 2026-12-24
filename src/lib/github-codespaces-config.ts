export const DEVSTUDIO_KILO_VSCODE_EXTENSION = "kilocode.Kilo-Code";
export const DEVSTUDIO_KILO_CLI_PACKAGE = "@kilocode/cli";
export const DEVSTUDIO_KILO_SERVER_PORT = 4096;

/**
 * The Codespace is the execution host. DevStudio talks to Kilo through the
 * private forwarded port; the user-facing chat stays inside DevStudio.
 */
export function createDevStudioCodespaceDevcontainerConfig() {
  return {
    name: "DevStudio Kilo Runtime",
    image: "mcr.microsoft.com/devcontainers/universal:2",
    features: { "ghcr.io/devcontainers/features/node:1": { version: "22" } },
    forwardPorts: [DEVSTUDIO_KILO_SERVER_PORT],
    portsAttributes: {
      [String(DEVSTUDIO_KILO_SERVER_PORT)]: {
        label: "DevStudio Kilo runtime",
        visibility: "private",
        onAutoForward: "silent",
      },
    },
    postCreateCommand:
      "npm install --global @kilocode/cli && kilo --version",
    postStartCommand:
      "bash -lc 'export KILO_PROVIDER=kilocode KILOCODE_MODEL=kilo-auto/free; if ! curl --silent --fail http://127.0.0.1:4096/global/health >/dev/null 2>&1; then (nohup env KILO_PROVIDER=kilocode KILOCODE_MODEL=kilo-auto/free kilo serve --hostname 0.0.0.0 --port 4096 >/tmp/devstudio-kilo-serve.log 2>&1 </dev/null &); fi'",
    customizations: {
      vscode: {
        extensions: [DEVSTUDIO_KILO_VSCODE_EXTENSION],
      },
    },
  };
}
