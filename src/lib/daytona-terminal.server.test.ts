import assert from "node:assert/strict";
import test from "node:test";
import { Script } from "node:vm";
import { DAYTONA_FREE_TERMINAL_MIN_MEMORY_BYTES, DAYTONA_FREE_TERMINAL_RESOURCES, terminalBridgeSource, mergeOpenCodeV1Permissions, opencodeInstallAllowScriptsFlag } from "./daytona-terminal.server";

test("Daytona terminal uses its documented free default without custom resize requirements", () => {
  assert.deepEqual(DAYTONA_FREE_TERMINAL_RESOURCES, { cpu: 1, memory: 1 });
  assert.equal(DAYTONA_FREE_TERMINAL_MIN_MEMORY_BYTES, 1024 * 1024 * 1024);
});

test("PTY bridge normalizes Kitty Enter sequences before writing to the shell PTY", () => {
  const source = terminalBridgeSource("/workspace", "/workspace/.experts-terminal-bridge");
  assert.ok(source.includes("57414(?:;[0-9:]+)?u"));
  assert.ok(source.includes("13(?:;[0-9:]+)?u"));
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
  assert.match(source, /pkill", \["-WINCH", "-t"/);
});



test("OpenCode config preserves custom keybinds and enables all Enter submit variants", () => {
  const config = mergeOpenCodeV1Permissions(JSON.stringify({
    keybind: { input_submit: "ctrl+enter", messages_half_page_up: "ctrl+u" },
    permission: "ask",
  }));
  assert.deepEqual(config?.keybind, {
    input_submit: "ctrl+enter,return,enter,kpenter",
    messages_half_page_up: "ctrl+u",
  });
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
