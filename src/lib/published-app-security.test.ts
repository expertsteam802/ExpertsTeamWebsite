import assert from "node:assert/strict";
import test from "node:test";

import { UNTRUSTED_PUBLIC_DOCUMENT_CSP } from "./published-app-security";

test("published app documents are sandboxed without same-origin privileges", () => {
  assert.match(PUBLISHED_APP_DOCUMENT_CSP, /\bsandbox\b/);
  assert.match(PUBLISHED_APP_DOCUMENT_CSP, /\ballow-scripts\b/);
  assert.match(PUBLISHED_APP_DOCUMENT_CSP, /\ballow-forms\b/);
  assert.doesNotMatch(PUBLISHED_APP_DOCUMENT_CSP, /\ballow-same-origin\b/);
  assert.doesNotMatch(PUBLISHED_APP_DOCUMENT_CSP, /\ballow-top-navigation\b/);
});
