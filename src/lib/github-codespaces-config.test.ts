import assert from "node:assert/strict";
import test from "node:test";
import {
  createDevStudioCodespaceDevcontainerConfig,
  DEVSTUDIO_KILO_CLI_PACKAGE,
  DEVSTUDIO_KILO_VSCODE_EXTENSION,
} from "./github-codespaces-config";

test("Codespaces installs the official Kilo Code editor extension", () => {
  const config = createDevStudioCodespaceDevcontainerConfig();
  assert.deepEqual(config.customizations.vscode.extensions, [DEVSTUDIO_KILO_VSCODE_EXTENSION]);
  assert.equal(DEVSTUDIO_KILO_VSCODE_EXTENSION, "kilocode.Kilo-Code");
});

test("Codespaces installs the official Kilo CLI and uses Node 22", () => {
  const config = createDevStudioCodespaceDevcontainerConfig();
  assert.match(config.postCreateCommand, /npm install --global @kilocode\/cli/);
  assert.equal(DEVSTUDIO_KILO_CLI_PACKAGE, "@kilocode/cli");
  assert.equal(config.features["ghcr.io/devcontainers/features/node:1"].version, "22");
});

test("Codespaces config never injects provider credentials or makes Kilo ports public", () => {
  const config = createDevStudioCodespaceDevcontainerConfig();
  const serialized = JSON.stringify(config);
  assert.doesNotMatch(serialized, /api[_-]?key|token|secret/i);
  assert.equal("forwardPorts" in config, false);
});
