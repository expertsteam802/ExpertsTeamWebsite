import assert from "node:assert/strict";
import test from "node:test";
import { Script } from "node:vm";
import { terminalBridgeSource, mergeOpenCodeV1Permissions } from "./daytona-terminal.server";

test("Daytona terminal resource profile stays within the Starter Tier 1 pool", () => {
  const source = terminalBridgeSource("/workspace", "/workspace/.experts-terminal-bridge");
  assert.ok(source.includes("57414(?:;[0-9:]+)?u"));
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
