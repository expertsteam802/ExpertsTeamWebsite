import test from "node:test";
import assert from "node:assert/strict";
import { createFrameworkStarterFiles, detectAgentFramework } from "./framework-scaffolds";

test("detects explicit framework requests", () => {
  assert.equal(detectAgentFramework("Build this with TanStack Start"), "tanstack");
  assert.equal(detectAgentFramework("Create a Vue 3 dashboard"), "vue");
  assert.equal(detectAgentFramework("Use React and Vite"), "vite");
  assert.equal(detectAgentFramework("Build a SvelteKit app"), "sveltekit");
});

test("infers a full-stack framework for generic product requirements", () => {
  assert.equal(detectAgentFramework("Build a SaaS platform with authentication and billing"), "nextjs");
  assert.equal(detectAgentFramework("Create an admin dashboard with API routes"), "nextjs");
});

test("selects plain HTML for static sites", () => {
  assert.equal(detectAgentFramework("Create a static landing page"), "html");
});


test("TanStack Start starter uses its framework router and document shell, never index.html", () => {
  const files = createFrameworkStarterFiles("tanstack", "TanStack App");
  assert.equal(files["index.html"], undefined);
  assert.equal(files["src/main.tsx"], undefined);
  assert.match(files["src/router.tsx"] ?? "", /createRouter/);
  assert.match(files["src/routes/__root.tsx"] ?? "", /HeadContent/);
  assert.match(files["src/routes/__root.tsx"] ?? "", /Scripts/);
  assert.match(files["src/routes/index.tsx"] ?? "", /createFileRoute/);
  const manifest = JSON.parse(files["package.json"] ?? "{}") as { scripts: Record<string, string> };
  assert.equal(manifest.scripts.dev, "vite dev --host 0.0.0.0");
  assert.equal(manifest.scripts.start, "node .output/server/index.mjs");
});
