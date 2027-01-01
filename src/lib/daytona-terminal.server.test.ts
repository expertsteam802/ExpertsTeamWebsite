import assert from "node:assert/strict";
import { isInternalRuntimeProjectPath, isSensitiveProjectPath } from "./agent-project-paths";
import test from "node:test";
import { Script } from "node:vm";
import { spawnSync } from "node:child_process";
import { DAYTONA_FREE_TERMINAL_MIN_MEMORY_BYTES, DAYTONA_FREE_TERMINAL_RESOURCES, DAYTONA_TERMINAL_SESSION_TTL_MINUTES, terminalBridgeSource, terminalActionClientSource, terminalBridgeEnvironment, packageInstallEnvironment, packageManagerCredentialPaths, daytonaTerminalSandboxName, isDaytonaProjectTerminalSandboxName, mergeOpenCodeV1Permissions, mergeOpenCodeV1TuiConfig, mergeOpenCodeV2CliConfig, opencodeInstallAllowScriptsFlag, opencodeNpmInstallFlags, cliPrompt, cliLaunchCommand, kiloCliPermissions, buildExpertsCliInstructions } from "./daytona-terminal.server";

test("credential files are excluded from coding-agent workspaces but safe env examples remain", () => {
  for (const filePath of [".env", ".env.local", "apps/web/.env.production", ".npmrc", ".netrc", ".yarnrc.yml", ".pnpmrc", "credentials.json", "service-account-key.json", "certs/private.pem", "keys/app.key"]) {
    assert.equal(isSensitiveProjectPath(filePath), true, filePath);
  }
  for (const filePath of [".env.example", ".env.sample", ".env.template", "src/App.tsx", "package.json"]) {
    assert.equal(isSensitiveProjectPath(filePath), false, filePath);
  }
});

test("internal runtime and SSH directories are excluded from project sync", () => {
  for (const filePath of [".git/config", ".ssh/config", ".kilo/settings.json", ".kilocode/state.json", ".expert-agent/usage/ledger.jsonl", ".github/.experts-manifest.json", "node_modules/pkg/index.js"]) {
    assert.equal(isInternalRuntimeProjectPath(filePath), true, filePath);
  }
  for (const filePath of ["src/App.tsx", ".devcontainer/devcontainer.json", ".github/workflows/deploy.yml"]) {
    assert.equal(isInternalRuntimeProjectPath(filePath), false, filePath);
  }
});

test("Daytona terminal uses its documented free default and a hard session TTL", () => {
  assert.deepEqual(DAYTONA_FREE_TERMINAL_RESOURCES, { cpu: 1, memory: 1 });
  assert.equal(DAYTONA_FREE_TERMINAL_MIN_MEMORY_BYTES, 1024 * 1024 * 1024);
  assert.equal(DAYTONA_TERMINAL_SESSION_TTL_MINUTES, 12 * 60);
});

test("package-manager credential files are removed before app code runs", () => {
  assert.deepEqual(
    packageManagerCredentialPaths({
      ".npmrc": "//registry.npmjs.org/:_authToken=secret",
      "apps/web/.yarnrc.yml": "npmAuthToken: secret",
      ".netrc": "machine registry",
      ".env": "DATABASE_URL=private",
      "src/App.tsx": "export default function App() {}",
    }),
    [".npmrc", "apps/web/.yarnrc.yml", ".netrc"],
  );
});

test("package installation receives only explicitly scoped registry credentials", () => {
  assert.deepEqual(
    packageInstallEnvironment({
      NPM_TOKEN: "registry-token",
      NODE_AUTH_TOKEN: "node-registry-token",
      DATABASE_URL: "private-database-url",
      SUPABASE_SERVICE_ROLE_KEY: "service-role-secret",
      STRIPE_SECRET_KEY: "payment-secret",
    }),
    {
      NPM_TOKEN: "registry-token",
      NODE_AUTH_TOKEN: "node-registry-token",
    },
  );
});

test("terminal CLI environment never inherits project runtime secrets", () => {
  const environment = terminalBridgeEnvironment("terminal-token", "/workspace", "/home/user/.npm-global/bin");
  assert.deepEqual(environment, {
    TERMINAL_TOKEN: "terminal-token",
    TERMINAL_CWD: "/workspace",
    TERMINAL_PORT: "4175",
    TERMINAL_CLI_RELAUNCH_ENABLED: "1",
    KILO_ENABLE_EXA: "1",
    KILO_WEBSEARCH_PROVIDER: "kilo-exa",
    KILO_EXPERIMENTAL_SCOUT: "1",
    PATH: "/home/user/.npm-global/bin",
  });
  assert.equal("DATABASE_URL" in environment, false);
  assert.equal("SUPABASE_SERVICE_ROLE_KEY" in environment, false);
});

