export const DEVSTUDIO_KILO_VSCODE_EXTENSION = "kilocode.Kilo-Code";
export const DEVSTUDIO_KILO_CLI_PACKAGE = "@kilocode/cli";

export function createDevStudioCodespaceDevcontainerConfig() {
  return {
    name: "DevStudio Kilo CLI",
    image: "mcr.microsoft.com/devcontainers/universal:2",
    features: { "ghcr.io/devcontainers/features/node:1": { version: "22" } },
    postCreateCommand:
      "npm install --global @kilocode/cli && echo 'Kilo Code is installed in this Codespace. Open the Kilo Code activity-bar panel to use the official agent UI, or run kilo in the terminal. Sign in with your Kilo account to access real Kilo models.'",
    customizations: {
      vscode: {
        extensions: [DEVSTUDIO_KILO_VSCODE_EXTENSION],
      },
    },
  };
}
