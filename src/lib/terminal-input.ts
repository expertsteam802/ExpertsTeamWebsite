/**
 * Normalize terminal Enter variants before they cross the WebSocket PTY bridge.
 * xterm's normal Return key is already CR; Kitty keyboard protocol can encode
 * keypad Enter as CSI 57414 u (and Enter as CSI 13 u).
 */
export function normalizeTerminalInput(value: string): string {
  const escape = String.fromCharCode(27);
  return value
    .replace(new RegExp(escape + "\\[57414(?:;[0-9:]+)?u", "g"), "\r")
    .replace(new RegExp(escape + "\\[13(?:;[0-9:]+)?u", "g"), "\r")
    .replace(/\r\n?/g, "\r")
    .replace(/\n/g, "\r");
}

/**
 * Keep text typed while the terminal socket reconnects, but never buffer Enter.
 * Replaying a buffered carriage return after reconnect can execute a command
 * seconds after the user pressed the key, making Enter appear delayed or automatic.
 */
export function getReconnectSafeTerminalInput(value: string): string {
  return value.replace(/[\\r\\n]/g, "");
}