test("PTY bridge normalizes Kitty Enter sequences before writing to the shell PTY", () => {
  const source = terminalBridgeSource("/workspace", "/workspace/.experts-terminal-bridge");
  assert.ok(source.includes("57414(?:;[0-9:]+)?u"));
  assert.ok(source.includes("13(?:;[0-9:]+)?u"));
  assert.ok(source.includes("String.fromCharCode(10)"));
  assert.match(source, /activeShell\.stdin\.write\(value\)/);
});

test("PTY bridge transports terminal output as unmodified binary WebSocket frames", () => {
  const source = terminalBridgeSource("/workspace", "/workspace/.experts-terminal-bridge");
  assert.match(source, /activeClient\.send\(payload, \{ binary: true, compress: false \}\)/);
  assert.match(source, /TERM: "xterm-256color"/);
  assert.match(source, /COLORTERM: "truecolor"/);
  assert.match(source, /FORCE_COLOR: "3"/);
  assert.match(source, /CLICOLOR_FORCE: "1"/);
  assert.match(source, /delete shellEnv\.NO_COLOR/);
});

test("PTY bridge reports shell exit signals and cgroup OOM evidence", () => {
  const source = terminalBridgeSource("/workspace", "/workspace/.experts-terminal-bridge");
  assert.match(source, /--return/);
  assert.match(source, /memory\.events/);
  assert.match(source, /memory\.current/);
  assert.match(source, /Possible sandbox memory kill/);
});


