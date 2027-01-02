import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { appStorageScript, sanitizeAppStorage } from "./app-storage";
import {
  builderHistory,
  buildProposal,
  explainBuilderError,
  parseBuilderMessages,
  previousContents,
  projectNameFromPrompt,
  unansweredMessage,
} from "./studio-builder-messages";
import { formatMinutes, parseStudioUsage, STUDIO_PLANS } from "./studio-plans";
import { chooseStarterFramework, STUDIO_STARTERS } from "./studio-starters";

test("the plans on the page are the plans the database enforces", () => {
  const sql = readFileSync(
    new URL(
      "../../supabase/migrations/20270102113000_studio_daily_credits_and_machine_time.sql",
      import.meta.url,
    ),
    "utf8",
  );
  for (const plan of Object.values(STUDIO_PLANS)) {
    const row = new RegExp(
      `\\('${plan.code}', '${plan.name}', ${plan.priceRwf}, ${plan.dailyCredits}, ${plan.extraCredits}, ${plan.machineMinutes}, ${plan.hideBadge}, \\d\\)`,
    );
    assert.match(sql, row);
  }
});

test("usage is read safely", () => {
  const usage = parseStudioUsage({ plan: "pro", daily_left: 12, balance: "-3", unlimited: false });
  assert.equal(usage.planName, "Pro");
  assert.equal(usage.dailyLeft, 12);
  assert.equal(usage.balance, 0);
  assert.equal(parseStudioUsage(null).plan, "free");
  assert.equal(formatMinutes(90), "1 h 30 min");
  assert.equal(formatMinutes(120), "2 h");
});

test("ordinary requests start as a plain site, named technologies are respected", () => {
  for (const starter of STUDIO_STARTERS) {
    assert.equal(chooseStarterFramework(starter.prompt), "html", starter.label);
  }
  assert.equal(chooseStarterFramework("A page for our next event"), "html");
  assert.equal(chooseStarterFramework("Ndashaka urubuga rw'ubucuruzi bwanjye"), "html");
  assert.equal(chooseStarterFramework("A React dashboard"), "vite");
  assert.equal(chooseStarterFramework("Build a Next.js blog"), "nextjs");
  assert.equal(chooseStarterFramework("A full-stack SaaS with API routes"), "nextjs");
});

test("a project gets a readable name from the request", () => {
  assert.equal(
    projectNameFromPrompt("Build me a website for my bakery with photos"),
    "Website for my bakery",
  );
  assert.equal(projectNameFromPrompt('I want a shop called "Kigali Shoes"'), "Kigali Shoes");
  assert.equal(projectNameFromPrompt("  "), "My new app");
});

test("saved conversations survive older and broken data", () => {
  const messages = parseBuilderMessages([
    { role: "user", content: "Make a shop", createdAt: "2026-01-01" },
    { role: "system", content: "ignored" },
    { role: "assistant", content: "Failed", failed: true },
    null,
  ]);
  assert.equal(messages.length, 2);
  assert.equal(builderHistory(messages).length, 1);
  assert.equal(unansweredMessage(messages), null);
  assert.equal(unansweredMessage(messages.slice(0, 1))?.content, "Make a shop");
});

test("a change can be applied and described for undo", () => {
  const base = { "index.html": "old", "gone.css": "x" };
  const next = buildProposal(base, { "index.html": "new", "gone.css": null, "app.js": "y" });
  assert.deepEqual(next, { "index.html": "new", "app.js": "y" });
  assert.deepEqual(previousContents(base, ["index.html", "app.js"]), {
    "index.html": "old",
    "app.js": null,
  });
});

test("errors are explained without technical words", () => {
  assert.match(explainBuilderError(new Error("HTTP 429")), /very busy/);
  assert.match(explainBuilderError(new Error("Failed to fetch")), /no credit was used/);
});

test("app storage accepts only small text data and cannot break out of its script", () => {
  assert.equal(sanitizeAppStorage({ a: 1 }), null);
  assert.equal(sanitizeAppStorage({ a: "x".repeat(1_000_001) }), null);
  assert.deepEqual(sanitizeAppStorage({ a: "b" }), { a: "b" });
  const script = appStorageScript({ a: "</script><script>alert(1)</script>" });
  assert.equal(script.match(/<\/script>/g)?.length, 1);
});
