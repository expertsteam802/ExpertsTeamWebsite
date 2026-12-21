import assert from "node:assert/strict";
import test from "node:test";
import { parseFormDataWithLimit, RequestBodyTooLargeError } from "./request-body-limit";

test("parses multipart form data within the configured byte limit", async () => {
  const form = new FormData();
  form.set("category", "app");
  form.set("relativePath", "src/index.ts");
  const request = new Request("https://example.test/upload", { method: "POST", body: form });
  const parsed = await parseFormDataWithLimit(request, 100_000);
  assert.equal(parsed.get("category"), "app");
  assert.equal(parsed.get("relativePath"), "src/index.ts");
});

test("rejects chunked multipart bodies that exceed the byte limit", async () => {
  const form = new FormData();
  form.set("payload", "x".repeat(20_000));
  const request = new Request("https://example.test/upload", { method: "POST", body: form });
  await assert.rejects(
    parseFormDataWithLimit(request, 1024),
    (error: unknown) => error instanceof RequestBodyTooLargeError,
  );
});
