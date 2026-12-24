import assert from "node:assert/strict";
import test from "node:test";
import { normalizeTerminalInput } from "./terminal-input";

test("preserves ordinary terminal input and normal Return", () => {
  assert.equal(normalizeTerminalInput("hello world\r"), "hello world\r");
});

test("normalizes Kitty keypad Enter and encoded Enter without changing other keys", () => {
  assert.equal(normalizeTerminalInput("\u001b[57414;129u"), "\r");
  assert.equal(normalizeTerminalInput("\u001b[13;1u"), "\r");
  assert.equal(normalizeTerminalInput("\u001b[97;1u"), "\u001b[97;1u");
});

test("normalizes LF and CRLF terminal submissions to a single carriage return", () => {
  assert.equal(normalizeTerminalInput("echo ready\n"), "echo ready\r");
  assert.equal(normalizeTerminalInput("echo ready\r\n"), "echo ready\r");
});


test("does not queue Enter during terminal reconnect and preserves ordinary text", async () => {
  const { getReconnectSafeTerminalInput } = await import("./terminal-input");
  assert.equal(getReconnectSafeTerminalInput("npm run dev\\r"), "npm run dev");
  assert.equal(getReconnectSafeTerminalInput("\\r"), "");
  assert.equal(getReconnectSafeTerminalInput("typed\\ntext"), "typedtext");
  assert.equal(getReconnectSafeTerminalInput("return new Promise()"), "return new Promise()");
});
