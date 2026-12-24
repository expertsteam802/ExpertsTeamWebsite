import assert from "node:assert/strict";
import test from "node:test";
import { normalizeKiloBrowserPath, KILO_BROWSER_TOOLS } from "./tools";

test("Kilo browser path adapter allows safe project-relative paths", () => {
  assert.equal(normalizeKiloBrowserPath("src/components/App.tsx"), "src/components/App.tsx");
  assert.equal(normalizeKiloBrowserPath("./src/App.tsx"), "src/App.tsx");
  assert.equal(normalizeKiloBrowserPath("/experts-project/src/App.tsx", "/experts-project"), "src/App.tsx");
  assert.equal(normalizeKiloBrowserPath("/experts-project", "/experts-project"), "");
});

test("Kilo browser path adapter blocks traversal and absolute paths", () => {
  assert.throws(() => normalizeKiloBrowserPath("../outside.txt"), /outside the project workspace/);
  assert.throws(() => normalizeKiloBrowserPath("/etc/passwd"), /outside the project workspace/);
  assert.throws(() => normalizeKiloBrowserPath("src/../../outside.txt"), /outside the project workspace/);
});

test("Kilo browser path adapter blocks dependency and credential paths", () => {
  assert.throws(() => normalizeKiloBrowserPath("node_modules/react/index.js"), /generated or dependency/);
  assert.throws(() => normalizeKiloBrowserPath(".env"), /credential files/);
  assert.throws(() => normalizeKiloBrowserPath("config/credentials.json"), /credential files/);
});

test("browser tool registry includes Kilo-native coding tool names", () => {
  const names = new Set(KILO_BROWSER_TOOLS.map((tool) => tool.function.name));
  for (const name of ["read", "write", "edit", "glob", "grep", "bash", "todowrite"]) {
    assert.ok(names.has(name), `Missing Kilo-native tool: ${name}`);
  }
});
