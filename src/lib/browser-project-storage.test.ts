import assert from "node:assert/strict";
import test from "node:test";
import { containsCredentialMaterial, isSafeLocalProjectPath } from "./browser-project-storage";

test("browser recovery allows normal source files but blocks secret file paths", () => {
  assert.equal(isSafeLocalProjectPath("src/App.tsx"), true);
  assert.equal(isSafeLocalProjectPath(".env"), false);
  assert.equal(isSafeLocalProjectPath(".env.local"), false);
  assert.equal(isSafeLocalProjectPath(".env.example"), true);
  assert.equal(isSafeLocalProjectPath("certs/private.pem"), false);
  assert.equal(isSafeLocalProjectPath("node_modules/react/index.js"), false);
  assert.equal(isSafeLocalProjectPath("../outside.ts"), false);
});

test("browser recovery skips file contents containing credentials", () => {
  assert.equal(containsCredentialMaterial('const apiKey = "sk-12345678901234567890123456789012";'), true);
  assert.equal(containsCredentialMaterial('{"access_token":"ghp_12345678901234567890123456789012"}'), true);
  assert.equal(containsCredentialMaterial('const apiKey = import.meta.env.VITE_API_KEY;'), false);
  assert.equal(containsCredentialMaterial("AWS_ACCESS_KEY_ID=AKIA1234567890ABCDEF"), true);
  assert.equal(containsCredentialMaterial("-----BEGIN PRIVATE KEY-----\\nabc"), true);
  assert.equal(containsCredentialMaterial('export const title = "DevStudio";'), false);
});
