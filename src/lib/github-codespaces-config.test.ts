import assert from "node:assert/strict";
import test from "node:test";
import {
  createDevStudioCodespaceDevcontainerConfig,
  createDevStudioCodespaceKiloStartupScript,
  DEVSTUDIO_KILO_CLI_PACKAGE,
  DEVSTUDIO_KILO_SERVER_PORT,
  DEVSTUDIO_KILO_VSCODE_EXTENSION,
} from "./github-codespaces-config";

const projectId = "12345678-1234-4234-8234-123456789abc";
const startupScript = ".devcontainer/codespaces-12345678/start-kilo.sh";

test("Codespaces installs the official Kilo Code editor extension", () => {
  const config = createDevStudioCodespaceDevcontainerConfig(projectId, startupScript);
  assert.deepEqual(config.customizations.vscode.extensions, [DEVSTUDIO_KILO_VSCODE_EXTENSION]);
  assert.equal(DEVSTUDIO_KILO_VSCODE_EXTENSION, "kilocode.Kilo-Code");
});

test("Codespaces installs the official Kilo CLI and starts the authenticated headless API", () => {
  const config = createDevStudioCodespaceDevcontainerConfig(projectId, startupScript);
  assert.match(config.postCreateCommand, /npm install --global @kilocode\/cli/);
  assert.match(config.postCreateCommand, /kilo --version/);
  assert.equal(config.postStartCommand, "bash " + startupScript);
  assert.equal(DEVSTUDIO_KILO_CLI_PACKAGE, "@kilocode/cli");
  assert.equal(config.features["ghcr.io/devcontainers/features/node:1"].version, "22");
  assert.equal(DEVSTUDIO_KILO_SERVER_PORT, 4096);
  assert.equal(config.containerEnv.DEVSTUDIO_PROJECT_ID, projectId);
  assert.equal(config.containerEnv.DEVSTUDIO_BOOTSTRAP_URL, "https://expertsteam.us.ci");
});

test("Kilo API port is forwarded privately for the DevStudio server proxy", () => {
  const config = createDevStudioCodespaceDevcontainerConfig(projectId, startupScript);
  assert.deepEqual(config.forwardPorts, [4096]);
  assert.equal(config.portsAttributes["4096"]?.visibility, "private");
  assert.equal(config.portsAttributes["4096"]?.onAutoForward, "silent");
});

test("startup script fetches a per-Codespace password and starts Kilo with Basic auth", () => {
  const script = createDevStudioCodespaceKiloStartupScript();
  assert.match(script, /GITHUB_TOKEN/);
  assert.match(script, /DEVSTUDIO_BOOTSTRAP_URL/);
  assert.match(script, /KILO_SERVER_PASSWORD/);
  assert.match(script, /KILO_ENABLE_QUESTION_TOOL=1/);
  assert.match(script, /KILO_TELEMETRY_LEVEL=off/);
  assert.match(script, /--retry 5 --retry-all-errors/);
  assert.match(script, /"\*\.env": "ask"/);
  assert.match(script, /"websearch": "allow"/);
  assert.match(script, /kilo serve --hostname 0\.0\.0\.0 --port 4096/);
  assert.match(script, /--user "kilo:/);
  assert.match(script, /"model": "kilo-auto\/free"/);
  assert.match(script, /"small_model": "kilo-auto\/free"/);
  assert.match(script, /"git push \*": "allow"/);
  assert.match(script, /"rm -rf \*": "deny"/);
  assert.doesNotMatch(script, /echo .*GITHUB_TOKEN|echo .*KILO_SERVER_PASSWORD/);
});

test("Codespaces config contains no runtime credentials and never exposes Kilo publicly", () => {
  const config = createDevStudioCodespaceDevcontainerConfig(projectId, startupScript);
  const serialized = JSON.stringify(config);
  assert.doesNotMatch(serialized, /api[_-]?key|password|secret|gh[pousr]_/i);
  assert.equal(config.portsAttributes["4096"]?.visibility, "private");
});
