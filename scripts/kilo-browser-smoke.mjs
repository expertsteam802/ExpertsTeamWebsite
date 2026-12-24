import { spawn, execFileSync } from "node:child_process";

const chromePath = execFileSync("which", ["chrome"], { encoding: "utf8" }).trim();
const chrome = spawn(chromePath, [
  "--headless=new",
  "--no-sandbox",
  "--disable-gpu",
  "--disable-dev-shm-usage",
  "--remote-allow-origins=*",
  "--remote-debugging-port=9222",
  "--user-data-dir=/tmp/kilo-browser-smoke-profile",
  "about:blank",
], { stdio: "ignore" });

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForDebugger() {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch("http://127.0.0.1:9222/json/list");
      if (response.ok) {
        const targets = await response.json();
        const page = targets.find((target) => target.type === "page");
        if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
      }
    } catch {
      // Chrome is still starting.
    }
    await delay(200);
  }
  throw new Error("Chrome DevTools endpoint did not become ready.");
}

const pending = new Map();
let nextId = 0;
let socket;

try {
  const debuggerUrl = await waitForDebugger();
  socket = new WebSocket(debuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
  socket.addEventListener("message", (event) => {
    const message = JSON.parse(String(event.data));
    if (!message.id) return;
    const request = pending.get(message.id);
    if (!request) return;
    pending.delete(message.id);
    if (message.error) request.reject(new Error(message.error.message));
    else request.resolve(message.result);
  });

  const command = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params }));
  });

  await command("Page.enable");
  await command("Runtime.enable");
  await command("Page.navigate", {
    url: `http://127.0.0.1:4173/kilo-browser-smoke.html?mode=write&live=${process.env.KILO_LIVE_GATEWAY_TEST === "1" ? "1" : "0"}`,
  });

  const deadline = Date.now() + 120_000;
  let result = "";
  while (Date.now() < deadline) {
    try {
      const evaluation = await command("Runtime.evaluate", {
        expression: "document.querySelector('#result')?.textContent ?? ''",
        returnByValue: true,
      });
      result = evaluation.result?.value ?? "";
      if (result.includes("KILO_BROWSER_SMOKE_PASS")) break;
      if (result.includes("KILO_BROWSER_SMOKE_FAIL")) throw new Error(result);
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("KILO_BROWSER_SMOKE_FAIL")) throw error;
      // A navigation can briefly destroy the current execution context.
    }
    await delay(200);
  }

  if (!result.includes("KILO_BROWSER_SMOKE_PASS")) {
    throw new Error("Browser smoke timed out. Last page result: " + result);
  }
  process.stdout.write("KILO_BROWSER_SMOKE_PASS: IndexedDB reload, credential redaction, path safety, live Kilo catalogue and Kilo SSE stream.\\n");
} finally {
  try { socket?.close(); } catch { /* Ignore shutdown races. */ }
  chrome.kill("SIGTERM");
}
