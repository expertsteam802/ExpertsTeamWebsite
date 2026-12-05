import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { verifyGitHubWebhookSignature } from "./github-webhook-signature";

test("accepts a valid GitHub SHA-256 webhook signature", () => {
  const body = JSON.stringify({ ref: "refs/heads/main", after: "abc123" });
  const secret = "unit-test-secret";
  const signature = "sha256=" + createHmac("sha256", secret).update(body).digest("hex");
  assert.equal(verifyGitHubWebhookSignature(body, signature, secret), true);
});

test("rejects a modified webhook body", () => {
  const body = JSON.stringify({ ref: "refs/heads/main" });
  const secret = "unit-test-secret";
  const signature = "sha256=" + createHmac("sha256", secret).update(body).digest("hex");
  assert.equal(verifyGitHubWebhookSignature(body + " ", signature, secret), false);
});

test("rejects malformed and wrong signatures", () => {
  assert.equal(verifyGitHubWebhookSignature("{}", "sha1=invalid", "secret"), false);
  assert.equal(verifyGitHubWebhookSignature("{}", "sha256=" + "0".repeat(64), "wrong-secret"), false);
});
