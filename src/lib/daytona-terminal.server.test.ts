import assert from "node:assert/strict";
import test from "node:test";
import { Script } from "node:vm";
import { terminalBridgeSource } from "./daytona-terminal.server";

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
