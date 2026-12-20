import test from "node:test";
import assert from "node:assert/strict";
import { detectAgentFramework } from "./framework-scaffolds";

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
