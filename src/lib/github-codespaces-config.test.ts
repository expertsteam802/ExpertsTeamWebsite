import assert from "node:assert/strict";
import test from "node:test";
import {
  createDevStudioCodespaceDevcontainerConfig,
  DEVSTUDIO_KILO_CLI_PACKAGE,
  DEVSTUDIO_KILO_SERVER_PORT,
  DEVSTUDIO_KILO_VSCODE_EXTENSION,
} from "./github-codespaces-config";

test("Codespaces installs the official Kilo Code editor extension", () => {
  const config = createDevStudioCodespaceDevcontainerConfig();
  assert.deepEqual(config.customizations.vscode.extensions, [DEVSTUDIO_KILO_VSCODE_EXTENSION]);
  assert.equal(DEVSTUDIO_KILO_VSCODE_EXTENSION, "kilocode.Kilo-Code");
});

test("Codespaces installs the official Kilo CLI and starts its headless API", () => {
  const config = createDevStudioCodespaceDevcontainerConfig();
  assert.match(config.postCreateCommand, /npm install --global @kilocode\/cli/);
  assert.match(config.postCreateCommand, /kilo --version/);
  assert.match(config.postStartCommand, /kilo serve --hostname 0\.0\.0\.0 --port 4096/);
  assert.equal(DEVSTUDIO_KILO_CLI_PACKAGE, "@kilocode/cli");
  assert.equal(config.features["ghcr.io/devcontainers/features/node:1"].version, "22");
  assert.equal(DEVSTUDIO_KILO_SERVER_PORT, 4096);
});

test("Kilo API port is forwarded privately for the DevStudio server proxy", () => {
  const config = createDevStudioCodespaceDevcontainerConfig();
  assert.deepEqual(config.forwardPorts, [4096]);
  assert.equal(config.portsAttributes["4096"].visibility, "private");
  assert.equal(config.portsAttributes["4096"].onAutoForward, "silent");
});

test("Codespaces config never injects provider credentials or exposes Kilo publicly", () => {
  const config = createDevStudioCodespaceDevcontainerConfig();
  const serialized = JSON.stringify(config);
  assert.doesNotMatch(serialized, /api[_-]?key|token|secret/i);
  assert.equal(config.portsAttributes["4096"].visibility, "private");
});
