import assert from "node:assert/strict";
import test from "node:test";
import { publishedContentSecurityPolicy } from "./published-content-security";

test("published HTML is sandboxed even when opened directly", () => {
  assert.equal(
    publishedContentSecurityPolicy("html", "text/html; charset=utf-8"),
    "sandbox allow-scripts allow-forms allow-popups allow-downloads; frame-ancestors *",
  );
  assert.equal(
    publishedContentSecurityPolicy("xhtml", "application/xhtml+xml"),
    "sandbox allow-scripts allow-forms allow-popups allow-downloads; frame-ancestors *",
  );
});

test("shared HTML media is sandboxed from its MIME type", () => {
  assert.equal(
    publishedContentSecurityPolicy("", "text/html; charset=utf-8"),
    "sandbox allow-scripts allow-forms allow-popups allow-downloads; frame-ancestors *",
  );
});

test("published SVG is sandboxed without script permission", () => {
  assert.equal(
    publishedContentSecurityPolicy("svg", "image/svg+xml"),
    "sandbox; frame-ancestors *",
  );
  assert.equal(
    publishedContentSecurityPolicy("asset", "image/svg+xml"),
    "sandbox; frame-ancestors *",
  );
});

test("passive published assets do not receive document sandbox policy", () => {
  assert.equal(publishedContentSecurityPolicy("js", "text/javascript"), null);
  assert.equal(publishedContentSecurityPolicy("png", "image/png"), null);
});
