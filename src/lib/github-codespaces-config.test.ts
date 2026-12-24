import assert from "node:assert/strict";
import test from "node:test";
import {
  createDevStudioCodespaceDevcontainerConfig,
  createDevStudioCodespaceExpertAgentStartupScript,
  DEVSTUDIO_EXPERT_AGENT_SERVER_PORT,
  DEVSTUDIO_CODESPACES_TERMINAL_PORT,
} from "./github-codespaces-config";

const projectId = "12345678-1234-4234-8234-123456789abc";
const startupScript = ".devcontainer/codespaces-12345678/start-expert-agent.sh";

test("Codespaces uses a headless Expert Agent runtime and does not install a web IDE", () => {
  const config = createDevStudioCodespaceDevcontainerConfig(projectId, startupScript);
  assert.equal(config.name, "DevStudio Headless Expert Agent Runtime");
  assert.equal(config.postStartCommand, "bash " + startupScript);
  assert.equal(config.containerEnv.DEVSTUDIO_PROJECT_ID, projectId);
  assert.equal(config.containerEnv.DEVSTUDIO_BOOTSTRAP_URL, "https://expertsteam.us.ci");
  assert.equal("customizations" in config, false);
});

test("Expert Agent API stays private and terminal bridge is authenticated", () => {
  const config = createDevStudioCodespaceDevcontainerConfig(projectId, startupScript);
  assert.deepEqual(config.forwardPorts, [DEVSTUDIO_EXPERT_AGENT_SERVER_PORT, DEVSTUDIO_CODESPACES_TERMINAL_PORT]);
  assert.equal(DEVSTUDIO_EXPERT_AGENT_SERVER_PORT, 4096);
  assert.equal(DEVSTUDIO_CODESPACES_TERMINAL_PORT, 4175);
  assert.equal(config.portsAttributes["4096"]?.visibility, "private");
  assert.equal(config.portsAttributes["4175"]?.visibility, "public");
  assert.equal(config.portsAttributes["4096"]?.onAutoForward, "silent");
  assert.equal(config.portsAttributes["4175"]?.onAutoForward, "silent");
});

test("startup downloads the user's Expert Agent OpenCode fork and verifies its release digest", () => {
  const script = createDevStudioCodespaceExpertAgentStartupScript("ExpertsTeamWebsite", startupScript);
  assert.match(script, /api\.github\.com\/repos\/expertsteam802\/Expert-Agent\/releases\/latest/);
  assert.match(script, /expert-agent-opencode-linux-x64\.tar\.gz/);
  assert.match(script, /sha256sum --check/);
  assert.match(script, /OPENCODE_SERVER_PASSWORD/);
  assert.match(script, /expert-agent-server\.log/);
  assert.match(script, /serve --hostname 0\.0\.0\.0 --port 4096/);
  assert.match(script, /--server http:\/\/127\.0\.0\.1:4096/);
  assert.match(script, /api\/devstudio\/codespaces\/bootstrap/);
  assert.doesNotMatch(script, /@kilocode|kilo serve|kilocode\.Kilo-Code|vscode\.extensions/i);
});

test("startup creates the existing DevStudio terminal bridge and authenticates it", () => {
  const script = createDevStudioCodespaceExpertAgentStartupScript("ExpertsTeamWebsite", startupScript);
  assert.match(script, /TERMINAL_TOKEN/);
  assert.match(script, /EXPERT_AGENT_ACTION_TOKEN/);
  assert.ok(script.includes(".experts-terminal-bridge/action.cjs"));
  assert.ok(script.includes("LOCAL_BIN/devstudio"));
  assert.ok(script.includes("EXPERT_AGENT_ACCESS_TOKEN"));
  assert.ok(script.includes("TERMINAL_GIT_SYNC_ENABLED=1"));
  assert.ok(script.includes('request.url === "/sync"'));
  assert.ok(script.includes("pull --ff-only"));
  assert.match(script, /TERMINAL_PORT=4175/);
  assert.match(script, /TERMINAL_CWD="\$WORKDIR"/);
  assert.match(script, /TERMINAL_CLI_RELAUNCH_ENABLED=1/);
  assert.ok(script.includes("node_modules/ws"));
  assert.ok(script.includes("127.0.0.1:4096/api/info"));
  assert.ok(!script.includes("/global/health"));
  assert.ok(script.includes("127.0.0.1:4175/health"));
  assert.ok(script.includes("request.headers.origin !== \"https://expertsteam.us.ci\""));
  assert.ok(script.includes("delete shellEnv.TERMINAL_TOKEN"));
  assert.ok(script.includes("delete shellEnv.OPENCODE_SERVER_PASSWORD"));
  assert.ok(script.includes("&ready=1"));
  assert.match(script, /DevStudio headless Expert Agent runtime is ready/);
});

test("repository names are validated before becoming Codespaces work paths", () => {
  assert.throws(() => createDevStudioCodespaceExpertAgentStartupScript("../bad", startupScript), /repository name is invalid/i);
});