test("PTY bridge coalesces rapid resize events and acknowledges applied PTY dimensions", () => {
  const source = terminalBridgeSource("/workspace", "/workspace/.experts-terminal-bridge");
  assert.match(source, /pendingResize = \{ cols, rows \}/);
  assert.match(source, /resizeRevision/);
  assert.match(source, /type: "resize-ack"/);
  assert.match(source, /spawn\("stty", \["-F", ttyPath, "rows"/);
  assert.match(source, /attempt < 40/);
  assert.doesNotMatch(source, /spawn\("pkill"/);
});



test("OpenCode V1 writes Enter bindings to the documented global tui.json schema", () => {
  const config = mergeOpenCodeV1TuiConfig(JSON.stringify({
    keybinds: { input_submit: "ctrl+enter", messages_half_page_up: "ctrl+u" },
  }));
  assert.deepEqual(config?.keybinds, {
    input_submit: "ctrl+enter,return,enter,kpenter",
    input_newline: "shift+return,ctrl+return,alt+return,ctrl+j",
    messages_half_page_up: "ctrl+u",
  });
  assert.equal(config?.$schema, "https://opencode.ai/tui.json");
  assert.equal(config?.theme, "devstudio-blue");
});

test("OpenCode V2 writes Enter bindings to the global cli.json schema", () => {
  const config = mergeOpenCodeV2CliConfig(JSON.stringify({
    keybinds: { "input.submit": "ctrl+enter", "input.newline": "ctrl+j" },
  }));
  assert.deepEqual(config?.keybinds, {
    "input.submit": "ctrl+enter,return,enter,kpenter",
    "input.newline": "ctrl+j",
  });
  assert.equal(config?.$schema, "https://opencode.ai/v2/cli.json");
  assert.deepEqual(config?.theme, { name: "devstudio-blue", mode: "dark" });
});

test("DevStudio terminal action client sends complete migrations in one transactional request", () => {
  const source = terminalActionClientSource();
  assert.doesNotThrow(() => new Script(source));
  assert.match(source, /EXPERT_AGENT_ACCESS_TOKEN/);
  assert.match(source, /api\/devstudio\/terminal\/actions/);
  assert.match(source, /supabase\.sql\.write/);
  assert.match(source, /supabase.*migrate/);
  assert.match(source, /splitSqlStatements/);
  assert.match(source, /sendAction\(baseUrl, projectId, token, "supabase\.migrations\.apply", sql, migrationName\)/);
  assert.match(source, /migrationRequests: 1/);
  assert.match(source, /createHash\("sha256"\)/);
  assert.match(source, /realpathSync\(process\.cwd\(\)\)/);
  assert.match(source, /Migration files must be inside the current project workspace/);
  assert.doesNotMatch(source, /completedStatements|failedStatement|Execution stopped immediately/);
  assert.match(source, /schemaReadbackVerified/);
  assert.match(source, /vercel\.deploy/);
  assert.doesNotMatch(source, /SUPABASE_SERVICE_ROLE_KEY|DATABASE_URL/);
});

test("generated PTY bridge is valid JavaScript", () => {
  const source = terminalBridgeSource("/workspace", "/workspace/.experts-terminal-bridge");
  assert.doesNotThrow(() => new Script(source));
});

test("OpenCode npm install allows the native binary postinstall on npm 12+", () => {
  assert.equal(opencodeInstallAllowScriptsFlag("12.0.0"), "--allow-scripts=@opencode/cli");
  assert.equal(opencodeInstallAllowScriptsFlag("12.2.1"), "--allow-scripts=@opencode/cli");
  assert.equal(opencodeInstallAllowScriptsFlag("11.6.2"), "");
  assert.equal(opencodeInstallAllowScriptsFlag("10.9.0"), "");
});

test("OpenCode npm install avoids force so npm filters native optional dependencies", () => {
  assert.equal(opencodeNpmInstallFlags("12.2.1"), "--no-audit --no-fund --allow-scripts=@opencode/cli");
  assert.equal(opencodeNpmInstallFlags("11.9.0"), "--no-audit --no-fund");
  assert.doesNotMatch(opencodeNpmInstallFlags("12.2.1"), /--force/);
});


test("Kilo CLI receives unrestricted tool permissions and web search for every provider", () => {
  const config = kiloCliPermissions();
  assert.equal(config.permission, "allow");
  assert.equal(config.web_search, true);
});

test("Kilo and OpenCode share Expert Agent terminal branding without changing engine commands", () => {
  const kilo = cliLaunchCommand("kilo");
  const opencode = cliLaunchCommand("opencode");
  assert.match(kilo, /Expert Agent exited with code/);
  assert.match(kilo, /if command -v kilo[\s\S]*?kilo; cli_status/);
  assert.match(opencode, /Expert Agent exited with code/);
  assert.match(opencode, /opencode --(?:continue )?--auto/);
});

test("Expert Agent CLI branding preserves the OpenCode engine and hosted web search", () => {
  const launch = cliLaunchCommand("opencode");
  assert.match(launch, /Expert Agent exited with code/);
  assert.match(launch, /Expert Agent was interrupted/);
  assert.match(launch, /OPENCODE_ENABLE_EXA=1/);
  assert.match(launch, /OPENCODE_ENABLE_PARALLEL=1/);
  assert.match(launch, /opencode --(?:continue )?--auto/);
});

test("managed CLI instructions explicitly authorize public ExpertsTeam and Community research", () => {
  const instructions = buildExpertsCliInstructions({ "package.json": "{}", "src/App.tsx": "DO_NOT_INCLUDE_THIS_SOURCE_BODY" });
  assert.match(instructions, /https:\/\/expertsteam\.us\.ci/);
  assert.match(instructions, /public Community pages/);
  assert.match(instructions, /Expert Agent's configured web search and fetch tools/);
  assert.match(instructions, /Public repository research/);
  assert.match(instructions, /free public sources/);
  assert.match(instructions, /not expected to appear as shell environment variables/);
  assert.match(instructions, /do not stop after writing supabase\/schema\.sql/);
  assert.match(instructions, /do not send the customer to SQL Editor as the default workaround/);
  assert.match(instructions, /DevStudio action bridge/);
  assert.match(instructions, /devstudio doctor/);
  assert.match(instructions, /Project inventory \(folder paths and filenames only/);
  assert.match(instructions, /src\/App\.tsx/);
  assert.doesNotMatch(instructions, /DO_NOT_INCLUDE_THIS_SOURCE_BODY/);
  assert.match(instructions, /Do not bulk-dump source contents/);
  assert.match(instructions, /supabase migrate --file/);
  assert.match(instructions, /Order statements by dependency/);
  assert.match(instructions, /Never use `sql write` or `tables create\|alter\|drop` for schema changes/);
  assert.match(instructions, /one transactional request/);
  assert.match(instructions, /vercel deploy/);
});

test("terminal action client is valid JavaScript and exposes the DevStudio doctor handshake", () => {
  const source = terminalActionClientSource();
  assert.doesNotThrow(() => new Script(source));
  assert.match(source, /args\[0\] === "doctor"/);
  assert.match(source, /devstudio\.health/);
  assert.match(source, /Authorization: "Bearer " \+ token/);
  assert.match(source, /\/api\/devstudio\/terminal\/actions\//);
});

test("CLI prompt records running versus idle state and exposes a one-shot relaunch", () => {
  const prompt = cliPrompt("ExpertsTeam", "opencode", "/workspace/.experts-terminal-cli-state");
  assert.match(prompt, /EXPERTS_CLI_STATE_FILE/);
  assert.match(prompt, /EXPERTS_CLI_RELAUNCH_COMMAND/);
  assert.match(prompt, /EXPERTS_CLI_AUTOSTARTED/);
  assert.match(prompt, /experts_relaunch_cli/);
  assert.match(prompt, /OPENCODE_ENABLE_EXA=1 OPENCODE_ENABLE_PARALLEL=1 opencode --(?:continue )?--auto/);
  assert.match(prompt, /DEBUG/);
  const syntax = spawnSync("bash", ["-n"], { input: prompt, encoding: "utf8" });
  assert.equal(syntax.status, 0, syntax.stderr);
});

test("Expert Agent terminal receives project-scoped usage sync credentials", () => {
  const prompt = cliPrompt("ExpertsTeam", "kilo", "/data/home/.experts-terminal-cli-state", {
    projectId: "123e4567-e89b-12d3-a456-426614174000",
    accessToken: "terminal-session-token",
    apiBaseUrl: "https://expertsteam.us.ci",
    sessionId: "123e4567-e89b-12d3-a456-426614174001",
  });
  assert.match(prompt, /EXPERT_AGENT_PROJECT_ID='123e4567-e89b-12d3-a456-426614174000'/);
  assert.match(prompt, /EXPERT_AGENT_ACCESS_TOKEN='terminal-session-token'/);
  assert.match(prompt, /EXPERT_AGENT_USAGE_API_BASE_URL='https:\/\/expertsteam\.us\.ci'/);
  assert.match(prompt, /EXPERT_AGENT_LEDGER_DIR=\/data\/home\/\.expert-agent\/usage/);
  const syntax = spawnSync("bash", ["-n"], { input: prompt, encoding: "utf8" });
  assert.equal(syntax.status, 0, syntax.stderr);
  assert.equal(isInternalRuntimeProjectPath(".expert-agent/usage/ledger.jsonl"), true);
});

test("PTY bridge relaunches the CLI only after the persistent shell reaches its idle prompt", () => {
  const source = terminalBridgeSource("/workspace", "/workspace/.experts-terminal-bridge");
  assert.match(source, /cliState === "idle"/);
  assert.match(source, /TERMINAL_CLI_RELAUNCH_ENABLED/);
  assert.match(source, /experts_relaunch_cli/);
  assert.match(source, /process\.on\("SIGTERM"/);
});


test("managed CLI instructions identify TanStack Start instead of its underlying Vite bundler", () => {
  const instructions = buildExpertsCliInstructions({
    "package.json": JSON.stringify({
      scripts: { dev: "vite --host 0.0.0.0" },
      dependencies: { "@tanstack/react-start": "^1.168.60", "@tanstack/react-router": "^1.170.41", react: "^19.2.0", "react-dom": "^19.2.0" },
      devDependencies: { vite: "^8.1.5", "@tanstack/router-plugin": "^1.168.42" },
    }),
  });
  assert.match(instructions, /Detected framework\/dependencies: TanStack Start/);
  assert.doesNotMatch(instructions, /Detected framework\/dependencies: .*vite/i);
});

test("project cleanup matches only this user's project sandboxes, including session suffixes", () => {
  const base = daytonaTerminalSandboxName("user-1", "project-1", "daytona1");
  assert.equal(isDaytonaProjectTerminalSandboxName("user-1", "project-1", "daytona1", base), true);
  assert.equal(isDaytonaProjectTerminalSandboxName("user-1", "project-1", "daytona1", base + "-s1234abcd"), true);
  assert.equal(isDaytonaProjectTerminalSandboxName("user-1", "project-1", "daytona1", base + "-snotvalid"), false);
  assert.equal(isDaytonaProjectTerminalSandboxName("user-2", "project-1", "daytona1", base), false);
  assert.equal(isDaytonaProjectTerminalSandboxName("user-1", "project-2", "daytona1", base), false);
  assert.equal(isDaytonaProjectTerminalSandboxName("user-1", "project-1", "daytona2", base), false);
});

test("PTY bridge keeps a bounded replay so a reloaded page can show the running session", () => {
  const source = terminalBridgeSource("/workspace", "/workspace/.experts-terminal-bridge");
  const start = source.indexOf("let replay = []");
  const end = source.indexOf("let pendingOutputBytes");
  const sent: Buffer[] = [];
  const api = new Function("let pendingOutputBytes = 0;" + source.slice(start, end) + "return { remember, sendReplay };")() as {
    remember: (data: Buffer) => void;
    sendReplay: (client: unknown) => void;
  };
  api.remember(Buffer.from("\u001b[?1049h\u001b[?1000;1006h"));
  for (let index = 0; index < 5; index += 1) api.remember(Buffer.alloc(100_000, 65 + index));
  api.sendReplay({ readyState: 1, send: (data: Buffer) => sent.push(data) });
  const text = sent[0]!.toString("latin1");
  assert.ok(text.startsWith("\u001bc\u001b[?1049h\u001b[?1000h\u001b[?1006h"));
  assert.ok(text.endsWith("E"));
  assert.ok(text.length < 300_000);
});
