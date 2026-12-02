import assert from "node:assert/strict";
import test from "node:test";
import { baseProjectSlug, projectSlug } from "./agent-project-slug";

test("normalizes accented and ordinary project names without dropping their first letters", () => {
  assert.equal(baseProjectSlug("My new project 2026"), "my-new-project-2026");
  assert.equal(baseProjectSlug("Vue 3 dashboard"), "vue-3-dashboard");
  assert.equal(baseProjectSlug("Budget tracker"), "budget-tracker");
  assert.equal(baseProjectSlug("Café résumé"), "cafe-resume");
});

test("adds a stable short id when project names collide", () => {
  const first = { id: "12345678-aaaa", name: "My App" };
  const second = { id: "abcdef12-bbbb", name: "My App" };
  assert.equal(projectSlug(first, [first, second]), "my-app-123456");
  assert.equal(projectSlug(second, [first, second]), "my-app-abcdef");
});

test("does not add an id suffix to unique project names", () => {
  const project = { id: "12345678-aaaa", name: "My App" };
  assert.equal(projectSlug(project, [project]), "my-app");
});
