/**
 * Normalize terminal Enter variants before they cross the WebSocket PTY bridge.
 * xterm's normal Return key is already CR; Kitty keyboard protocol can encode
 * keypad Enter as CSI 57414 u (and Enter as CSI 13 u).
 */
export function normalizeTerminalInput(value: string): string {
  return value
    .replace(/\u001b\[57414(?:;[0-9:]+)?u/g, "\r")
    .replace(/\u001b\[13(?:;[0-9:]+)?u/g, "\r");
}
