import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import {
  assertSafeProjectEnvironmentKey,
  decryptProjectSecret,
  saveProjectEnvironmentVariable,
} from "./project-secrets.server";

const originalEncryptionKey = process.env.PROJECT_SECRET_ENCRYPTION_KEY;

afterEach(() => {
  if (originalEncryptionKey === undefined) delete process.env.PROJECT_SECRET_ENCRYPTION_KEY;
  else process.env.PROJECT_SECRET_ENCRYPTION_KEY = originalEncryptionKey;
});

test("project environment values are encrypted before database persistence", async () => {
  process.env.PROJECT_SECRET_ENCRYPTION_KEY = "test-only-project-secret-encryption-key";
  let stored: Record<string, unknown> | undefined;
  const database = {
    from(table: string) {
      assert.equal(table, "agent_project_env_vars");
      return {
        async upsert(row: Record<string, unknown>, options: Record<string, unknown>) {
          stored = row;
          assert.deepEqual(options, { onConflict: "project_id,user_id,key" });
          return { error: null };
        },
      };
    },
  } as unknown as Parameters<typeof saveProjectEnvironmentVariable>[0];

  const secret = "test-private-provider-token";
  await saveProjectEnvironmentVariable(database, "user-id", "project-id", "PAYMENTS_SECRET_KEY", secret);

  assert.ok(stored);
  assert.notEqual(stored.encrypted_value, secret);
  assert.equal(stored.project_id, "project-id");
  assert.equal(stored.user_id, "user-id");
  assert.equal(stored.key, "PAYMENTS_SECRET_KEY");
  assert.equal(decryptProjectSecret({
    encrypted_value: String(stored.encrypted_value),
    nonce: String(stored.nonce),
    auth_tag: String(stored.auth_tag),
  }), secret);
});

test("project environment key validation blocks unapproved browser-exposed secrets", () => {
  assert.doesNotThrow(() => assertSafeProjectEnvironmentKey("PAYMENTS_SECRET_KEY"));
  assert.doesNotThrow(() => assertSafeProjectEnvironmentKey("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"));
  assert.throws(() => assertSafeProjectEnvironmentKey("NEXT_PUBLIC_STRIPE_SECRET_KEY"), /browser-exposed prefixes/);
  assert.throws(() => assertSafeProjectEnvironmentKey("VERCEL_TOKEN"), /reserved/);
  assert.throws(() => assertSafeProjectEnvironmentKey("bad-key"), /uppercase/);
});
