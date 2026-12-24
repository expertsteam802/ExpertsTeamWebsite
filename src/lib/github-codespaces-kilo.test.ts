import assert from "node:assert/strict";
import test from "node:test";
import { buildCodespaceKiloTarget } from "./github-codespaces-kilo";

test("builds the private forwarded Kilo API URL for the project repository", () => {
  const target = buildCodespaceKiloTarget("quiet-fox-123", "owner/my-app", "/session?limit=30");
  assert.ok(target);
  assert.equal(target.origin, "https://quiet-fox-123-4096.app.github.dev");
  assert.equal(target.pathname, "/session");
  assert.equal(target.searchParams.get("limit"), "30");
  assert.equal(target.searchParams.get("directory"), "/workspaces/my-app");
});

test("allows the Kilo event stream and scoped session endpoints", () => {
  assert.ok(buildCodespaceKiloTarget("quiet-fox-123", "owner/app", "/global/event"));
  assert.ok(buildCodespaceKiloTarget("quiet-fox-123", "owner/app", "/session/session-id/prompt_async"));
});

test("rejects external origins, traversal, and non-Kilo routes", () => {
  assert.equal(buildCodespaceKiloTarget("quiet-fox-123", "owner/app", "//attacker.example/path"), null);
  assert.equal(buildCodespaceKiloTarget("quiet-fox-123", "owner/app", "/session/../admin"), null);
  assert.equal(buildCodespaceKiloTarget("quiet-fox-123", "owner/app", "/console"), null);
  assert.equal(buildCodespaceKiloTarget("bad_name", "owner/app", "/session"), null);
  assert.equal(buildCodespaceKiloTarget("quiet-fox-123", "owner/../app", "/session"), null);
});
