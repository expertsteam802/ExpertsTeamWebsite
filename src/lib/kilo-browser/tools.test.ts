import assert from "node:assert/strict";
import test from "node:test";
import { normalizeKiloBrowserPath, matchesKiloBrowserGlob, applyKiloPatchChunks, parseKiloBrowserPatch, KILO_BROWSER_TOOLS } from "./tools";

test("Kilo browser path adapter allows safe project-relative paths", () => {
  assert.equal(normalizeKiloBrowserPath("src/components/App.tsx"), "src/components/App.tsx");
  assert.equal(normalizeKiloBrowserPath("./src/App.tsx"), "src/App.tsx");
  assert.equal(normalizeKiloBrowserPath("/home/experts-project/src/App.tsx", "/home/experts-project"), "src/App.tsx");
  assert.equal(normalizeKiloBrowserPath("/experts-project/src/App.tsx", "/experts-project"), "src/App.tsx");
  assert.equal(normalizeKiloBrowserPath("/experts-project", "/experts-project"), "");
});

test("Kilo browser path adapter blocks traversal and absolute paths", () => {
  assert.throws(() => normalizeKiloBrowserPath("../outside.txt"), /outside the project workspace/);
  assert.throws(() => normalizeKiloBrowserPath("/etc/passwd"), /outside the project workspace/);
  assert.throws(() => normalizeKiloBrowserPath("/etc/passwd", "/home/experts-project"), /outside the project workspace/);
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

test("Kilo glob adapter matches recursive project patterns", () => {
  assert.equal(matchesKiloBrowserGlob("**/*.tsx", "src/components/App.tsx"), true);
  assert.equal(matchesKiloBrowserGlob("src/**/*.ts", "src/lib/index.ts"), true);
  assert.equal(matchesKiloBrowserGlob("src/*.ts", "src/lib/index.ts"), false);
});

test("Kilo apply_patch adapter parses and applies native file hunks", () => {
  const patch = [
    "*** Begin Patch",
    "*** Add File: src/new.ts",
    "+export const ready = true;",
    "*** Update File: src/app.ts",
    "@@",
    " const before = 1;",
    "-const oldValue = true;",
    "+const newValue = true;",
    "*** Delete File: src/old.ts",
    "*** End Patch",
  ].join("\n");
  const hunks = parseKiloBrowserPatch(patch);
  assert.equal(hunks.length, 3);
  const addHunk = hunks[0];
  const updateHunk = hunks[1];
  const deleteHunk = hunks[2];
  if (!addHunk || !updateHunk || !deleteHunk) throw new Error("Expected add, update and delete patch hunks.");
  assert.equal(addHunk.type, "add");
  assert.equal(deleteHunk.type, "delete");
  if (updateHunk.type !== "update") throw new Error("Expected update hunk.");
  assert.equal(applyKiloPatchChunks("const before = 1;\nconst oldValue = true;\n", updateHunk.chunks, "src/app.ts"), "const before = 1;\nconst newValue = true;\n");
});

test("Kilo native tool registry includes browser-adapted CLI tools", () => {
  const names = new Set(KILO_BROWSER_TOOLS.map((tool) => tool.function.name));
  for (const name of ["read", "write", "edit", "apply_patch", "glob", "grep", "bash", "task", "todowrite", "websearch", "webfetch", "question", "skill"]) {
    assert.ok(names.has(name), `Missing Kilo-native tool: ${name}`);
  }
});
