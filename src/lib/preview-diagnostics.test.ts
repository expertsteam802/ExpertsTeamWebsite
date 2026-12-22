import assert from "node:assert/strict";
import test from "node:test";
import { normalizeWebContainerPreviewMessage } from "./preview-diagnostics";

test("normalizes uncaught preview exceptions with exact route and stack", () => {
  const diagnostic = normalizeWebContainerPreviewMessage({
    type: "PREVIEW_UNCAUGHT_EXCEPTION",
    message: "Cannot read properties of undefined",
    pathname: "/dashboard",
    search: "?tab=home",
    hash: "#top",
    port: 4173,
    stack: "TypeError: Cannot read properties of undefined",
  }, "project-1", 123);
  assert.equal(diagnostic?.kind, "uncaught-exception");
  assert.equal(diagnostic?.pathname, "/dashboard?tab=home#top");
  assert.equal(diagnostic?.port, 4173);
  assert.match(diagnostic?.stack ?? "", /TypeError/);
});

test("captures console.error arguments and unhandled rejections", () => {
  const consoleError = normalizeWebContainerPreviewMessage({
    type: "PREVIEW_CONSOLE_ERROR",
    args: ["API failed", { status: 500 }],
  }, "project-1", 456);
  assert.equal(consoleError?.kind, "console-error");
  assert.match(consoleError?.message ?? "", /API failed/);
  assert.match(consoleError?.message ?? "", /500/);

  const rejection = normalizeWebContainerPreviewMessage({
    type: "PREVIEW_UNHANDLED_REJECTION",
    message: "Network request rejected",
  }, "project-1", 789);
  assert.equal(rejection?.kind, "unhandled-rejection");
  assert.match(rejection?.message ?? "", /Network request/);
});

test("ignores unknown messages and bounds diagnostic payloads", () => {
  assert.equal(normalizeWebContainerPreviewMessage({ type: "PREVIEW_READY" }, "project-1"), null);
  assert.equal(normalizeWebContainerPreviewMessage({ type: "PREVIEW_CONSOLE_ERROR" }, ""), null);
  const diagnostic = normalizeWebContainerPreviewMessage({
    type: "PREVIEW_CONSOLE_ERROR",
    args: ["x".repeat(5000)],
    stack: "y".repeat(9000),
    pathname: "/".repeat(1000),
  }, "project-1", 1000);
  assert.equal(diagnostic?.message.length, 1800);
  assert.equal(diagnostic?.stack.length, 7000);
  assert.equal(diagnostic?.pathname.length, 300);
});

test("redacts credentials, bearer tokens, JWTs and URL passwords from preview diagnostics", () => {
  const diagnostic = normalizeWebContainerPreviewMessage({
    type: "PREVIEW_CONSOLE_ERROR",
    message: 'Request failed: Authorization: Bearer super-secret-bearer-token apiKey="sk_live_1234567890abcdefghijkl" password=hunter2 https://user:private-pass@example.com/api',
    stack: "Error: token eyJabcdefgh.eyJabcdefgh.signaturevalue",
  }, "project-safe", 321);
  assert.ok(diagnostic);
  assert.doesNotMatch(diagnostic.message, /super-secret-bearer-token|sk_live_|hunter2|private-pass/);
  assert.match(diagnostic.message, /REDACTED/);
  assert.doesNotMatch(diagnostic.stack, /eyJabcdefgh|signaturevalue/);
  assert.match(diagnostic.stack, /REDACTED_JWT/);
});

