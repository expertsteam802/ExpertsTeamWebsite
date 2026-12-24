import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";

const executablePath = execFileSync("which", ["chrome"], { encoding: "utf8" }).trim();
const browser = await chromium.launch({
  headless: true,
  executablePath,
  args: ["--no-sandbox", "--disable-dev-shm-usage"],
});

try {
  const page = await browser.newPage();
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") pageErrors.push(message.text());
  });

  await page.goto("http://127.0.0.1:4173/kilo-browser-smoke.html?mode=write", { waitUntil: "load" });
  await page.waitForURL(/mode=read/, { timeout: 20_000 });
  await page.waitForFunction(() => {
    const value = document.querySelector("#result")?.textContent ?? "";
    return value.includes("KILO_BROWSER_SMOKE_PASS") || value.includes("KILO_BROWSER_SMOKE_FAIL");
  }, { timeout: 20_000 });

  const result = await page.locator("#result").textContent();
  if (result !== "KILO_BROWSER_SMOKE_PASS") {
    throw new Error(result || pageErrors.join("\\n") || "The Kilo browser smoke test did not complete.");
  }
  if (pageErrors.length) throw new Error(pageErrors.join("\\n"));
  process.stdout.write("KILO_BROWSER_SMOKE_PASS\\n");
} finally {
  await browser.close();
}
