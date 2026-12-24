import assert from "node:assert/strict";
import test from "node:test";
import {
  decryptCodespaceAccessToken,
  deriveKiloServerPassword,
  encryptCodespaceAccessToken,
} from "./github-codespaces-secrets.server";

process.env["SUPABASE_SERVICE_ROLE_KEY"] ||= "devstudio-codespaces-test-key";

test("Codespaces access tokens are encrypted at rest and can be decrypted", () => {
  const token = "ghu_test_codespaces_token_do_not_use";
  const ciphertext = encryptCodespaceAccessToken(token);
  assert.notEqual(ciphertext, token);
  assert.equal(ciphertext.includes(token), false);
  assert.equal(decryptCodespaceAccessToken(ciphertext), token);
});

test("Codespaces credentials use authenticated encryption", () => {
  const ciphertext = encryptCodespaceAccessToken("ghu_test_token");
  const tampered = ciphertext.slice(0, -1) + (ciphertext.endsWith("a") ? "b" : "a");
  assert.throws(() => decryptCodespaceAccessToken(tampered));
});

test("Kilo server password is deterministic per project and Codespace", () => {
  const first = deriveKiloServerPassword("project-1", "codespace-1");
  assert.equal(first, deriveKiloServerPassword("project-1", "codespace-1"));
  assert.notEqual(first, deriveKiloServerPassword("project-2", "codespace-1"));
  assert.notEqual(first, deriveKiloServerPassword("project-1", "codespace-2"));
  assert.match(first, /^[a-f0-9]{64}$/);
});
